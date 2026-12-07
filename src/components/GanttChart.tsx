import { Fragment, useCallback, useEffect, useId, useLayoutEffect, useMemo, useRef, useState } from 'react';
import type {
  ActiveScope,
  DayOff,
  Filters,
  GanttRowItem,
  InlineEditHandlers,
  Milestone,
  ProjectSummary,
  RowInlineEditHandlers,
  Task,
  TimeScale,
} from '@/types';
import { Avatar } from '@/utils/avatar';
import { priorityClass, priorityColors } from '@/utils/colors';
import {
  buildTimeCells,
  computeBarDayRange,
  daysBetween,
  formatDateCompact,
  formatIsoDate,
  formatMonthShortLabel,
  formatMonthYearLabel,
  isWeekend,
  startOfQuarter,
  startOfWeek,
} from '@/utils/date';
import {
  buildArrowGeometry,
  buildArrowPath,
  resolveDependencyEdges,
  type BarRect,
  type ObstacleRect,
} from '@/utils/dependencyArrows';
import { BAR_HEIGHT, ROW_HEIGHT } from '@/utils/ganttLayout';
import { wouldCreateDependencyCycle } from '@/utils/dependencies';
import { buildNonWorkSpans, formatDayOffRange } from '@/utils/daysOff';
import {
  buildCollapsedProjectHiddenInto,
  buildProjectGroups,
  buildUnscheduledProjectGroups,
  projectBarId,
} from '@/utils/projectGroups';
import { taskToRow } from '@/utils/workspaceTree';
import {
  anchorDayOffset,
  anchoredScrollLeft,
  dayOffsetToMs,
  msToDayOffset,
  wheelZoomFactor,
  zoomDayWidth,
} from '@/utils/timelineZoom';
import {
  computeStickyColumnOffsets,
  getColumnDef,
  loadColumnWidths,
  loadVisibleColumns,
  MAX_COLUMN_WIDTH,
  normalizeVisibleColumns,
  reconcileFiltersWithVisibleColumns,
  saveColumnWidths,
  saveVisibleColumns,
  totalColumnWidth,
  type ColumnKey,
  type ColumnWidths,
} from '@/utils/scheduleColumns';
import { computeDepViolations, filterTasks, isTaskDone } from '@/utils/tasks';
import {
  assignMilestoneLanes,
  classifyMilestones,
  estimateMilestoneWidth,
  isMilestoneLabelFlipped,
  MILESTONE_ROW_HEIGHT,
  type ClassifiedMilestone,
  type ClassifyMilestonesResult,
} from '@/utils/milestones';
import ColumnPicker from './ColumnPicker';
import ColumnFilterPopover from './ColumnFilterPopover';
import DependencyArrows, { type ActiveBarDrag } from './DependencyArrows';
import { openDetailPanel } from './detailPanelStore';
import GanttRow from './GanttRow';
import InfoTooltip from './InfoTooltip';
import { openMilestonePanel } from './milestonePanelStore';
import SingleDatePicker from './SingleDatePicker';

interface Props {
  tasks: Task[];
  unscheduledTasks?: Task[];
  milestones: Milestone[];
  loading: boolean;
  error: string;
  onRetry?: () => void;
  dayWidth: number;
  timeScale?: TimeScale;
  /** Omit to render the timeline at a fixed zoom — e.g. exports and tests */
  onDayWidthChange?: (next: (current: number) => number) => void;
  onReschedule?: (taskUuid: string, newDueDate: string) => Promise<void>;
  onRescheduleStart?: (taskUuid: string, newStartDate: string | null) => Promise<void>;
  onRescheduleRange?: (taskUuid: string, newDueDate: string, newStartDate: string | null) => Promise<void>;
  /** Omit to keep status, assignee, and title read-only in the schedule table (shared views, exports) */
  inlineEdit?: InlineEditHandlers;
  allKnownTasks?: Task[];
  onCreateRelation?: (sourceTaskId: string, targetTaskId: string) => Promise<void>;
  onCreateRelationsByIdentifiers?: (
    anchorTaskId: string,
    direction: 'blockedBy' | 'blocks',
    identifiers: string[],
  ) => Promise<{ added: string[]; failed: Array<{ id: string; reason: string }> }>;
  onRemoveRelation?: (sourceTaskId: string, targetTaskId: string) => Promise<void>;
  onReorder?: (draggedUuid: string, targetUuid: string, placeAfter: boolean) => void;
  onUpdateMilestoneDate?: (milestoneId: string, newTargetDate: string) => Promise<boolean | undefined>;
  dateFrom?: string;
  dateTo?: string;
  externalTasksForViolations?: Task[];
  allowExternalEdits?: boolean;
  /** Primary project id and name, used when grouping multi-project views */
  projectId?: string;
  projectName?: string;
  /** Active project's start date, used for project summary bars */
  projectStartDate?: string | null;
  /** External project metadata (startDate, targetDate, milestones) for grouped views */
  externalProjects?: ProjectSummary[];
  /** Visible unscheduled external tasks */
  externalUnscheduledTasks?: Task[];
  /** Show every row even under a collapsed parent — set while search or filters are narrowing the list */
  ignoreCollapsed?: boolean;
  /** Shared days off: shaded on the timeline and skipped by workday math. Omit for none. */
  daysOff?: DayOff[];
  /** Active task/schedule filters */
  filters?: Filters;
  /** Callback fired when filters change via column headers or clear actions */
  onFiltersChange?: (filters: Filters) => void;
  /** Available assignees for assignee column filter */
  assignees?: string[];
  /** Available workflow statuses for status column filter */
  statuses?: string[];
  /** Optional map of workflow status display name -> statusType for filter icon rendering */
  statusTypeByStatus?: Map<string, string> | Record<string, string>;
  /** Controlled visible column keys */
  selectedColumns?: ColumnKey[];
  /** Callback fired when visible column selection changes */
  onVisibleColumnsChange?: (columns: ColumnKey[]) => void;
  /** Unfiltered scheduled tasks used for milestone classification (falls back to `tasks`) */
  milestoneTasks?: Task[];
  /** Active project's target date, used as fallback for milestones whose assigned issues are all unscheduled */
  projectTargetDate?: string | null;
  /** Optional precomputed milestone classification */
  classifiedMilestones?: ClassifyMilestonesResult;
  /** Unified tree props for Initiative/Workspace/Project views */
  activeScope?: ActiveScope;
  rows?: GanttRowItem[];
  unscheduledRows?: GanttRowItem[];
  hiddenInto?: ReadonlyMap<string, string>;
  onToggleExpand?: (rowKey: string) => void;
  onRescheduleRow?: (row: GanttRowItem, newDueDate: string) => Promise<void>;
  onRescheduleStartRow?: (row: GanttRowItem, newStartDate: string | null) => Promise<void>;
  onRescheduleRangeRow?: (row: GanttRowItem, newDueDate: string, newStartDate: string | null) => Promise<void>;
  rowInlineEdit?: RowInlineEditHandlers;
  onOpenRowDetail?: (row: GanttRowItem) => void;
  unloadedProjectCount?: number;
  loadingAllProjects?: boolean;
  onLoadAllProjects?: () => void;
  /** Opens the header scope/project picker from empty-state actions */
  onSwitchScope?: () => void;
}

// Resize handle component
function ResizeHandle({
  col,
  columnLabel,
  width,
  minWidth,
  maxWidth,
  onResizeStart,
  onResize,
  onResizeEnd,
  onResizeCancel,
  onStepResize,
}: {
  col: ColumnKey;
  columnLabel: string;
  width: number;
  minWidth: number;
  maxWidth: number;
  onResizeStart: () => void;
  onResize: (col: ColumnKey, delta: number) => void;
  onResizeEnd: () => void;
  onResizeCancel: () => void;
  onStepResize: (delta: number) => void;
}) {
  const cleanupRef = useRef<(() => void) | null>(null);

  useEffect(() => () => cleanupRef.current?.(), []);
  const handleMouseDown = useCallback(
    (e: React.MouseEvent) => {
      e.preventDefault();
      e.stopPropagation();
      cleanupRef.current?.();
      const startX = e.clientX;
      const prevCursor = document.body.style.cursor;
      document.body.style.cursor = 'col-resize';
      onResizeStart();

      const cleanup = () => {
        document.removeEventListener('mousemove', onMove);
        document.removeEventListener('mouseup', onUp);
        window.removeEventListener('keydown', onKeyDown, true);
        document.body.style.cursor = prevCursor;
        cleanupRef.current = null;
      };

      const onMove = (ev: MouseEvent) => {
        onResize(col, ev.clientX - startX);
      };

      const onKeyDown = (ev: KeyboardEvent) => {
        if (ev.key === 'Escape') {
          ev.preventDefault();
          ev.stopPropagation();
          cleanup();
          onResizeCancel();
        }
      };

      const onUp = () => {
        cleanup();
        onResizeEnd();
      };

      cleanupRef.current = cleanup;
      document.addEventListener('mousemove', onMove);
      document.addEventListener('mouseup', onUp);
      window.addEventListener('keydown', onKeyDown, true);
    },
    [col, onResizeStart, onResize, onResizeEnd, onResizeCancel],
  );

  const handleKeyDown = useCallback(
    (e: React.KeyboardEvent) => {
      if (e.key === 'ArrowLeft' || e.key === 'ArrowRight') {
        e.preventDefault();
        e.stopPropagation();
        const step = e.shiftKey ? 32 : 12;
        onStepResize(e.key === 'ArrowRight' ? step : -step);
      }
    },
    [onStepResize],
  );

  return (
    // WAI-ARIA Window Splitter: focusable role="separator" with aria-valuenow
    // eslint-disable-next-line jsx-a11y/no-noninteractive-element-interactions
    <div
      data-column-resize={col}
      role="separator"
      // eslint-disable-next-line jsx-a11y/no-noninteractive-tabindex
      tabIndex={0}
      aria-orientation="vertical"
      aria-label={`Resize ${columnLabel} column`}
      aria-valuenow={width}
      aria-valuemin={minWidth}
      aria-valuemax={maxWidth}
      className="absolute right-0 top-0 bottom-0 w-[5px] cursor-col-resize z-10 group hover:bg-accent/30 focus-visible:bg-accent/40 focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-accent transition-colors"
      onMouseDown={handleMouseDown}
      onKeyDown={handleKeyDown}
    >
      <div className="absolute right-0 top-0 bottom-0 w-px bg-border-primary group-hover:bg-accent group-focus-visible:bg-accent transition-colors" />
    </div>
  );
}

function timelineGridBackgroundStyle(
  chartStart: Date,
  dayWidth: number,
  timeScale: TimeScale,
): React.CSSProperties | undefined {
  if (timeScale === 'day') {
    const satOffset = (6 - chartStart.getDay() + 7) % 7;
    const lineStart = Math.max(dayWidth - 1, 0);
    return {
      backgroundImage: `repeating-linear-gradient(to right, transparent 0, transparent ${String(lineStart)}px, color-mix(in srgb, var(--color-border-primary) 30%, transparent) ${String(lineStart)}px, color-mix(in srgb, var(--color-border-primary) 30%, transparent) ${String(dayWidth)}px), repeating-linear-gradient(to right, color-mix(in srgb, var(--color-bg-hover) 30%, transparent) 0, color-mix(in srgb, var(--color-bg-hover) 30%, transparent) ${String(2 * dayWidth)}px, transparent ${String(2 * dayWidth)}px, transparent ${String(7 * dayWidth)}px)`,
      backgroundSize: `${String(dayWidth)}px 100%, ${String(7 * dayWidth)}px 100%`,
      backgroundPosition: `0 0, ${String(satOffset * dayWidth)}px 0`,
    };
  }
  if (timeScale === 'week') {
    const weekPx = 7 * dayWidth;
    const lineStart = Math.max(weekPx - 1, 0);
    const daysToMonday = (1 - chartStart.getDay() + 7) % 7;
    const shift = daysToMonday === 0 ? 0 : daysToMonday * dayWidth - weekPx;
    return {
      backgroundImage: `repeating-linear-gradient(to right, transparent 0, transparent ${String(lineStart)}px, color-mix(in srgb, var(--color-border-primary) 30%, transparent) ${String(lineStart)}px, color-mix(in srgb, var(--color-border-primary) 30%, transparent) ${String(weekPx)}px)`,
      backgroundSize: `${String(weekPx)}px 100%`,
      backgroundPosition: `${String(shift)}px 0`,
    };
  }
  return undefined;
}

const EMPTY_TASKS: Task[] = [];
const EMPTY_UNSCHEDULED_GROUPS: ReturnType<typeof buildUnscheduledProjectGroups> = [];

export default function GanttChart({
  tasks,
  unscheduledTasks = EMPTY_TASKS,
  milestones,
  loading,
  error,
  onRetry,
  dayWidth,
  timeScale = 'day',
  onDayWidthChange,
  onReschedule,
  onRescheduleStart,
  onRescheduleRange,
  inlineEdit,
  allKnownTasks,
  onCreateRelation,
  onCreateRelationsByIdentifiers,
  onRemoveRelation,
  onReorder,
  onUpdateMilestoneDate,
  dateFrom,
  dateTo,
  externalTasksForViolations,
  allowExternalEdits = false,
  projectId,
  projectName,
  projectStartDate,
  externalProjects,
  externalUnscheduledTasks = EMPTY_TASKS,
  ignoreCollapsed = false,
  daysOff,
  filters,
  onFiltersChange,
  assignees,
  statuses,
  statusTypeByStatus: propStatusTypeByStatus,
  selectedColumns: propSelectedColumns,
  onVisibleColumnsChange,
  milestoneTasks,
  projectTargetDate,
  classifiedMilestones: classifiedMilestonesProp,
  activeScope,
  rows: propRows,
  unscheduledRows: propUnscheduledRows,
  hiddenInto: propHiddenInto,
  onToggleExpand,
  onRescheduleRow,
  onRescheduleStartRow,
  onRescheduleRangeRow,
  rowInlineEdit,
  onOpenRowDetail,
  unloadedProjectCount = 0,
  loadingAllProjects = false,
  onLoadAllProjects,
  onSwitchScope,
}: Props) {
  const [unscheduledVisible, setUnscheduledVisible] = useState(true);
  const unscheduledPanelId = useId();
  const [internalSelectedColumns, setInternalSelectedColumns] = useState<ColumnKey[]>(loadVisibleColumns);
  const selectedColumns = propSelectedColumns ?? internalSelectedColumns;
  const [openFilterKey, setOpenFilterKey] = useState<ColumnKey | null>(null);
  const filterTriggerRefs = useRef<Record<string, HTMLButtonElement | null>>({});
  const activeFilterAnchorRef = useRef<HTMLButtonElement | null>(null);
  activeFilterAnchorRef.current = openFilterKey ? (filterTriggerRefs.current[openFilterKey] ?? null) : null;

  const handleCloseFilterPopover = useCallback(
    (restoreFocus?: boolean) => {
      const trigger = openFilterKey ? filterTriggerRefs.current[openFilterKey] : null;
      setOpenFilterKey(null);
      if (restoreFocus && trigger && trigger.isConnected) {
        trigger.focus();
        requestAnimationFrame(() => {
          if (trigger.isConnected && document.activeElement !== trigger) {
            trigger.focus();
          }
        });
      }
    },
    [openFilterKey],
  );

  const [savedColWidths, setSavedColWidths] = useState<ColumnWidths>(loadColumnWidths);
  const [pickerOpen, setPickerOpen] = useState(false);
  const [selectedArrow, setSelectedArrow] = useState<{ sourceId: string; targetId: string } | null>(null);
  const searchInputRef = useRef<HTMLInputElement>(null);

  const handleSelectArrow = useCallback((sourceId: string, targetId: string) => {
    setSelectedArrow((prev) => {
      if (prev && prev.sourceId === sourceId && prev.targetId === targetId) {
        return null;
      }
      return { sourceId, targetId };
    });
  }, []);

  const [viewportWidth, setViewportWidth] = useState(() => (typeof window !== 'undefined' ? window.innerWidth : 1200));

  useEffect(() => {
    if (typeof window === 'undefined') return;
    const updateViewport = () => {
      setViewportWidth(window.innerWidth);
    };
    updateViewport();
    window.addEventListener('resize', updateViewport);
    return () => {
      window.removeEventListener('resize', updateViewport);
    };
  }, []);

  const visibleColumns = selectedColumns;
  const colWidths = savedColWidths;

  const stickyColumnInfo = useMemo(
    () =>
      computeStickyColumnOffsets(visibleColumns, colWidths, {
        viewportWidth,
      }),
    [visibleColumns, colWidths, viewportWidth],
  );

  const ganttRef = useRef<HTMLDivElement>(null);
  /** Date and pointer position to restore after a zoom, set by the wheel handler */
  const zoomAnchorRef = useRef<{ anchorMs: number; pointerOffsetX: number } | null>(null);
  /** Live geometry for the imperative wheel listener, which must not be re-bound per render */
  const geometryRef = useRef({ dayWidth, fixedColsWidth: 0, chartStartMs: 0 });
  const onDayWidthChangeRef = useRef(onDayWidthChange);
  onDayWidthChangeRef.current = onDayWidthChange;
  const panCleanupRef = useRef<(() => void) | null>(null);
  const wheelCleanupRef = useRef<(() => void) | null>(null);
  const baseWidthsRef = useRef<ColumnWidths>(savedColWidths);
  /** Mirrors savedColWidths for the resize handlers, which persist on mouseup */
  const liveWidthsRef = useRef<ColumnWidths>(savedColWidths);
  liveWidthsRef.current = savedColWidths;

  // Right-clicking any header toggles the picker, so a second right-click closes it
  const togglePickerFromContextMenu = useCallback((e: React.MouseEvent) => {
    e.preventDefault();
    setPickerOpen((open) => !open);
  }, []);

  const changeVisibleColumns = useCallback(
    (next: ColumnKey[]) => {
      // Normalize up front so showing a column slots it into the canonical order
      // immediately, rather than appending until the next reload
      const normalized = normalizeVisibleColumns(next);
      setInternalSelectedColumns(normalized);
      onVisibleColumnsChange?.(normalized);
      saveVisibleColumns(normalized);

      if (filters && onFiltersChange) {
        const { nextFilters, changed } = reconcileFiltersWithVisibleColumns(filters, normalized);
        if (changed) {
          onFiltersChange(nextFilters);
        }
      }
    },
    [filters, onFiltersChange, onVisibleColumnsChange],
  );

  // Clear stranded active filters if columns arrive hidden
  useEffect(() => {
    if (!filters || !onFiltersChange) return;
    const { nextFilters, changed } = reconcileFiltersWithVisibleColumns(filters, selectedColumns);
    if (changed) {
      onFiltersChange(nextFilters);
    }
  }, [selectedColumns, filters, onFiltersChange]);

  const [hasContentForFilterCheck, setHasContentForFilterCheck] = useState(true);
  // Close open filter popover if tasks empty out or column is hidden
  useEffect(() => {
    if (openFilterKey && (!hasContentForFilterCheck || !visibleColumns.includes(openFilterKey))) {
      setOpenFilterKey(null);
    }
  }, [openFilterKey, hasContentForFilterCheck, visibleColumns]);

  // Milestone drag — live pixel offset for the diamond, committed on mouseup
  const [milestoneDrag, setMilestoneDrag] = useState<{ id: string; delta: number } | null>(null);
  const milestoneDragRef = useRef<{ id: string; startX: number; didDrag: boolean } | null>(null);
  const milestoneDragCleanupRef = useRef<(() => void) | null>(null);

  useEffect(() => () => milestoneDragCleanupRef.current?.(), []);

  // Header height drives where the pinned milestone row sits under the sticky header
  // (the header is sticky and its height varies with the time scale).
  const [headerHeight, setHeaderHeight] = useState(64);
  const headerObserverRef = useRef<ResizeObserver | null>(null);
  const headerRafCleanupRef = useRef<(() => void) | null>(null);
  const [activeBarDrag, setActiveBarDrag] = useState<ActiveBarDrag | null>(null);
  const handleBarDrag = useCallback((drag: ActiveBarDrag | null) => {
    setActiveBarDrag(drag);
  }, []);

  // Connection drag state (imperative for performance — no re-renders during mousemove)
  const innerRef = useRef<HTMLDivElement>(null);
  const connectionSvgRef = useRef<SVGSVGElement>(null);
  const connectionPathRef = useRef<SVGPathElement>(null);
  const connectionHeadRef = useRef<SVGPathElement>(null);
  const connectingSourcePos = useRef<{ x: number; y: number } | null>(null);
  const connectCleanupRef = useRef<(() => void) | null>(null);
  const knownTasksListRef = useRef<Task[]>(tasks);
  const [isConnecting, setIsConnecting] = useState(false);
  const [connectTarget, setConnectTarget] = useState<{ id: string; isCycle: boolean } | null>(null);

  const handleConnectStart = useCallback(
    (taskId: string, direction: 'blocks' | 'blockedBy', e: React.MouseEvent) => {
      const container = innerRef.current;
      if (!container) return;

      connectCleanupRef.current?.();

      // Find exact source bar in the clicked row first (disambiguates shared projects under multiple initiatives)
      const rowBar = (e.currentTarget as Element | null)?.closest('.group\\/bar')?.querySelector('[data-task-bar]');
      const bar = (rowBar ?? container.querySelector(`[data-task-bar="${taskId}"]`)) as HTMLElement | null;
      if (!bar) return;

      setIsConnecting(true);

      const containerRect = container.getBoundingClientRect();
      const barRect = bar.getBoundingClientRect();
      connectingSourcePos.current = {
        x: (direction === 'blocks' ? barRect.right : barRect.left) - containerRect.left,
        y: barRect.top + barRect.height / 2 - containerRect.top,
      };

      // Show connection SVG
      const svg = connectionSvgRef.current;
      if (svg) {
        const table = container.querySelector('table');
        const computedWidth = table ? table.offsetWidth : container.clientWidth;
        const computedHeight = table ? table.offsetHeight : container.clientHeight;
        svg.style.display = '';
        svg.setAttribute('width', String(computedWidth));
        svg.setAttribute('height', String(computedHeight));
      }

      document.body.style.cursor = 'crosshair';

      let lastTarget: { id: string; isCycle: boolean } | null = null;
      const targetSelector = '[data-task-bar]:not([data-project-summary-bar]):not([data-non-issue-bar])';

      const cleanupDrag = () => {
        document.removeEventListener('mousemove', onMove);
        document.removeEventListener('mouseup', onUp);
        window.removeEventListener('keydown', onKeyDown, true);
        document.body.style.cursor = '';

        lastTarget = null;
        setConnectTarget(null);

        const svgEl = connectionSvgRef.current;
        if (svgEl) svgEl.style.display = 'none';
        const pathEl = connectionPathRef.current;
        if (pathEl) {
          pathEl.removeAttribute('d');
          pathEl.removeAttribute('data-connect-cycle');
          pathEl.style.stroke = 'var(--color-accent)';
        }
        const headEl = connectionHeadRef.current;
        if (headEl) {
          headEl.removeAttribute('d');
          headEl.style.fill = 'var(--color-accent)';
        }

        connectingSourcePos.current = null;
        setIsConnecting(false);
        connectCleanupRef.current = null;
      };

      const onMove = (ev: MouseEvent) => {
        const src = connectingSourcePos.current;
        const path = connectionPathRef.current;
        const head = connectionHeadRef.current;
        if (!src || !path || !head) return;

        const rect = container.getBoundingClientRect();
        const mx = ev.clientX - rect.left;
        const my = ev.clientY - rect.top;

        // Detect valid target bar under cursor
        const el = document.elementFromPoint(ev.clientX, ev.clientY) as HTMLElement | null;
        const targetBar = el?.closest(targetSelector) as HTMLElement | null;
        const candidateId = targetBar?.getAttribute('data-task-bar') ?? null;
        const nextBar = targetBar && candidateId && candidateId !== taskId ? targetBar : null;
        const nextId = nextBar ? candidateId : null;

        let endX = mx;
        let endY = my;
        if (nextBar) {
          const targetRect = nextBar.getBoundingClientRect();
          endX = (direction === 'blocks' ? targetRect.left : targetRect.right) - rect.left;
          endY = targetRect.top + targetRect.height / 2 - rect.top;
        }

        const isCycle = nextId
          ? wouldCreateDependencyCycle(
              knownTasksListRef.current,
              direction === 'blocks' ? taskId : nextId,
              direction === 'blocks' ? nextId : taskId,
            )
          : false;

        if (nextId !== (lastTarget?.id ?? null) || isCycle !== (lastTarget?.isCycle ?? false)) {
          lastTarget = nextId ? { id: nextId, isCycle } : null;
          setConnectTarget(lastTarget);
        }

        const endpoints =
          direction === 'blocks'
            ? { fromX: src.x, fromY: src.y, toX: endX, toY: endY }
            : { fromX: endX, fromY: endY, toX: src.x, toY: src.y };
        const rawPath = buildArrowPath(endpoints);
        const { stemPath, headPath } = buildArrowGeometry(
          rawPath,
          direction === 'blocks' && !nextBar ? endpoints.toX + 3 : endpoints.toX,
          endpoints.toY,
        );

        const color = isCycle ? 'var(--color-urgent)' : 'var(--color-accent)';
        path.setAttribute('d', stemPath);
        path.style.stroke = color;
        if (isCycle) path.setAttribute('data-connect-cycle', 'true');
        else path.removeAttribute('data-connect-cycle');

        head.setAttribute('d', headPath);
        head.style.fill = color;
      };

      const onKeyDown = (ev: KeyboardEvent) => {
        if (ev.key === 'Escape') {
          ev.preventDefault();
          ev.stopPropagation();
          cleanupDrag();
        }
      };

      const onUp = (ev: MouseEvent) => {
        cleanupDrag();

        // Check if dropped on a valid target
        const el = document.elementFromPoint(ev.clientX, ev.clientY) as HTMLElement | null;
        const targetBar = el?.closest(targetSelector) as HTMLElement | null;
        const targetId = targetBar?.getAttribute('data-task-bar');

        if (targetId && targetId !== taskId && onCreateRelation) {
          if (direction === 'blocks') {
            void onCreateRelation(taskId, targetId);
          } else {
            void onCreateRelation(targetId, taskId);
          }
        }
      };

      connectCleanupRef.current = cleanupDrag;
      document.addEventListener('mousemove', onMove);
      document.addEventListener('mouseup', onUp);
      window.addEventListener('keydown', onKeyDown, true);
    },
    [onCreateRelation],
  );

  // Clean up connection state on unmount
  useEffect(() => {
    return () => {
      connectCleanupRef.current?.();
      document.body.style.cursor = '';
    };
  }, []);

  // Measure the header so the pinned milestone row sits directly below it. A callback ref
  // (not an effect) because the table mounts after the loading/error early returns.
  const theadRef = useCallback((el: HTMLTableSectionElement | null) => {
    headerRafCleanupRef.current?.();
    headerRafCleanupRef.current = null;
    headerObserverRef.current?.disconnect();
    headerObserverRef.current = null;
    if (!el) return;
    setHeaderHeight(el.getBoundingClientRect().height);
    if (typeof ResizeObserver === 'undefined') return;
    let rafId: number | null = null;
    let scheduled = false;
    const ro = new ResizeObserver(() => {
      if (scheduled) return;
      scheduled = true;
      rafId = requestAnimationFrame(() => {
        scheduled = false;
        rafId = null;
        setHeaderHeight(el.getBoundingClientRect().height);
      });
    });
    ro.observe(el);
    headerObserverRef.current = ro;
    headerRafCleanupRef.current = () => {
      if (rafId !== null) cancelAnimationFrame(rafId);
      scheduled = false;
    };
  }, []);

  // Disconnect the header observer on unmount
  useEffect(
    () => () => {
      headerRafCleanupRef.current?.();
      headerObserverRef.current?.disconnect();
    },
    [],
  );

  /**
   * Scroll container ref that also binds Ctrl/Cmd + wheel zoom. The listener has to
   * be non-passive to stop the browser zooming the whole page, which React's own
   * wheel handling can't do, and it reads geometry from a ref so it is bound once.
   */
  const scrollContainerRef = useCallback((el: HTMLDivElement | null) => {
    wheelCleanupRef.current?.();
    wheelCleanupRef.current = null;
    ganttRef.current = el;
    if (!el) return;

    const onWheel = (e: WheelEvent) => {
      // Ctrl is also what a trackpad pinch reports; Cmd covers macOS
      if (!e.ctrlKey && !e.metaKey) return;
      const change = onDayWidthChangeRef.current;
      if (!change) return;
      e.preventDefault();

      const { dayWidth: currentDayWidth, fixedColsWidth: cols, chartStartMs } = geometryRef.current;
      const nextDayWidth = zoomDayWidth(currentDayWidth, wheelZoomFactor(e.deltaY, e.deltaMode));
      if (nextDayWidth === currentDayWidth) return;

      const pointerOffsetX = e.clientX - el.getBoundingClientRect().left;
      // Only anchor when the pointer is over the timeline itself — zooming while
      // hovering the left schedule columns shouldn't jump scrollLeft to pin day 0
      if (el.scrollLeft + pointerOffsetX > cols) {
        const offsetDays = anchorDayOffset({
          pointerOffsetX,
          scrollLeft: el.scrollLeft,
          fixedColsWidth: cols,
          dayWidth: currentDayWidth,
        });
        // Anchor on the date rather than the offset: changing granularity can move the
        // chart start, and the date under the pointer should still be the date under it
        zoomAnchorRef.current = { anchorMs: dayOffsetToMs(chartStartMs, offsetDays), pointerOffsetX };
      }
      change(() => nextDayWidth);
    };

    el.addEventListener('wheel', onWheel, { passive: false });
    wheelCleanupRef.current = () => {
      el.removeEventListener('wheel', onWheel);
    };
  }, []);

  useEffect(() => () => wheelCleanupRef.current?.(), []);

  /**
   * Drag the empty timeline background to pan. Bars, handles, milestones and
   * connector dots sit above the background and are matched out, so this never
   * swallows a reschedule, a resize or a dependency drag.
   */
  const handleBackgroundPan = useCallback((e: React.MouseEvent) => {
    if (e.button !== 0) return;
    const target = e.target as HTMLElement | null;
    if (!target?.closest('[data-timeline-background]')) return;

    const el = ganttRef.current;
    if (!el) return;
    e.preventDefault();

    const startX = e.clientX;
    const startScrollLeft = el.scrollLeft;
    const previousCursor = document.body.style.cursor;
    const previousUserSelect = document.body.style.userSelect;
    document.body.style.cursor = 'grabbing';
    document.body.style.userSelect = 'none';

    const onMove = (ev: MouseEvent) => {
      const maxScroll = Math.max(0, el.scrollWidth - el.clientWidth);
      el.scrollLeft = Math.min(maxScroll, Math.max(0, startScrollLeft - (ev.clientX - startX)));
    };
    const onUp = () => {
      document.removeEventListener('mousemove', onMove);
      document.removeEventListener('mouseup', onUp);
      document.body.style.cursor = previousCursor;
      document.body.style.userSelect = previousUserSelect;
      panCleanupRef.current = null;
    };
    document.addEventListener('mousemove', onMove);
    document.addEventListener('mouseup', onUp);
    panCleanupRef.current = onUp;
  }, []);

  // Don't leave a grabbing cursor behind if the chart unmounts mid-drag
  useEffect(() => () => panCleanupRef.current?.(), []);

  // Column resize handlers — store base on drag start, apply delta, persist on mouseup, revert on Escape
  const handleResizeStart = useCallback(() => {
    baseWidthsRef.current = { ...liveWidthsRef.current };
  }, []);

  const handleResizeColumn = useCallback((col: ColumnKey, delta: number) => {
    // Update the ref now rather than inside a state updater: React may defer the updater past
    // the mouseup, and the persisted widths would then miss the last move.
    const next = {
      ...liveWidthsRef.current,
      [col]: Math.min(Math.max(baseWidthsRef.current[col] + delta, getColumnDef(col).minWidth), MAX_COLUMN_WIDTH),
    };
    liveWidthsRef.current = next;
    setSavedColWidths(next);
  }, []);

  const handleResizeEnd = useCallback(() => {
    saveColumnWidths(liveWidthsRef.current);
  }, []);

  const handleResizeCancel = useCallback(() => {
    const restored = { ...baseWidthsRef.current };
    liveWidthsRef.current = restored;
    setSavedColWidths(restored);
  }, []);

  const makeKeyboardResizeHandler = useCallback(
    (col: ColumnKey) => (delta: number) => {
      const minW = getColumnDef(col).minWidth;
      const currentW = liveWidthsRef.current[col];
      const clamped = Math.min(Math.max(currentW + delta, minW), MAX_COLUMN_WIDTH);
      if (clamped === currentW) return;
      const next = { ...liveWidthsRef.current, [col]: clamped };
      liveWidthsRef.current = next;
      setSavedColWidths(next);
      saveColumnWidths(next);
    },
    [],
  );

  // All computation must happen before early returns to respect Rules of Hooks
  const todayKey = new Date().toDateString();
  const today = useMemo(() => {
    const d = new Date(todayKey);
    d.setHours(0, 0, 0, 0);
    return d;
  }, [todayKey]); // recompute on a new calendar day

  // Detect dependency violations: blocked active task starts before active blocker is due
  // Includes external tasks even when ghost rows are toggled off so local tasks still warn.
  const depViolations = useMemo(() => {
    if (!externalTasksForViolations || externalTasksForViolations.length === 0) {
      return computeDepViolations(tasks, today);
    }
    const seen = new Set(tasks.map((t) => t.id));
    const combined = [...tasks];
    for (const ext of externalTasksForViolations) {
      if (!seen.has(ext.id)) {
        seen.add(ext.id);
        combined.push(ext);
      }
    }
    return computeDepViolations(combined, today);
  }, [tasks, externalTasksForViolations, today]);

  const [collapsedProjects, setCollapsedProjects] = useState<Set<string>>(() => new Set());
  const toggleProjectCollapsed = useCallback((projId: string) => {
    setCollapsedProjects((prev) => {
      const next = new Set(prev);
      if (!next.delete(projId)) next.add(projId);
      return next;
    });
  }, []);

  const allUnscheduledTasks = useMemo(
    () => (externalUnscheduledTasks.length > 0 ? [...unscheduledTasks, ...externalUnscheduledTasks] : unscheduledTasks),
    [unscheduledTasks, externalUnscheduledTasks],
  );

  const classified = useMemo(
    () =>
      classifiedMilestonesProp ??
      classifyMilestones({
        milestones,
        tasks: milestoneTasks ?? tasks,
        unscheduledTasks,
        ...(projectTargetDate !== undefined ? { projectTargetDate } : {}),
        today,
      }),
    [classifiedMilestonesProp, milestones, milestoneTasks, tasks, unscheduledTasks, projectTargetDate, today],
  );
  const scheduledMilestones = classified.scheduled;
  const unscheduledMilestones = classified.unscheduled;

  const primaryProjectId = projectId || tasks.find((t) => !t.isExternal && t.projectId)?.projectId || '__primary__';
  const primaryProjectName = projectName || tasks.find((t) => !t.isExternal && t.projectName)?.projectName || 'Project';

  const projectGroups = useMemo(
    () =>
      buildProjectGroups({
        primaryProject: {
          id: primaryProjectId,
          name: primaryProjectName,
          ...(projectStartDate !== undefined ? { startDate: projectStartDate } : {}),
          ...(projectTargetDate !== undefined ? { targetDate: projectTargetDate } : {}),
        },
        tasks,
        unscheduledTasks: allUnscheduledTasks,
        scheduledMilestones,
        unscheduledMilestones,
        ...(externalProjects !== undefined ? { externalProjects } : {}),
        today,
      }),
    [
      primaryProjectId,
      primaryProjectName,
      projectStartDate,
      projectTargetDate,
      tasks,
      allUnscheduledTasks,
      scheduledMilestones,
      unscheduledMilestones,
      externalProjects,
      today,
    ],
  );
  const isGroupedByProject = projectGroups.length >= 2;

  const isProjectScope = !activeScope || activeScope.kind === 'project';
  const searchPlaceholder = isProjectScope ? 'Search tasks…' : 'Search items…';
  const unifiedRows = useMemo(() => propRows ?? [], [propRows]);
  const unifiedUnscheduledRows = useMemo(() => propUnscheduledRows ?? [], [propUnscheduledRows]);
  const hasAnyExpandableRow = useMemo(() => unifiedRows.some((r) => r.isExpandable), [unifiedRows]);
  const extraExternalUnscheduledTasks = useMemo(() => {
    if (externalUnscheduledTasks.length === 0) return EMPTY_TASKS;
    const filteredExt = filters ? filterTasks(externalUnscheduledTasks, filters) : externalUnscheduledTasks;
    const seen = new Set(unifiedUnscheduledRows.map((r) => r.uuid));
    return filteredExt.filter((t) => !seen.has(t.uuid));
  }, [externalUnscheduledTasks, filters, unifiedUnscheduledRows]);

  const unfilteredTasksForMilestones = useMemo(() => {
    const base = milestoneTasks ?? tasks;
    if (!externalTasksForViolations || externalTasksForViolations.length === 0) return base;
    const seen = new Set(base.map((t) => t.uuid));
    const combined = [...base];
    for (const ext of externalTasksForViolations) {
      if (!seen.has(ext.uuid)) {
        seen.add(ext.uuid);
        combined.push(ext);
      }
    }
    return combined;
  }, [milestoneTasks, tasks, externalTasksForViolations]);

  const unscheduledProjectGroups = useMemo(() => {
    if (!isProjectScope) return EMPTY_UNSCHEDULED_GROUPS;
    const groups = buildUnscheduledProjectGroups({
      primaryProject: {
        id: primaryProjectId,
        name: primaryProjectName,
        ...(projectStartDate !== undefined ? { startDate: projectStartDate } : {}),
        ...(projectTargetDate !== undefined ? { targetDate: projectTargetDate } : {}),
      },
      unscheduledTasks: allUnscheduledTasks,
      unscheduledMilestones,
      ...(externalProjects !== undefined ? { externalProjects } : {}),
      tasks: unfilteredTasksForMilestones,
      today,
    });
    if (!filters) return groups;
    return groups
      .map((group) => ({
        ...group,
        unscheduledTasks: filterTasks(group.unscheduledTasks, filters),
      }))
      .filter((group) => group.unscheduledTasks.length > 0 || group.unscheduledMilestones.length > 0);
  }, [
    isProjectScope,
    primaryProjectId,
    primaryProjectName,
    projectStartDate,
    projectTargetDate,
    allUnscheduledTasks,
    unscheduledMilestones,
    externalProjects,
    unfilteredTasksForMilestones,
    today,
    filters,
  ]);
  const isUnscheduledGrouped = isProjectScope && unscheduledProjectGroups.length >= 2;
  const singleUnscheduledGroup = unscheduledProjectGroups.length === 1 ? unscheduledProjectGroups[0] : undefined;
  const ungroupedUnscheduledMilestones = !isProjectScope
    ? []
    : singleUnscheduledGroup
      ? singleUnscheduledGroup.unscheduledMilestones
      : unscheduledMilestones;
  const ungroupedIsExternalMilestone = Boolean(
    isProjectScope && singleUnscheduledGroup && !singleUnscheduledGroup.isPrimary,
  );
  const canEditSingleUngroupedExternal =
    !isProjectScope || !singleUnscheduledGroup || singleUnscheduledGroup.isPrimary || allowExternalEdits;
  const ungroupedMilestoneDateHandler = canEditSingleUngroupedExternal ? onUpdateMilestoneDate : undefined;
  const ungroupedTaskRescheduleHandler = canEditSingleUngroupedExternal ? onReschedule : undefined;
  const totalUnscheduledTasks = isUnscheduledGrouped
    ? unscheduledProjectGroups.reduce((sum, g) => sum + g.unscheduledTasks.length, 0)
    : unifiedUnscheduledRows.length + extraExternalUnscheduledTasks.length;
  const totalUnscheduledMilestones = useMemo(
    () =>
      !isProjectScope
        ? 0
        : unscheduledProjectGroups.length > 0
          ? unscheduledProjectGroups.reduce((sum, g) => sum + g.unscheduledMilestones.length, 0)
          : unscheduledMilestones.length,
    [isProjectScope, unscheduledProjectGroups, unscheduledMilestones],
  );

  const hiddenInto = useMemo(() => {
    const base = propHiddenInto ?? new Map<string, string>();
    if (!isGroupedByProject || collapsedProjects.size === 0) return base;
    const collapsedGroupHidden = buildCollapsedProjectHiddenInto(projectGroups, collapsedProjects);
    if (collapsedGroupHidden.size === 0) return base;
    const merged = new Map(base);
    for (const [taskId, barId] of collapsedGroupHidden) {
      merged.set(taskId, barId);
    }
    return merged;
  }, [propHiddenInto, isGroupedByProject, collapsedProjects, projectGroups]);
  const dependencyEdges = useMemo(() => resolveDependencyEdges(tasks, hiddenInto), [tasks, hiddenInto]);
  // A selection only stays active while its dependency is still drawn (including rolled-up edges on
  // collapsed parents). Otherwise nothing stays dimmed or highlighted for a missing arrow.
  const activeSelectedArrow = useMemo(() => {
    if (!selectedArrow) return null;
    return dependencyEdges.some((e) => e.sourceId === selectedArrow.sourceId && e.targetId === selectedArrow.targetId)
      ? selectedArrow
      : null;
  }, [selectedArrow, dependencyEdges]);

  useEffect(() => {
    if (selectedArrow && !activeSelectedArrow) setSelectedArrow(null);
  }, [selectedArrow, activeSelectedArrow]);

  useEffect(() => {
    if (!activeSelectedArrow) return;
    const onDocClick = (e: MouseEvent) => {
      const target = e.target as HTMLElement | null;
      if (target?.closest('[data-arrow-hit-target]')) return;
      setSelectedArrow(null);
    };
    document.addEventListener('click', onDocClick);
    return () => {
      document.removeEventListener('click', onDocClick);
    };
  }, [activeSelectedArrow]);

  const handleRemoveArrow = useCallback(
    (sourceId: string, targetId: string) => {
      if (!onRemoveRelation) return;
      const edge = dependencyEdges.find((e) => e.sourceId === sourceId && e.targetId === targetId);
      if (!edge) return;
      setSelectedArrow(null);
      for (const m of edge.members) {
        void onRemoveRelation(m.sourceId, m.targetId);
      }
    },
    [dependencyEdges, onRemoveRelation],
  );

  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        if (e.defaultPrevented) return;
        setSelectedArrow(null);
        return;
      }
      if (
        (e.key === 'Delete' || e.key === 'Backspace') &&
        !e.defaultPrevented &&
        activeSelectedArrow &&
        onRemoveRelation
      ) {
        const target = e.target instanceof Element ? e.target : null;
        if (target?.closest('input, textarea, select, [contenteditable="true"], [data-inline-edit]')) return;
        if (target instanceof HTMLElement && target.isContentEditable) return;
        e.preventDefault();
        handleRemoveArrow(activeSelectedArrow.sourceId, activeSelectedArrow.targetId);
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => {
      window.removeEventListener('keydown', handleKeyDown);
    };
  }, [activeSelectedArrow, onRemoveRelation, handleRemoveArrow]);

  const highlightedTaskIds = useMemo(() => {
    if (!activeSelectedArrow) return undefined;
    return new Set([activeSelectedArrow.sourceId, activeSelectedArrow.targetId]);
  }, [activeSelectedArrow]);

  const hasScheduledContent = unifiedRows.length > 0 || (!isProjectScope && tasks.some((t) => t.isExternal));

  useEffect(() => {
    setHasContentForFilterCheck(hasScheduledContent);
  }, [hasScheduledContent]);

  const { chartStart, totalDays } = useMemo(() => {
    if (!hasScheduledContent) return { chartStart: today, totalDays: 0 };

    // If user set explicit date range, use it (supporting open-ended from-only or to-only ranges)
    let chartStart: Date;
    let chartEnd: Date;

    if (dateFrom && dateTo) {
      chartStart = new Date(dateFrom + 'T00:00:00');
      chartEnd = new Date(dateTo + 'T00:00:00');
      if (chartEnd < chartStart) chartEnd = new Date(chartStart);
    } else {
      let minTs = today.getTime();
      let maxTs = minTs;
      const considerIso = (iso?: string | null) => {
        if (!iso) return;
        const ts = new Date(iso + 'T00:00:00').getTime();
        if (ts < minTs) minTs = ts;
        if (ts > maxTs) maxTs = ts;
      };
      for (const t of tasks) {
        considerIso(t.due);
        considerIso(t.startDate);
      }
      for (const r of unifiedRows) {
        considerIso(r.due);
        considerIso(r.startDate);
        if (r.milestones) {
          for (const m of r.milestones) {
            considerIso(m.effectiveTargetDate ?? m.targetDate);
          }
        }
      }
      for (const m of scheduledMilestones) {
        considerIso(m.effectiveTargetDate);
      }
      if (isGroupedByProject) {
        for (const group of projectGroups) {
          considerIso(group.summaryStart);
          considerIso(group.summaryEnd);
          for (const m of group.scheduledMilestones) {
            considerIso(m.effectiveTargetDate);
          }
        }
      }

      const minDate = new Date(minTs);
      const maxDate = new Date(maxTs);
      if (dateFrom) {
        chartStart = new Date(dateFrom + 'T00:00:00');
      } else {
        chartStart = new Date(minDate);
        chartStart.setDate(chartStart.getDate() - 2);
      }
      if (dateTo) {
        chartEnd = new Date(dateTo + 'T00:00:00');
      } else {
        chartEnd = new Date(maxDate);
        chartEnd.setDate(chartEnd.getDate() + 3);
      }
      if (chartEnd < chartStart) chartEnd = new Date(chartStart);
    }

    // Snap the range to whole week/month/quarter columns so the timeline never starts or ends mid-cell
    if (timeScale === 'week') {
      chartStart = startOfWeek(chartStart);
    } else if (timeScale === 'month') {
      chartStart = new Date(chartStart);
      chartStart.setDate(1);
    } else if (timeScale === 'quarter') {
      chartStart = startOfQuarter(chartStart);
    }

    const dataDays = daysBetween(chartStart, chartEnd);

    const fixedCols = totalColumnWidth(visibleColumns, colWidths);
    const targetViewportWidth =
      viewportWidth > 0 ? viewportWidth : typeof window !== 'undefined' ? window.innerWidth : 1200;
    const minDaysToFill = Math.ceil(Math.max(targetViewportWidth - fixedCols, 0) / dayWidth);
    let totalDays = Math.max(dataDays, minDaysToFill);

    if (timeScale === 'week') {
      totalDays = Math.ceil(totalDays / 7) * 7;
    } else if (timeScale === 'month') {
      const end = new Date(chartStart);
      end.setDate(end.getDate() + totalDays);
      if (end.getDate() !== 1) {
        end.setDate(1);
        end.setMonth(end.getMonth() + 1);
      }
      totalDays = daysBetween(chartStart, end);
    } else if (timeScale === 'quarter') {
      const end = new Date(chartStart);
      end.setDate(end.getDate() + totalDays);
      const qStart = startOfQuarter(end);
      if (qStart.getTime() < end.getTime()) {
        qStart.setMonth(qStart.getMonth() + 3);
      }
      totalDays = daysBetween(chartStart, qStart);
    }

    return { chartStart, totalDays };
  }, [
    hasScheduledContent,
    tasks,
    unifiedRows,
    scheduledMilestones,
    isGroupedByProject,
    projectGroups,
    today,
    visibleColumns,
    colWidths,
    dayWidth,
    dateFrom,
    dateTo,
    timeScale,
    viewportWidth,
  ]);

  const isMultiYear = useMemo(() => {
    if (totalDays <= 0) return false;
    const end = new Date(chartStart);
    end.setDate(end.getDate() + totalDays - 1);
    return chartStart.getFullYear() !== end.getFullYear();
  }, [chartStart, totalDays]);

  // Calendar header (memoized): a top row of coarse groups (months, or years at month/quarter
  // scale) and a bottom row of cells matching the current time scale.
  const { topCells, bottomCells } = useMemo(() => {
    const cells = buildTimeCells(chartStart, totalDays, timeScale);

    const topCells: { label: string; days: number }[] = [];
    for (const c of cells) {
      const label =
        timeScale === 'month' || timeScale === 'quarter'
          ? String(c.start.getFullYear())
          : formatMonthYearLabel(c.start);
      const last = topCells[topCells.length - 1];
      if (last && last.label === label) last.days += c.days;
      else topCells.push({ label, days: c.days });
    }

    // Company-wide days off get a header tint and the entry name as a tooltip (day scale only)
    const companyEntries = timeScale === 'day' ? (daysOff ?? []).filter((e) => !e.assigneeName) : [];

    const bottomCells = cells.map((c) => {
      const end = new Date(c.start);
      end.setDate(end.getDate() + c.days - 1);
      const iso = formatIsoDate(c.start);
      const names = companyEntries.filter((e) => iso >= e.startDate && iso <= e.endDate).map((e) => e.label);
      return {
        days: c.days,
        dayOff: names.length > 0 ? names.join(', ') : undefined,
        isWeekend: timeScale === 'day' && isWeekend(c.start),
        isCurrent: today >= c.start && today <= end,
        label:
          timeScale === 'day'
            ? String(c.start.getDate())
            : timeScale === 'week'
              ? formatDateCompact(iso, false)
              : timeScale === 'quarter'
                ? `Q${String(Math.floor(c.start.getMonth() / 3) + 1)}`
                : formatMonthShortLabel(c.start),
        sub: timeScale === 'day' ? ['Su', 'Mo', 'Tu', 'We', 'Th', 'Fr', 'Sa'][c.start.getDay()] : undefined,
      };
    });

    return { topCells, bottomCells };
  }, [chartStart, totalDays, today, timeScale, daysOff]);

  // Milestone positions (memoized)
  const milestonesInRange = useMemo(
    () =>
      scheduledMilestones
        .map((m) => {
          const mDate = new Date(m.effectiveTargetDate + 'T00:00:00');
          const dayOffset = daysBetween(chartStart, mDate);
          return { ...m, dayOffset };
        })
        .filter((m) => m.dayOffset >= 0 && m.dayOffset < totalDays),
    [scheduledMilestones, chartStart, totalDays],
  );

  const todayOffset = daysBetween(chartStart, today);
  const showTodayLine = timeScale !== 'day' && todayOffset >= 0 && todayOffset < totalDays;

  // Stagger milestone labels across two compact sub-rows so nearby names don't collide
  const milestoneLanes = useMemo(
    () => assignMilestoneLanes(milestonesInRange, dayWidth, totalDays * dayWidth),
    [milestonesInRange, dayWidth, totalDays],
  );

  // Issues per milestone — powers the drawer's progress bar and issue list
  const issuesByMilestone = useMemo(() => {
    const map = new Map<string, Task[]>();
    const seen = new Set<string>();
    for (const t of [...(milestoneTasks ?? tasks), ...allUnscheduledTasks]) {
      if (!t.milestoneId || seen.has(t.uuid)) continue;
      seen.add(t.uuid);
      let list = map.get(t.milestoneId);
      if (!list) {
        list = [];
        map.set(t.milestoneId, list);
      }
      list.push(t);
    }
    return map;
  }, [milestoneTasks, tasks, allUnscheduledTasks]);

  const statusTypeByStatus = useMemo(() => {
    if (propStatusTypeByStatus) return propStatusTypeByStatus;
    const map = new Map<string, string>();
    for (const t of [...tasks, ...allUnscheduledTasks]) {
      if (t.status && t.statusType) {
        map.set(t.status, t.statusType);
      }
    }
    return map;
  }, [propStatusTypeByStatus, tasks, allUnscheduledTasks]);

  const knownTasksList = useMemo(() => {
    if (!allKnownTasks || allKnownTasks.length === 0) return tasks;
    const seen = new Set(allKnownTasks.map((t) => t.id));
    const extra = tasks.filter((t) => !seen.has(t.id));
    return extra.length > 0 ? [...allKnownTasks, ...extra] : allKnownTasks;
  }, [allKnownTasks, tasks]);
  knownTasksListRef.current = knownTasksList;
  const getKnownTasksList = useCallback(() => knownTasksListRef.current, []);

  const primaryTasksByProject = useMemo(() => {
    const map = new Map<string, Task[]>();
    for (const t of knownTasksList) {
      if (t.isExternal || !t.projectId) continue;
      let list = map.get(t.projectId);
      if (!list) {
        list = [];
        map.set(t.projectId, list);
      }
      list.push(t);
    }
    return map;
  }, [knownTasksList]);

  const taskByIdMap = useMemo(() => {
    const map = new Map<string, Task>();
    for (const t of knownTasksList) map.set(t.id, t);
    return map;
  }, [knownTasksList]);
  const taskByIdMapRef = useRef(taskByIdMap);
  taskByIdMapRef.current = taskByIdMap;
  const getTaskByIdMap = useCallback(() => taskByIdMapRef.current, []);

  const issuesByMilestoneRef = useRef(issuesByMilestone);
  issuesByMilestoneRef.current = issuesByMilestone;

  // Drag a milestone horizontally to reschedule it; a click without movement opens the drawer.
  const handleMilestoneMouseDown = useCallback(
    (
      e: React.MouseEvent,
      milestone: ClassifiedMilestone & { dayOffset: number },
      allowDrag = true,
      isExternal = false,
    ) => {
      if (e.button !== 0) return;
      e.preventDefault();
      e.stopPropagation();

      const issues = issuesByMilestoneRef.current.get(milestone.id) || [];

      // Read-only (no update handler or non-editable external milestone): click still opens the drawer, no dragging.
      if (!onUpdateMilestoneDate || !allowDrag) {
        openMilestonePanel(milestone, issues, { isExternal });
        return;
      }

      milestoneDragCleanupRef.current?.();
      milestoneDragRef.current = { id: milestone.id, startX: e.clientX, didDrag: false };
      setMilestoneDrag({ id: milestone.id, delta: 0 });
      const prevCursor = document.body.style.cursor;
      document.body.style.cursor = 'col-resize';

      let rafId: number | null = null;
      let lastFlush = 0;

      const cleanup = () => {
        if (rafId !== null) {
          cancelAnimationFrame(rafId);
          rafId = null;
        }
        document.removeEventListener('mousemove', onMove);
        document.removeEventListener('mouseup', onUp);
        window.removeEventListener('keydown', onKeyDown, true);
        document.body.style.cursor = prevCursor;
        milestoneDragCleanupRef.current = null;
      };

      const onMove = (ev: MouseEvent) => {
        const ref = milestoneDragRef.current;
        if (!ref) return;
        const delta = ev.clientX - ref.startX;
        if (Math.abs(delta) > 3) ref.didDrag = true;
        const now = typeof performance !== 'undefined' ? performance.now() : Date.now();
        if (lastFlush === 0 || now - lastFlush >= 16) {
          lastFlush = now;
          if (rafId !== null) {
            cancelAnimationFrame(rafId);
            rafId = null;
          }
          setMilestoneDrag({ id: ref.id, delta });
        } else if (rafId === null) {
          const pendingDelta = delta;
          rafId = requestAnimationFrame(() => {
            rafId = null;
            lastFlush = typeof performance !== 'undefined' ? performance.now() : Date.now();
            const active = milestoneDragRef.current;
            if (active) setMilestoneDrag({ id: active.id, delta: pendingDelta });
          });
        }
      };

      const onKeyDown = (ev: KeyboardEvent) => {
        if (ev.key === 'Escape') {
          ev.preventDefault();
          ev.stopPropagation();
          cleanup();
          milestoneDragRef.current = null;
          setMilestoneDrag(null);
        }
      };

      const onUp = (ev: MouseEvent) => {
        cleanup();

        const ref = milestoneDragRef.current;
        milestoneDragRef.current = null;
        setMilestoneDrag(null);
        if (!ref) return;

        // No movement → treat as a click and open the drawer
        if (!ref.didDrag) {
          openMilestonePanel(milestone, issues, { isExternal });
          return;
        }

        const days = Math.round((ev.clientX - ref.startX) / dayWidth);
        const anchorDate = milestone.effectiveTargetDate;
        if (days === 0 || !anchorDate) return;

        const nd = new Date(anchorDate + 'T00:00:00');
        nd.setDate(nd.getDate() + days);
        const iso = `${String(nd.getFullYear())}-${String(nd.getMonth() + 1).padStart(2, '0')}-${String(nd.getDate()).padStart(2, '0')}`;
        void onUpdateMilestoneDate(milestone.id, iso);
      };

      milestoneDragCleanupRef.current = cleanup;
      document.addEventListener('mousemove', onMove);
      document.addEventListener('mouseup', onUp);
      window.addEventListener('keydown', onKeyDown, true);
    },
    [dayWidth, onUpdateMilestoneDate],
  );

  const handleMilestoneClick = useCallback((milestone: ClassifiedMilestone, isExternal = false) => {
    openMilestonePanel(milestone, issuesByMilestoneRef.current.get(milestone.id) || [], { isExternal });
  }, []);

  const handleMilestoneKeyReschedule = useCallback(
    (milestone: ClassifiedMilestone, deltaDays: number) => {
      if (!onUpdateMilestoneDate || deltaDays === 0) return;
      const anchorDate = milestone.effectiveTargetDate;
      if (!anchorDate) return;
      const nd = new Date(anchorDate + 'T00:00:00');
      nd.setDate(nd.getDate() + deltaDays);
      void onUpdateMilestoneDate(milestone.id, formatIsoDate(nd));
    },
    [onUpdateMilestoneDate],
  );

  const companyNonWorkSpans = useMemo(
    () => (daysOff && daysOff.length > 0 ? buildNonWorkSpans(daysOff, '', chartStart, totalDays) : []),
    [daysOff, chartStart, totalDays],
  );
  const milestoneX = useCallback(
    (m: { id: string; dayOffset: number }) =>
      m.dayOffset * dayWidth + dayWidth / 2 + (milestoneDrag?.id === m.id ? milestoneDrag.delta : 0),
    [dayWidth, milestoneDrag],
  );

  /** Date label shown while dragging, reflecting the snapped day offset. */
  const draggedDateLabel = useCallback(
    (m: ClassifiedMilestone & { dayOffset: number }) => {
      const anchorDate = m.effectiveTargetDate;
      if (milestoneDrag?.id !== m.id || !anchorDate) return null;
      const days = Math.round(milestoneDrag.delta / dayWidth);
      if (days === 0) return null;
      const d = new Date(anchorDate + 'T00:00:00');
      d.setDate(d.getDate() + days);
      return formatDateCompact(formatIsoDate(d), isMultiYear || d.getFullYear() !== today.getFullYear());
    },
    [milestoneDrag, dayWidth, isMultiYear, today],
  );

  const fixedColsWidth = totalColumnWidth(visibleColumns, colWidths);
  geometryRef.current = { dayWidth, fixedColsWidth, chartStartMs: chartStart.getTime() };

  // Model-driven bar coordinates, cumulative row heights, and per-row obstacle rects for dependency arrows
  const arrowLayout = useMemo(() => {
    if (!hasScheduledContent) {
      return { bars: [] as BarRect[], obstacles: [] as ObstacleRect[], contentHeight: 0 };
    }

    const bars: BarRect[] = [];
    const obstacles: ObstacleRect[] = [];
    const timelineWidth = totalDays * dayWidth;
    let y = headerHeight;

    const addMilestoneObstacles = (
      items: Array<ClassifiedMilestone & { dayOffset: number }>,
      lanes: Map<string, 0 | 1>,
      rowTop: number,
      hasMultipleLanes: boolean,
      ownerId?: string,
    ) => {
      for (const m of items) {
        const x = fixedColsWidth + m.dayOffset * dayWidth + dayWidth / 2;
        const width = estimateMilestoneWidth(m.name);
        const flipLeft = isMilestoneLabelFlipped(x - fixedColsWidth, timelineWidth, width);
        const lane = lanes.get(m.id) ?? 0;
        const top = hasMultipleLanes ? rowTop + (lane === 0 ? 3 : 23) : rowTop + (ROW_HEIGHT - 18) / 2;
        const left = flipLeft ? x - width - 8 : x - 8;
        const right = flipLeft ? x + 8 : x + width + 8;
        obstacles.push({
          left,
          right,
          top,
          bottom: top + 18,
          ...(ownerId !== undefined ? { ownerId } : {}),
          kind: 'milestone',
        });
      }
    };

    const addRowBarAndObstacles = (row: GanttRowItem, rowTop: number) => {
      const cy = rowTop + ROW_HEIGHT / 2;
      const barId = row.kind === 'issue' ? row.id : row.rowKey;

      if (row.due) {
        const dueDate = new Date(row.due + 'T00:00:00');
        const startDate = row.startDate ? new Date(row.startDate + 'T00:00:00') : null;
        const isDone = isTaskDone(row);
        const { barLeft, barWidth } = computeBarDayRange({
          chartStart,
          today,
          dueDate,
          startDate,
          isDone,
          dayWidth,
        });
        const visualWidth = Math.max(barWidth, 20);
        const left = fixedColsWidth + barLeft;
        const right = left + visualWidth;
        const top = cy - BAR_HEIGHT / 2;
        const bottom = cy + BAR_HEIGHT / 2;

        if (right > left) {
          bars.push({ rowKey: row.rowKey, id: barId, left, right, top, bottom, centerY: cy });
          obstacles.push({ left, right, top, bottom, ownerId: barId, kind: 'bar' });

          if (barWidth < Math.max(dayWidth * 1.8, 48)) {
            const daysLeft = daysBetween(today, dueDate);
            const labelText = isDone
              ? '✓ Done'
              : row.totalChildren > 0
                ? `${String(row.completedChildren)}/${String(row.totalChildren)}`
                : daysLeft < 0
                  ? `${String(Math.abs(daysLeft))}d late`
                  : `${String(daysLeft)}d`;
            const estLabelWidth = Math.max(24, labelText.length * 6.5 + 14);
            const labelLeft = right + 6;
            obstacles.push({
              left: labelLeft,
              right: labelLeft + estLabelWidth,
              top: cy - 9,
              bottom: cy + 9,
              ownerId: barId,
              kind: 'label',
            });
          }
        }
      }

      if (!isProjectScope && row.kind === 'project' && row.milestones && row.milestones.length > 0) {
        const projectTasks = row.projectId
          ? knownTasksList.filter((t) => !t.isExternal && t.projectId === row.projectId)
          : [];
        const { scheduled } = classifyMilestones({
          milestones: row.milestones,
          tasks: projectTasks,
          projectTargetDate: row.due || null,
          today,
        });
        const inRange = scheduled
          .map((m) => ({ ...m, dayOffset: daysBetween(chartStart, new Date(m.effectiveTargetDate + 'T00:00:00')) }))
          .filter((m) => m.dayOffset >= 0 && m.dayOffset <= totalDays);
        if (inRange.length > 0) {
          const lanes = assignMilestoneLanes(inRange, dayWidth, timelineWidth);
          addMilestoneObstacles(inRange, lanes, rowTop, lanes.size > 1, row.rowKey);
        }
      }
    };

    const addGroupSummaryAndMilestones = (group: (typeof projectGroups)[number], rowTop: number) => {
      if (group.summaryStart && group.summaryEnd) {
        const summaryStartOffset = daysBetween(chartStart, new Date(group.summaryStart + 'T00:00:00'));
        const summaryEndOffset = daysBetween(chartStart, new Date(group.summaryEnd + 'T00:00:00'));
        const summaryLeft = summaryStartOffset * dayWidth;
        const summaryWidth = Math.max((summaryEndOffset - summaryStartOffset + 1) * dayWidth, dayWidth);
        const barId = projectBarId(group.id);
        const left = fixedColsWidth + summaryLeft;
        const right = left + summaryWidth;
        const cy = rowTop + MILESTONE_ROW_HEIGHT / 2;
        const top = cy - 11;
        const bottom = cy + 11;
        if (right > left) {
          bars.push({ rowKey: barId, id: barId, left, right, top, bottom, centerY: cy });
          obstacles.push({ left, right, top, bottom, ownerId: barId, kind: 'bar' });
        }
      }
      const inRange = group.scheduledMilestones
        .map((m) => ({ ...m, dayOffset: daysBetween(chartStart, new Date(m.effectiveTargetDate + 'T00:00:00')) }))
        .filter((m) => m.dayOffset >= 0 && m.dayOffset <= totalDays);
      if (inRange.length > 0) {
        const lanes = assignMilestoneLanes(inRange, dayWidth, timelineWidth);
        addMilestoneObstacles(inRange, lanes, rowTop, true, projectBarId(group.id));
      }
    };

    if (!isProjectScope) {
      for (const row of unifiedRows) {
        addRowBarAndObstacles(row, y);
        y += ROW_HEIGHT;
      }
      for (const group of projectGroups) {
        if (group.isPrimary || !group.tasks.some((t) => t.isExternal)) continue;
        addGroupSummaryAndMilestones(group, y);
        y += MILESTONE_ROW_HEIGHT;
        if (!collapsedProjects.has(group.id)) {
          for (const t of group.tasks) {
            if (!t.isExternal) continue;
            addRowBarAndObstacles(taskToRow(t, t.id, 0, 0, false, false), y);
            y += ROW_HEIGHT;
          }
        }
      }
    } else if (!isGroupedByProject) {
      y += MILESTONE_ROW_HEIGHT;
      for (const row of unifiedRows) {
        addRowBarAndObstacles(row, y);
        y += ROW_HEIGHT;
      }
    } else {
      for (const group of projectGroups) {
        addGroupSummaryAndMilestones(group, y);
        y += MILESTONE_ROW_HEIGHT;
        if (!collapsedProjects.has(group.id)) {
          const groupTaskUuids = new Set(group.tasks.map((t) => t.uuid));
          for (const row of unifiedRows) {
            if (!groupTaskUuids.has(row.uuid)) continue;
            addRowBarAndObstacles(row, y);
            y += ROW_HEIGHT;
          }
        }
      }
    }

    return { bars, obstacles, contentHeight: y };
  }, [
    hasScheduledContent,
    headerHeight,
    fixedColsWidth,
    totalDays,
    dayWidth,
    chartStart,
    today,
    isProjectScope,
    isGroupedByProject,
    unifiedRows,
    projectGroups,
    collapsedProjects,
    knownTasksList,
  ]);

  // Put the anchored date back under the pointer once the new zoom has been laid out
  useLayoutEffect(() => {
    const anchor = zoomAnchorRef.current;
    if (!anchor) return;
    zoomAnchorRef.current = null;
    const el = ganttRef.current;
    if (!el) return;
    const contentWidth = fixedColsWidth + totalDays * dayWidth;
    const maxScrollLeft = Math.max(0, Math.max(contentWidth, el.clientWidth) - el.clientWidth);
    el.scrollLeft = anchoredScrollLeft({
      anchorDayOffset: msToDayOffset(chartStart.getTime(), anchor.anchorMs),
      pointerOffsetX: anchor.pointerOffsetX,
      fixedColsWidth,
      dayWidth,
      maxScrollLeft,
    });
  }, [dayWidth, chartStart, fixedColsWidth, totalDays]);

  // Early returns — after all hooks
  if (loading) {
    return (
      <div className="h-full w-full bg-bg-primary overflow-hidden flex items-center justify-center">
        <div className="text-center text-text-secondary">
          <div className="w-10 h-10 mx-auto mb-4 border-3 border-border-primary border-t-accent rounded-full animate-spin" />
          <div className="text-sm">Fetching issues from Linear...</div>
          <p className="text-xs text-text-muted mt-1">This may take a few seconds</p>
        </div>
      </div>
    );
  }

  if (error) {
    return (
      <div className="h-full w-full bg-bg-primary overflow-hidden flex items-center justify-center">
        <div className="text-center py-20 px-6">
          <div className="w-12 h-12 mx-auto mb-4 rounded-full bg-urgent/10 flex items-center justify-center">
            <svg
              width="24"
              height="24"
              viewBox="0 0 24 24"
              fill="none"
              stroke="currentColor"
              strokeWidth="1.5"
              strokeLinecap="round"
              className="text-urgent"
            >
              <circle cx="12" cy="12" r="10" />
              <line x1="12" y1="8" x2="12" y2="12" />
              <line x1="12" y1="16" x2="12.01" y2="16" />
            </svg>
          </div>
          <h3 className="text-base font-semibold text-text-primary mb-2">Something went wrong</h3>
          <p className="text-sm text-text-secondary mb-1 max-w-md mx-auto">{error}</p>
          {onRetry && (
            <button
              type="button"
              onClick={onRetry}
              className="mt-3 px-3.5 py-1.5 rounded-md bg-accent text-white text-xs font-medium hover:bg-accent-light transition-colors cursor-pointer"
            >
              Retry
            </button>
          )}
          <p className="text-xs text-text-muted mt-2">
            Press <kbd className="px-1.5 py-0.5 bg-bg-hover rounded border border-border-secondary text-[10px]">R</kbd>{' '}
            to retry
          </p>
        </div>
      </div>
    );
  }

  if (!hasScheduledContent && !totalUnscheduledTasks && !totalUnscheduledMilestones) {
    return (
      <div className="h-full w-full bg-bg-primary overflow-auto flex items-center justify-center">
        <div className="text-center py-16 px-6">
          <div className="w-12 h-12 mx-auto mb-4 rounded-full bg-accent/10 flex items-center justify-center">
            <svg
              width="24"
              height="24"
              viewBox="0 0 24 24"
              fill="none"
              stroke="currentColor"
              strokeWidth="1.5"
              strokeLinecap="round"
              className="text-accent"
            >
              <rect x="3" y="4" width="18" height="18" rx="2" />
              <line x1="16" y1="2" x2="16" y2="6" />
              <line x1="8" y1="2" x2="8" y2="6" />
              <line x1="3" y1="10" x2="21" y2="10" />
            </svg>
          </div>
          <h3 className="text-base font-semibold text-text-primary mb-2">
            {isProjectScope ? 'No tasks to display' : 'No items to display'}
          </h3>
          <p className="text-sm text-text-secondary max-w-sm mx-auto mb-4">
            {isProjectScope
              ? "This could mean your current filters don't match any tasks, or the selected project has no issues yet."
              : "This could mean your current filters don't match any loaded items, or this scope has no scheduled items yet."}
          </p>
          <div className="flex items-center justify-center gap-3 flex-wrap text-xs text-text-muted">
            {unloadedProjectCount > 0 && onLoadAllProjects && (
              <button
                type="button"
                onClick={onLoadAllProjects}
                disabled={loadingAllProjects}
                className="px-2.5 py-1 bg-accent text-white rounded-md hover:bg-accent-light cursor-pointer transition-colors disabled:opacity-50"
              >
                {loadingAllProjects
                  ? 'Loading projects…'
                  : `Load all ${String(unloadedProjectCount)} projects to search issues`}
              </button>
            )}
            <span>Try:</span>
            {onFiltersChange ? (
              <button
                type="button"
                onClick={() => {
                  onFiltersChange({
                    search: '',
                    assignee: '',
                    status: '',
                    dateFrom: '',
                    dateTo: '',
                    showCompleted: true,
                  });
                }}
                className="px-2 py-1 bg-bg-hover hover:bg-bg-hover/80 text-text-primary rounded-md border border-border-primary cursor-pointer transition-colors"
              >
                Clear filters
              </button>
            ) : (
              <span className="px-2 py-1 bg-bg-hover rounded-md border border-border-primary">Clear filters</span>
            )}
            {onSwitchScope ? (
              <button
                type="button"
                onClick={onSwitchScope}
                className="px-2 py-1 bg-bg-hover hover:bg-bg-hover/80 text-text-primary rounded-md border border-border-primary cursor-pointer transition-colors"
              >
                {isProjectScope ? 'Switch project' : 'Switch folder'}
              </button>
            ) : (
              <span>{isProjectScope ? 'or switch project above' : 'or switch folder above'}</span>
            )}
          </div>
        </div>
      </div>
    );
  }

  // No scheduled tasks/rows but some unscheduled items — show a hint banner + the unscheduled subgroups
  if (!hasScheduledContent && (totalUnscheduledTasks > 0 || totalUnscheduledMilestones > 0)) {
    return (
      <div className="h-full w-full bg-bg-primary overflow-auto">
        <div className="max-w-2xl mx-auto py-12 px-6">
          <div className="text-center mb-8">
            <div className="w-12 h-12 mx-auto mb-4 rounded-full bg-accent/10 flex items-center justify-center">
              <svg
                width="24"
                height="24"
                viewBox="0 0 24 24"
                fill="none"
                stroke="currentColor"
                strokeWidth="1.5"
                strokeLinecap="round"
                className="text-accent"
              >
                <rect x="3" y="4" width="18" height="18" rx="2" />
                <line x1="16" y1="2" x2="16" y2="6" />
                <line x1="8" y1="2" x2="8" y2="6" />
                <line x1="3" y1="10" x2="21" y2="10" />
              </svg>
            </div>
            <h3 className="text-base font-semibold text-text-primary mb-2">
              {isProjectScope ? 'No issues with dates yet' : 'No items with dates yet'}
            </h3>
            <p className="text-sm text-text-secondary max-w-md mx-auto">
              {totalUnscheduledTasks > 0
                ? isProjectScope
                  ? `${String(totalUnscheduledTasks)} ${totalUnscheduledTasks === 1 ? 'issue' : 'issues'} need a due date — or add a target date to the project in Linear, and they'll all line up against it.`
                  : `${String(totalUnscheduledTasks)} unscheduled ${totalUnscheduledTasks === 1 ? 'item needs' : 'items need'} a target date.`
                : `${String(totalUnscheduledMilestones)} ${totalUnscheduledMilestones === 1 ? 'milestone has' : 'milestones have'} no target date yet.`}
            </p>
          </div>
          {isUnscheduledGrouped ? (
            <div className="space-y-6">
              {unscheduledProjectGroups.map((group) => (
                <div key={group.id} data-unscheduled-project-group={group.id} className="space-y-3">
                  <div className="text-xs font-semibold text-text-primary border-b border-border-primary pb-1">
                    {group.name}
                  </div>
                  {group.unscheduledTasks.length > 0 && (
                    <div data-testid="unscheduled-issues-group">
                      <div className="text-[11px] font-semibold uppercase tracking-wider text-text-muted mb-2">
                        Issues
                      </div>
                      <UnscheduledList
                        tasks={group.unscheduledTasks}
                        {...(group.isPrimary || allowExternalEdits ? (onReschedule ? { onReschedule } : {}) : {})}
                        {...(onOpenRowDetail ? { onOpenRowDetail } : {})}
                        expanded
                      />
                    </div>
                  )}
                  {group.unscheduledMilestones.length > 0 && (
                    <div data-testid="unscheduled-milestones-group">
                      <div className="text-[11px] font-semibold uppercase tracking-wider text-text-muted mb-2">
                        Milestones
                      </div>
                      <UnscheduledMilestoneList
                        milestones={group.unscheduledMilestones}
                        {...(group.isPrimary || allowExternalEdits
                          ? onUpdateMilestoneDate
                            ? { onUpdateMilestoneDate }
                            : {}
                          : {})}
                        isExternal={!group.isPrimary}
                        expanded
                      />
                    </div>
                  )}
                </div>
              ))}
            </div>
          ) : (
            <div className="space-y-6">
              {totalUnscheduledTasks > 0 && (
                <div data-testid="unscheduled-issues-group">
                  <div className="text-[11px] font-semibold uppercase tracking-wider text-text-muted mb-2">
                    {isProjectScope ? 'Issues' : 'Items'}
                  </div>
                  <UnscheduledList
                    tasks={extraExternalUnscheduledTasks}
                    rows={unifiedUnscheduledRows}
                    {...(ungroupedTaskRescheduleHandler ? { onReschedule: ungroupedTaskRescheduleHandler } : {})}
                    {...(onRescheduleRow ? { onRescheduleRow } : {})}
                    {...(onOpenRowDetail ? { onOpenRowDetail } : {})}
                    allowExternalEdits={allowExternalEdits}
                    expanded
                  />
                </div>
              )}
              {ungroupedUnscheduledMilestones.length > 0 && (
                <div data-testid="unscheduled-milestones-group">
                  <div className="text-[11px] font-semibold uppercase tracking-wider text-text-muted mb-2">
                    Milestones
                  </div>
                  <UnscheduledMilestoneList
                    milestones={ungroupedUnscheduledMilestones}
                    {...(ungroupedMilestoneDateHandler ? { onUpdateMilestoneDate: ungroupedMilestoneDateHandler } : {})}
                    isExternal={ungroupedIsExternalMilestone}
                    expanded
                  />
                </div>
              )}
            </div>
          )}
        </div>
      </div>
    );
  }

  const renderMilestoneDiamonds = (
    items: Array<ClassifiedMilestone & { dayOffset: number }>,
    lanes: Map<string, 0 | 1>,
    canDrag: boolean,
    isExternal = false,
  ) =>
    items.map((m) => {
      const dragging = milestoneDrag?.id === m.id;
      const dateLabel = draggedDateLabel(m);
      const x = milestoneX(m);
      const lane = lanes.get(m.id) ?? 0;
      const labelText = dateLabel ?? m.name;
      const width = estimateMilestoneWidth(labelText);
      const flipLeft = isMilestoneLabelFlipped(x, totalDays * dayWidth, width);
      const dateDisplay = m.isTargetImplicit
        ? `~${m.effectiveTargetDate} (estimated from ${String(m.derivedIssueCount)} ${m.derivedIssueCount === 1 ? 'issue' : 'issues'})`
        : m.effectiveTargetDate;
      const tooltip = canDrag
        ? `${m.name} — ${dateDisplay} · drag to reschedule, click for details`
        : `${m.name} — ${dateDisplay}`;
      const ariaLabel = canDrag
        ? `${m.name}, milestone target date ${dateDisplay}. Use Left/Right arrow keys or drag to reschedule, Enter for details.`
        : `${m.name}, milestone target date ${dateDisplay}`;

      return (
        <div
          key={m.id}
          className="absolute select-none pointer-events-auto"
          style={{
            left: x,
            top: lane === 0 ? 3 : 23,
            height: 18,
            zIndex: dragging ? 10 : 3,
          }}
        >
          {/* Diamond interactive handle */}
          <div
            data-milestone-diamond={m.id}
            data-milestone-implicit={m.isTargetImplicit ? 'true' : undefined}
            role="button"
            tabIndex={0}
            className={`absolute left-0 top-1/2 -translate-x-1/2 -translate-y-1/2 w-5 h-5 flex items-center justify-center outline-none focus-visible:ring-2 focus-visible:ring-accent rounded ${
              canDrag ? 'cursor-grab active:cursor-grabbing' : 'cursor-pointer'
            }`}
            onMouseDown={(e) => {
              handleMilestoneMouseDown(e, m, canDrag, isExternal);
            }}
            onKeyDown={(e) => {
              if (e.key === 'Enter' || e.key === ' ') {
                e.preventDefault();
                openMilestonePanel(m, issuesByMilestone.get(m.id) || [], { isExternal });
              } else if (canDrag && (e.key === 'ArrowLeft' || e.key === 'ArrowRight')) {
                e.preventDefault();
                e.stopPropagation();
                handleMilestoneKeyReschedule(m, e.key === 'ArrowRight' ? 1 : -1);
              }
            }}
            title={tooltip}
            aria-label={ariaLabel}
          >
            <span
              className={`w-2.5 h-2.5 rotate-45 rounded-[2px] transition-transform ${
                dragging
                  ? 'bg-accent border-2 border-accent scale-125 shadow-md'
                  : m.isTargetImplicit
                    ? 'bg-milestone/40 border border-dashed border-milestone opacity-80 hover:scale-125'
                    : 'bg-milestone border border-milestone-border shadow-sm hover:scale-125'
              }`}
            />
          </div>

          {/* Milestone name beside the diamond */}
          <span
            role="presentation"
            className={`absolute top-1/2 -translate-y-1/2 whitespace-nowrap text-[11px] max-w-[150px] truncate ${
              flipLeft ? 'right-[11px] text-right' : 'left-[11px] text-left'
            } ${canDrag ? 'cursor-grab active:cursor-grabbing' : 'cursor-pointer'} ${
              dragging
                ? 'font-bold text-accent dark:text-accent'
                : m.isTargetImplicit
                  ? 'font-normal italic text-text-secondary hover:text-accent transition-colors'
                  : 'font-medium text-text-primary hover:text-accent transition-colors'
            }`}
            onMouseDown={(e) => {
              handleMilestoneMouseDown(e, m, canDrag, isExternal);
            }}
            title={tooltip}
          >
            {labelText}
          </span>
        </div>
      );
    });

  const renderUnifiedRow = (row: GanttRowItem) => {
    const barKey = row.kind === 'issue' ? row.id : row.rowKey;
    const rowMilestoneDrag =
      milestoneDrag && row.milestones?.some((m) => m.id === milestoneDrag.id) ? milestoneDrag : null;
    const hasDeps = row.kind === 'issue' && row.blocks.length + row.blockedBy.length > 0;
    return (
      <GanttRow
        key={row.rowKey}
        row={row}
        getAllKnownTasks={getKnownTasksList}
        {...(row.kind === 'project' && row.projectId
          ? { projectTasks: primaryTasksByProject.get(row.projectId) ?? EMPTY_TASKS }
          : {})}
        {...(hasDeps ? { taskByIdMap } : {})}
        getTaskByIdMap={getTaskByIdMap}
        depth={row.depth}
        childCount={row.childCount}
        showTreeGutter={hasAnyExpandableRow}
        collapsed={!row.isExpanded}
        toggleLocked={ignoreCollapsed && (row.isAutoExpanded ?? row.kind === 'issue')}
        {...(onToggleExpand ? { onToggleCollapse: onToggleExpand } : {})}
        chartStart={chartStart}
        totalDays={totalDays}
        today={today}
        dayWidth={dayWidth}
        timeScale={timeScale}
        visibleColumns={visibleColumns}
        colWidths={colWidths}
        stickyOffsets={stickyColumnInfo.offsets}
        lastFrozenColumn={stickyColumnInfo.lastFrozenKey}
        {...(onReschedule ? { onReschedule } : {})}
        {...(onRescheduleStart ? { onRescheduleStart } : {})}
        {...(onRescheduleRange ? { onRescheduleRange } : {})}
        {...(onRescheduleRow ? { onRescheduleRow } : {})}
        {...(onRescheduleStartRow ? { onRescheduleStartRow } : {})}
        {...(onRescheduleRangeRow ? { onRescheduleRangeRow } : {})}
        {...(inlineEdit ? { inlineEdit } : {})}
        {...(rowInlineEdit ? { rowInlineEdit } : {})}
        {...(onOpenRowDetail ? { onOpenDetail: onOpenRowDetail } : {})}
        showInlineMilestones={!isProjectScope}
        onMilestoneMouseDown={handleMilestoneMouseDown}
        onMilestoneClick={handleMilestoneClick}
        {...(onUpdateMilestoneDate ? { onMilestoneKeyReschedule: handleMilestoneKeyReschedule } : {})}
        activeMilestoneDrag={rowMilestoneDrag}
        {...(onCreateRelation && row.kind === 'issue' ? { onConnectStart: handleConnectStart } : {})}
        {...(onCreateRelationsByIdentifiers ? { onCreateRelationsByIdentifiers } : {})}
        {...(onRemoveRelation ? { onRemoveRelation } : {})}
        isConnecting={isConnecting}
        {...(() => {
          const v = row.kind === 'issue' ? depViolations.get(row.id) : undefined;
          return v ? { depViolation: v } : {};
        })()}
        {...(onReorder ? { onReorder } : {})}
        isExternalReadOnly={Boolean(row.isExternal && !allowExternalEdits)}
        isHighlighted={Boolean(highlightedTaskIds?.has(barKey) || highlightedTaskIds?.has(row.rowKey))}
        {...(connectTarget?.id === barKey ? { connectHighlight: connectTarget.isCycle ? 'cycle' : 'valid' } : {})}
        {...(daysOff ? { daysOff } : {})}
        multiYear={isMultiYear}
        onBarDrag={handleBarDrag}
      />
    );
  };

  const thBase =
    'h-[52px] text-[11px] font-bold uppercase tracking-[0.07em] text-text-muted text-left border-b-2 border-border-primary bg-bg-header relative select-none border-r border-border-primary';

  return (
    <div
      ref={scrollContainerRef}
      role="presentation"
      onMouseDown={handleBackgroundPan}
      id="gantt-export-target"
      className="h-full w-full bg-bg-primary overflow-auto print:overflow-visible print:border-0"
    >
      {/* Unscheduled section sits above the table, outside innerRef, so chart geometry is unchanged */}
      {(totalUnscheduledTasks > 0 || totalUnscheduledMilestones > 0) && (
        <div
          data-testid="unscheduled-section"
          data-export-hide
          className="sticky left-0 border-b border-border-primary bg-bg-primary print:hidden"
        >
          <button
            type="button"
            aria-expanded={unscheduledVisible}
            aria-controls={unscheduledVisible ? unscheduledPanelId : undefined}
            className="w-full flex items-center justify-between px-4 py-3 text-sm text-text-secondary hover:bg-bg-hover transition-colors cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent"
            onClick={() => {
              setUnscheduledVisible((v) => !v);
            }}
          >
            <div className="flex items-center gap-2">
              <svg
                width="12"
                height="12"
                viewBox="0 0 24 24"
                fill="none"
                stroke="currentColor"
                strokeWidth="1.5"
                strokeLinecap="round"
                strokeLinejoin="round"
                className="text-text-muted shrink-0 transition-transform duration-200"
                style={{ transform: unscheduledVisible ? 'rotate(90deg)' : 'rotate(0deg)' }}
              >
                <polyline points="9 18 15 12 9 6" />
              </svg>
              <svg
                width="14"
                height="14"
                viewBox="0 0 24 24"
                fill="none"
                stroke="currentColor"
                strokeWidth="1.5"
                strokeLinecap="round"
                strokeLinejoin="round"
                className="text-high"
              >
                <circle cx="12" cy="12" r="10" />
                <line x1="12" y1="8" x2="12" y2="12" />
                <line x1="12" y1="16" x2="12.01" y2="16" />
              </svg>
              <span className="font-medium">Unscheduled</span>
              <span
                className="inline-flex items-center gap-1 text-xs text-text-muted bg-bg-hover rounded-[4px] px-1.5 py-0.5"
                title={`${String(totalUnscheduledTasks)} unscheduled ${isProjectScope ? (totalUnscheduledTasks === 1 ? 'issue' : 'issues') : totalUnscheduledTasks === 1 ? 'item' : 'items'}`}
              >
                <span data-testid="unscheduled-count" className="font-mono tabular-nums">
                  {totalUnscheduledTasks}
                </span>
                <span>
                  {isProjectScope
                    ? totalUnscheduledTasks === 1
                      ? 'issue'
                      : 'issues'
                    : totalUnscheduledTasks === 1
                      ? 'item'
                      : 'items'}
                </span>
              </span>
              <span
                className="inline-flex items-center gap-1 text-xs text-text-muted bg-bg-hover rounded-[4px] px-1.5 py-0.5"
                title={`${String(totalUnscheduledMilestones)} unscheduled ${totalUnscheduledMilestones === 1 ? 'milestone' : 'milestones'}`}
              >
                <span data-testid="unscheduled-milestones-count" className="font-mono tabular-nums">
                  {totalUnscheduledMilestones}
                </span>
                <span>{totalUnscheduledMilestones === 1 ? 'milestone' : 'milestones'}</span>
              </span>
            </div>
            <span className="text-xs text-text-muted">{unscheduledVisible ? 'Hide' : 'Show'}</span>
          </button>

          {unscheduledVisible && (
            <div
              id={unscheduledPanelId}
              data-testid="unscheduled-list-container"
              className="px-4 pb-4 max-h-[240px] overflow-y-auto space-y-3"
            >
              {isUnscheduledGrouped ? (
                unscheduledProjectGroups.map((group) => (
                  <div key={group.id} data-unscheduled-project-group={group.id} className="space-y-2">
                    <div className="text-xs font-semibold text-text-primary border-b border-border-primary/60 pb-1">
                      {group.name}
                    </div>
                    {group.unscheduledTasks.length > 0 && (
                      <div data-testid="unscheduled-issues-group">
                        <div className="text-[11px] font-semibold uppercase tracking-wider text-text-muted mb-1.5">
                          Issues
                        </div>
                        <UnscheduledList
                          tasks={group.unscheduledTasks}
                          {...(group.isPrimary || allowExternalEdits ? (onReschedule ? { onReschedule } : {}) : {})}
                          {...(onOpenRowDetail ? { onOpenRowDetail } : {})}
                        />
                      </div>
                    )}
                    {group.unscheduledMilestones.length > 0 && (
                      <div data-testid="unscheduled-milestones-group">
                        <div className="text-[11px] font-semibold uppercase tracking-wider text-text-muted mb-1.5">
                          Milestones
                        </div>
                        <UnscheduledMilestoneList
                          milestones={group.unscheduledMilestones}
                          {...(group.isPrimary || allowExternalEdits
                            ? onUpdateMilestoneDate
                              ? { onUpdateMilestoneDate }
                              : {}
                            : {})}
                          isExternal={!group.isPrimary}
                        />
                      </div>
                    )}
                  </div>
                ))
              ) : (
                <>
                  {totalUnscheduledTasks > 0 && (
                    <div data-testid="unscheduled-issues-group">
                      <div className="text-[11px] font-semibold uppercase tracking-wider text-text-muted mb-1.5">
                        {isProjectScope ? 'Issues' : 'Items'}
                      </div>
                      <UnscheduledList
                        tasks={extraExternalUnscheduledTasks}
                        rows={unifiedUnscheduledRows}
                        {...(ungroupedTaskRescheduleHandler ? { onReschedule: ungroupedTaskRescheduleHandler } : {})}
                        {...(onRescheduleRow ? { onRescheduleRow } : {})}
                        {...(onOpenRowDetail ? { onOpenRowDetail } : {})}
                        allowExternalEdits={allowExternalEdits}
                      />
                    </div>
                  )}
                  {ungroupedUnscheduledMilestones.length > 0 && (
                    <div data-testid="unscheduled-milestones-group">
                      <div className="text-[11px] font-semibold uppercase tracking-wider text-text-muted mb-1.5">
                        Milestones
                      </div>
                      <UnscheduledMilestoneList
                        milestones={ungroupedUnscheduledMilestones}
                        {...(ungroupedMilestoneDateHandler
                          ? { onUpdateMilestoneDate: ungroupedMilestoneDateHandler }
                          : {})}
                        isExternal={ungroupedIsExternalMilestone}
                      />
                    </div>
                  )}
                </>
              )}
            </div>
          )}
        </div>
      )}

      <div ref={innerRef} data-testid="gantt-chart-body" className="relative" style={{ minWidth: '100%' }}>
        <table className="border-separate border-spacing-0" style={{ width: fixedColsWidth + totalDays * dayWidth }}>
          <thead ref={theadRef}>
            <tr>
              {visibleColumns.map((key, i) => {
                const stickyLeft = stickyColumnInfo.offsets[key];
                const isSticky = stickyLeft !== undefined;
                const isLastFrozen = key === stickyColumnInfo.lastFrozenKey;
                const isFilterable =
                  (key === 'assignee' || key === 'status' || key === 'start' || key === 'due') &&
                  Boolean(filters && onFiltersChange);
                const isFilterActive = isFilterable
                  ? key === 'assignee'
                    ? Boolean(filters?.assignee)
                    : key === 'status'
                      ? Boolean(filters?.status || !filters?.showCompleted)
                      : Boolean(filters?.dateFrom || filters?.dateTo)
                  : false;
                const isFilterOpen = openFilterKey === key;

                const headerTooltip =
                  key === 'duration'
                    ? "Counts workdays (excluding weekends and the assignee's Days Off). Editing duration shifts the due date."
                    : key === 'blockedBy' || key === 'blocks'
                      ? "Linear dependency links. Click any cell or drag from a bar's edge dot to add or remove dependencies."
                      : key === 'start' || key === 'due'
                        ? 'Click a date cell to edit, or filter by date range. Dashed ~ dates fall back to the parent project or child dates.'
                        : null;

                return (
                  <th
                    key={key}
                    data-column-key={key}
                    data-frozen={isSticky ? 'true' : undefined}
                    data-filter-active={isFilterActive ? 'true' : undefined}
                    className={`${thBase} group/th overflow-hidden ${key === 'task' ? 'px-[18px]' : 'px-3'} ${
                      isSticky ? 'sticky top-0 z-[10]' : 'sticky top-0 z-[9]'
                    } ${isLastFrozen ? 'border-r-border-secondary shadow-[2px_0_4px_-1px_rgba(0,0,0,0.2)]' : ''}`}
                    style={{
                      width: colWidths[key],
                      minWidth: Math.min(getColumnDef(key).minWidth, colWidths[key]),
                      maxWidth: colWidths[key],
                      left: isSticky ? stickyLeft : undefined,
                    }}
                    onContextMenu={togglePickerFromContextMenu}
                  >
                    <div className="flex items-center gap-1.5 min-w-0 w-full">
                      {headerTooltip ? (
                        <InfoTooltip content={headerTooltip} align="start">
                          {(tipProps) => (
                            <span {...tipProps} className={`${key === 'task' ? 'shrink-0' : 'truncate'} cursor-help`}>
                              {key === 'task' && !isProjectScope ? 'Item' : getColumnDef(key).label}
                            </span>
                          )}
                        </InfoTooltip>
                      ) : (
                        <span className={key === 'task' ? 'shrink-0' : 'truncate'}>
                          {key === 'task' && !isProjectScope ? 'Item' : getColumnDef(key).label}
                        </span>
                      )}
                      {/* Keyboard-reachable way to the same picker */}
                      {i === 0 && (
                        <ColumnPicker
                          open={pickerOpen}
                          onOpenChange={setPickerOpen}
                          visible={selectedColumns}
                          onChange={changeVisibleColumns}
                        />
                      )}
                      {key === 'task' && filters && onFiltersChange && (
                        <div
                          data-export-hide
                          title=""
                          className="relative flex items-center flex-1 min-w-0 max-w-[200px] ml-auto print:hidden normal-case tracking-normal font-normal select-text"
                        >
                          <svg
                            className="absolute left-2 text-text-muted pointer-events-none shrink-0"
                            width="12"
                            height="12"
                            viewBox="0 0 24 24"
                            fill="none"
                            stroke="currentColor"
                            strokeWidth="2"
                            strokeLinecap="round"
                            strokeLinejoin="round"
                            aria-hidden="true"
                          >
                            <circle cx="11" cy="11" r="8" />
                            <line x1="21" y1="21" x2="16.65" y2="16.65" />
                          </svg>
                          <input
                            ref={searchInputRef}
                            type="search"
                            data-search-input="true"
                            aria-label={searchPlaceholder}
                            placeholder={searchPlaceholder}
                            value={filters.search}
                            onChange={(e) => {
                              onFiltersChange({ ...filters, search: e.target.value });
                            }}
                            className={`h-7 w-full min-w-0 pl-6 ${
                              filters.search ? 'pr-6' : 'pr-2'
                            } bg-bg-card border border-border-primary rounded-md text-text-primary text-xs font-normal normal-case tracking-normal outline-none transition-colors hover:border-border-secondary focus:border-accent placeholder:text-text-muted [&::-webkit-search-cancel-button]:hidden [&::-webkit-search-decoration]:hidden`}
                          />
                          {filters.search && (
                            <button
                              type="button"
                              aria-label="Clear search"
                              title="Clear search"
                              onClick={(e) => {
                                e.stopPropagation();
                                onFiltersChange({ ...filters, search: '' });
                                searchInputRef.current?.focus();
                              }}
                              className="absolute right-1 top-1/2 -translate-y-1/2 w-4 h-4 flex items-center justify-center rounded text-text-muted hover:text-text-primary hover:bg-bg-hover cursor-pointer"
                            >
                              <svg
                                width="10"
                                height="10"
                                viewBox="0 0 24 24"
                                fill="none"
                                stroke="currentColor"
                                strokeWidth="2"
                                strokeLinecap="round"
                                aria-hidden="true"
                              >
                                <line x1="18" y1="6" x2="6" y2="18" />
                                <line x1="6" y1="6" x2="18" y2="18" />
                              </svg>
                            </button>
                          )}
                        </div>
                      )}
                      {isFilterable && (
                        <button
                          ref={(el) => {
                            filterTriggerRefs.current[key] = el;
                          }}
                          type="button"
                          data-testid={`column-filter-${key}`}
                          data-export-hide
                          aria-label={`Filter by ${key === 'start' || key === 'due' ? 'date range' : getColumnDef(key).label.toLowerCase()}`}
                          aria-expanded={isFilterOpen}
                          aria-haspopup="dialog"
                          title={
                            isFilterActive
                              ? `${getColumnDef(key).label} filter active — click to edit`
                              : `Filter by ${getColumnDef(key).label.toLowerCase()}`
                          }
                          onClick={(e) => {
                            e.stopPropagation();
                            setOpenFilterKey((prev) => (prev === key ? null : key));
                          }}
                          className={`inline-flex items-center justify-center w-4 h-4 rounded transition-all cursor-pointer shrink-0 print:hidden focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-accent ${
                            isFilterActive
                              ? 'text-accent bg-accent/15 hover:bg-accent/25 opacity-100'
                              : isFilterOpen
                                ? 'text-accent bg-bg-hover opacity-100'
                                : 'text-text-muted/70 hover:text-text-primary hover:bg-bg-hover opacity-40 group-hover/th:opacity-100 hover:opacity-100 focus-visible:opacity-100'
                          }`}
                        >
                          <svg
                            width="10"
                            height="10"
                            viewBox="0 0 24 24"
                            fill="none"
                            stroke="currentColor"
                            strokeWidth="1.5"
                            strokeLinecap="round"
                            strokeLinejoin="round"
                            className="shrink-0"
                          >
                            <polygon points="22 3 2 3 10 12.46 10 19 14 21 14 12.46 22 3" />
                          </svg>
                        </button>
                      )}
                    </div>
                    <ResizeHandle
                      col={key}
                      columnLabel={key === 'task' && !isProjectScope ? 'Item' : getColumnDef(key).label}
                      width={colWidths[key]}
                      minWidth={getColumnDef(key).minWidth}
                      maxWidth={MAX_COLUMN_WIDTH}
                      onResizeStart={handleResizeStart}
                      onResize={handleResizeColumn}
                      onResizeEnd={handleResizeEnd}
                      onResizeCancel={handleResizeCancel}
                      onStepResize={makeKeyboardResizeHandler(key)}
                    />
                  </th>
                );
              })}
              <th
                className="p-0 border-b-2 border-border-primary bg-bg-header sticky top-0 z-[9]"
                onContextMenu={togglePickerFromContextMenu}
              >
                <div data-timeline-background className="flex border-b border-border-primary cursor-grab">
                  {topCells.map((m, i) => (
                    <div
                      key={i}
                      className="text-[11px] font-semibold uppercase tracking-wider text-text-secondary py-2.5 text-center border-r border-border-primary overflow-hidden whitespace-nowrap"
                      style={{ width: m.days * dayWidth }}
                    >
                      {m.label}
                    </div>
                  ))}
                </div>
                {/* The date ruler doubles as a drag surface for panning */}
                <InfoTooltip
                  content="Scroll with Ctrl/⌘ or press + / - to zoom, and drag the timeline header to pan."
                  align="start"
                >
                  {(tipProps) => (
                    <div data-timeline-background {...tipProps} className="flex relative cursor-grab">
                      {bottomCells.map((d, i) => (
                        <div
                          key={i}
                          data-header-current={d.isCurrent ? 'true' : undefined}
                          className={`text-[10px] text-center py-1.5 shrink-0 border-r border-border-primary/60 overflow-hidden whitespace-nowrap ${
                            d.isCurrent
                              ? 'text-accent font-bold bg-accent/[0.08]'
                              : d.isWeekend
                                ? 'bg-bg-hover/40 text-text-muted'
                                : 'text-text-muted'
                          } ${d.dayOff ? 'nonwork-company' : ''}`}
                          data-header-day-off={d.dayOff}
                          title={d.dayOff}
                          style={{
                            width: d.days * dayWidth,
                          }}
                        >
                          <div className="leading-none">{d.label}</div>
                          {d.sub !== undefined && (
                            <div
                              className={`text-[8px] leading-none mt-0.5 ${d.isCurrent ? 'text-accent' : 'text-text-muted/70'}`}
                            >
                              {d.sub}
                            </div>
                          )}
                        </div>
                      ))}
                    </div>
                  )}
                </InfoTooltip>
              </th>
            </tr>
          </thead>
          <tbody>
            {!isProjectScope ? (
              <>
                {unifiedRows.map(renderUnifiedRow)}
                {projectGroups
                  .filter((g) => !g.isPrimary && g.tasks.some((t) => t.isExternal))
                  .map((group) => {
                    const isGroupCollapsed = collapsedProjects.has(group.id);
                    const groupMilestonesInRange = group.scheduledMilestones
                      .map((m) => {
                        const mDate = new Date(m.effectiveTargetDate + 'T00:00:00');
                        const dayOffset = daysBetween(chartStart, mDate);
                        return { ...m, dayOffset };
                      })
                      .filter((m) => m.dayOffset >= 0 && m.dayOffset < totalDays);
                    const groupLanes = assignMilestoneLanes(groupMilestonesInRange, dayWidth, totalDays * dayWidth);
                    const groupVisibleRows = isGroupCollapsed
                      ? []
                      : group.tasks.filter((t) => t.isExternal).map((t) => taskToRow(t, t.id, 0, 0, false, false));
                    const summaryStart = group.summaryStart;
                    const summaryEnd = group.summaryEnd;
                    const summaryStartOffset =
                      summaryStart && summaryEnd ? daysBetween(chartStart, new Date(summaryStart + 'T00:00:00')) : 0;
                    const summaryEndOffset =
                      summaryStart && summaryEnd ? daysBetween(chartStart, new Date(summaryEnd + 'T00:00:00')) : 0;
                    const summaryLeft = summaryStartOffset * dayWidth;
                    const summaryWidth = Math.max((summaryEndOffset - summaryStartOffset + 1) * dayWidth, dayWidth);

                    return (
                      <Fragment key={group.id}>
                        <tr
                          data-project-group={group.id}
                          data-project-collapsed={isGroupCollapsed ? 'true' : undefined}
                          role="row"
                          tabIndex={0}
                          aria-label={`${group.name}, ${String(group.tasks.length)} ${group.tasks.length === 1 ? 'issue' : 'issues'}`}
                          onKeyDown={(e) => {
                            if (e.key === 'ArrowDown') {
                              e.preventDefault();
                              (e.currentTarget.nextElementSibling as HTMLElement | null)?.focus();
                            } else if (e.key === 'ArrowUp') {
                              e.preventDefault();
                              (e.currentTarget.previousElementSibling as HTMLElement | null)?.focus();
                            } else if (e.key === 'Enter' || e.key === ' ') {
                              if ((e.target as HTMLElement).closest('button')) return;
                              e.preventDefault();
                              toggleProjectCollapsed(group.id);
                            }
                          }}
                          className="bg-bg-header/70 hover:bg-bg-hover/40 transition-colors"
                        >
                          {visibleColumns.map((key, i) => {
                            const stickyLeft = stickyColumnInfo.offsets[key];
                            const isSticky = stickyLeft !== undefined;
                            const isLastFrozen = key === stickyColumnInfo.lastFrozenKey;
                            const isFirstCol = i === 0;
                            return (
                              <td
                                key={key}
                                data-column-key={key}
                                data-frozen={isSticky ? 'true' : undefined}
                                className={`border-b border-r border-border-primary align-middle overflow-hidden bg-bg-header gantt-sticky-cell ${
                                  key === 'task' ? 'px-[18px]' : 'px-3'
                                } ${isSticky ? 'sticky z-[5]' : 'relative z-[4]'} ${
                                  isFirstCol ? 'border-l-2 border-l-transparent' : ''
                                } ${
                                  isLastFrozen
                                    ? 'border-r-border-secondary shadow-[2px_0_4px_-1px_rgba(0,0,0,0.2)]'
                                    : ''
                                }`}
                                style={{
                                  width: colWidths[key],
                                  minWidth: Math.min(getColumnDef(key).minWidth, colWidths[key]),
                                  maxWidth: colWidths[key],
                                  left: isSticky ? stickyLeft : undefined,
                                  height: MILESTONE_ROW_HEIGHT,
                                }}
                              >
                                {key === 'task' && (
                                  <div className="flex items-center gap-2 min-w-0">
                                    <button
                                      type="button"
                                      data-project-group-toggle={group.id}
                                      aria-expanded={!isGroupCollapsed}
                                      aria-label={`${isGroupCollapsed ? 'Expand' : 'Collapse'} ${group.name} (${String(group.tasks.length)} ${group.tasks.length === 1 ? 'issue' : 'issues'})`}
                                      onClick={(e) => {
                                        e.stopPropagation();
                                        toggleProjectCollapsed(group.id);
                                      }}
                                      onMouseDown={(e) => {
                                        e.stopPropagation();
                                      }}
                                      className="inline-flex items-center justify-center w-5 h-5 -ml-1 rounded text-text-muted hover:text-text-primary hover:bg-bg-hover cursor-pointer shrink-0 transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent"
                                    >
                                      <svg
                                        width="12"
                                        height="12"
                                        viewBox="0 0 24 24"
                                        fill="none"
                                        stroke="currentColor"
                                        strokeWidth="1.5"
                                        strokeLinecap="round"
                                        strokeLinejoin="round"
                                        className="transition-transform duration-150"
                                        style={{ transform: isGroupCollapsed ? 'rotate(0deg)' : 'rotate(90deg)' }}
                                      >
                                        <polyline points="9 18 15 12 9 6" />
                                      </svg>
                                    </button>
                                    <span className="text-[12px] font-semibold text-text-primary truncate">
                                      {group.name}
                                    </span>
                                    <span
                                      data-project-group-count={group.id}
                                      className="text-[10.5px] font-mono tabular-nums text-text-muted bg-bg-hover rounded-[4px] px-1.5 py-0.5 shrink-0"
                                    >
                                      {group.tasks.length}
                                    </span>
                                  </div>
                                )}
                              </td>
                            );
                          })}
                          <td
                            className="p-0 relative border-b border-border-primary align-middle bg-bg-header/40"
                            style={{ height: MILESTONE_ROW_HEIGHT }}
                          >
                            <div className="relative h-full" style={{ width: totalDays * dayWidth }}>
                              <div
                                data-timeline-background
                                className="absolute inset-0 cursor-grab"
                                style={timelineGridBackgroundStyle(chartStart, dayWidth, timeScale)}
                              />
                              {companyNonWorkSpans.map((span) => {
                                const entry = daysOff?.find((e) => e.id === span.id);
                                return (
                                  <div
                                    key={span.id}
                                    data-day-off={span.label}
                                    data-day-off-scope={span.scope}
                                    className={`absolute top-0 bottom-0 pointer-events-none ${span.scope === 'person' ? 'nonwork-person' : 'nonwork-company'}`}
                                    style={{ left: span.offset * dayWidth, width: span.days * dayWidth }}
                                    title={entry ? `${span.label} · ${formatDayOffRange(entry)}` : span.label}
                                  />
                                );
                              })}
                              {timeScale === 'day' && todayOffset >= 0 && todayOffset < totalDays && (
                                <div
                                  data-today-cell="true"
                                  className="absolute top-0 bottom-0 bg-accent/[0.08] pointer-events-none"
                                  style={{ left: todayOffset * dayWidth, width: dayWidth }}
                                />
                              )}
                              {showTodayLine && (
                                <div
                                  data-today-line
                                  className="absolute top-0 bottom-0 w-px bg-accent/50 pointer-events-none z-[1]"
                                  style={{ left: todayOffset * dayWidth + dayWidth / 2 }}
                                />
                              )}
                              {summaryStart && summaryEnd && (
                                <div
                                  role="presentation"
                                  data-task-bar={projectBarId(group.id)}
                                  data-project-summary-bar={group.id}
                                  onClick={(e) => {
                                    e.stopPropagation();
                                    toggleProjectCollapsed(group.id);
                                  }}
                                  onMouseDown={(e) => {
                                    e.stopPropagation();
                                  }}
                                  title={`${group.name}: ${summaryStart} → ${summaryEnd}`}
                                  className="absolute top-1/2 -translate-y-1/2 h-[22px] rounded-[4px] bg-bg-hover/90 border border-border-secondary/80 z-[2] cursor-pointer hover:border-accent/60 transition-colors"
                                  style={{ left: summaryLeft, width: summaryWidth }}
                                />
                              )}
                              {renderMilestoneDiamonds(
                                groupMilestonesInRange,
                                groupLanes,
                                Boolean(onUpdateMilestoneDate) && allowExternalEdits,
                                true,
                              )}
                            </div>
                          </td>
                        </tr>
                        {groupVisibleRows.map(renderUnifiedRow)}
                      </Fragment>
                    );
                  })}
              </>
            ) : !isGroupedByProject ? (
              <>
                <tr data-milestone-row role="row">
                  {visibleColumns.map((key, i) => {
                    const stickyLeft = stickyColumnInfo.offsets[key];
                    const isSticky = stickyLeft !== undefined;
                    const isLastFrozen = key === stickyColumnInfo.lastFrozenKey;
                    const isFirstCol = i === 0;

                    return (
                      <td
                        key={key}
                        data-column-key={key}
                        data-frozen={isSticky ? 'true' : undefined}
                        className={`border-b-2 border-r border-border-primary align-middle overflow-hidden bg-bg-primary gantt-sticky-cell sticky ${
                          key === 'task' ? 'px-[18px]' : 'px-3'
                        } ${isSticky ? 'z-[8]' : 'z-[7]'} ${isFirstCol ? 'border-l-2 border-l-transparent' : ''} ${
                          isLastFrozen ? 'border-r-border-secondary shadow-[2px_0_4px_-1px_rgba(0,0,0,0.2)]' : ''
                        }`}
                        style={{
                          width: colWidths[key],
                          minWidth: Math.min(getColumnDef(key).minWidth, colWidths[key]),
                          maxWidth: colWidths[key],
                          left: isSticky ? stickyLeft : undefined,
                          top: headerHeight,
                          height: MILESTONE_ROW_HEIGHT,
                        }}
                      >
                        {key === 'task' && (
                          <div className="flex items-center min-w-0">
                            <span className="text-[12px] font-semibold text-text-secondary uppercase tracking-wider truncate">
                              Milestones
                            </span>
                          </div>
                        )}
                      </td>
                    );
                  })}
                  <td
                    className="p-0 border-b-2 border-border-primary align-middle bg-bg-primary sticky z-[7]"
                    style={{
                      top: headerHeight,
                      height: MILESTONE_ROW_HEIGHT,
                    }}
                  >
                    <div className="relative h-full" style={{ width: totalDays * dayWidth }}>
                      {/* Background grid for panning and visual continuity */}
                      <div
                        data-timeline-background
                        className="absolute inset-0 cursor-grab"
                        style={timelineGridBackgroundStyle(chartStart, dayWidth, timeScale)}
                      />
                      {companyNonWorkSpans.map((span) => {
                        const entry = daysOff?.find((e) => e.id === span.id);
                        return (
                          <div
                            key={span.id}
                            data-day-off={span.label}
                            data-day-off-scope={span.scope}
                            className={`absolute top-0 bottom-0 pointer-events-none ${span.scope === 'person' ? 'nonwork-person' : 'nonwork-company'}`}
                            style={{ left: span.offset * dayWidth, width: span.days * dayWidth }}
                            title={entry ? `${span.label} · ${formatDayOffRange(entry)}` : span.label}
                          />
                        );
                      })}
                      {timeScale === 'day' && todayOffset >= 0 && todayOffset < totalDays && (
                        <div
                          data-today-cell="true"
                          className="absolute top-0 bottom-0 bg-accent/[0.08] pointer-events-none"
                          style={{ left: todayOffset * dayWidth, width: dayWidth }}
                        />
                      )}

                      {/* Today line marker */}
                      {showTodayLine && (
                        <div
                          className="absolute top-0 bottom-0 w-px bg-accent/50 pointer-events-none z-[1]"
                          style={{ left: todayOffset * dayWidth + dayWidth / 2 }}
                        />
                      )}

                      {/* Staggered milestone diamonds and labels */}
                      {renderMilestoneDiamonds(milestonesInRange, milestoneLanes, Boolean(onUpdateMilestoneDate))}
                    </div>
                  </td>
                </tr>
                {unifiedRows.map(renderUnifiedRow)}
              </>
            ) : (
              projectGroups.map((group) => {
                const isGroupCollapsed = collapsedProjects.has(group.id);
                const groupMilestonesInRange = group.scheduledMilestones
                  .map((m) => {
                    const mDate = new Date(m.effectiveTargetDate + 'T00:00:00');
                    const dayOffset = daysBetween(chartStart, mDate);
                    return { ...m, dayOffset };
                  })
                  .filter((m) => m.dayOffset >= 0 && m.dayOffset < totalDays);
                const groupLanes = assignMilestoneLanes(groupMilestonesInRange, dayWidth, totalDays * dayWidth);
                const groupTaskUuids = new Set(group.tasks.map((t) => t.uuid));
                const groupVisibleRows = isGroupCollapsed ? [] : unifiedRows.filter((r) => groupTaskUuids.has(r.uuid));

                const summaryStart = group.summaryStart;
                const summaryEnd = group.summaryEnd;
                const summaryStartOffset =
                  summaryStart && summaryEnd ? daysBetween(chartStart, new Date(summaryStart + 'T00:00:00')) : 0;
                const summaryEndOffset =
                  summaryStart && summaryEnd ? daysBetween(chartStart, new Date(summaryEnd + 'T00:00:00')) : 0;
                const summaryLeft = summaryStartOffset * dayWidth;
                const summaryWidth = Math.max((summaryEndOffset - summaryStartOffset + 1) * dayWidth, dayWidth);

                return (
                  <Fragment key={group.id}>
                    <tr
                      data-project-group={group.id}
                      data-project-collapsed={isGroupCollapsed ? 'true' : undefined}
                      role="row"
                      tabIndex={0}
                      aria-label={`${group.name}, ${String(group.tasks.length)} ${group.tasks.length === 1 ? 'issue' : 'issues'}`}
                      onKeyDown={(e) => {
                        if (e.key === 'ArrowDown') {
                          e.preventDefault();
                          (e.currentTarget.nextElementSibling as HTMLElement | null)?.focus();
                        } else if (e.key === 'ArrowUp') {
                          e.preventDefault();
                          (e.currentTarget.previousElementSibling as HTMLElement | null)?.focus();
                        } else if (e.key === 'Enter' || e.key === ' ') {
                          if ((e.target as HTMLElement).closest('button')) return;
                          e.preventDefault();
                          toggleProjectCollapsed(group.id);
                        }
                      }}
                      className="bg-bg-header/70 hover:bg-bg-hover/40 transition-colors"
                    >
                      {visibleColumns.map((key, i) => {
                        const stickyLeft = stickyColumnInfo.offsets[key];
                        const isSticky = stickyLeft !== undefined;
                        const isLastFrozen = key === stickyColumnInfo.lastFrozenKey;
                        const isFirstCol = i === 0;

                        return (
                          <td
                            key={key}
                            data-column-key={key}
                            data-frozen={isSticky ? 'true' : undefined}
                            className={`border-b border-r border-border-primary align-middle overflow-hidden bg-bg-header gantt-sticky-cell ${
                              key === 'task' ? 'px-[18px]' : 'px-3'
                            } ${isSticky ? 'sticky z-[5]' : 'relative z-[4]'} ${
                              isFirstCol ? 'border-l-2 border-l-transparent' : ''
                            } ${
                              isLastFrozen ? 'border-r-border-secondary shadow-[2px_0_4px_-1px_rgba(0,0,0,0.2)]' : ''
                            }`}
                            style={{
                              width: colWidths[key],
                              minWidth: Math.min(getColumnDef(key).minWidth, colWidths[key]),
                              maxWidth: colWidths[key],
                              left: isSticky ? stickyLeft : undefined,
                              height: MILESTONE_ROW_HEIGHT,
                            }}
                          >
                            {key === 'task' && (
                              <div className="flex items-center gap-2 min-w-0">
                                <button
                                  type="button"
                                  data-project-group-toggle={group.id}
                                  aria-expanded={!isGroupCollapsed}
                                  aria-label={`${isGroupCollapsed ? 'Expand' : 'Collapse'} ${group.name} (${String(group.tasks.length)} ${group.tasks.length === 1 ? 'issue' : 'issues'})`}
                                  onClick={(e) => {
                                    e.stopPropagation();
                                    toggleProjectCollapsed(group.id);
                                  }}
                                  onMouseDown={(e) => {
                                    e.stopPropagation();
                                  }}
                                  className="inline-flex items-center justify-center w-5 h-5 -ml-1 rounded text-text-muted hover:text-text-primary hover:bg-bg-hover cursor-pointer shrink-0 transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent"
                                >
                                  <svg
                                    width="12"
                                    height="12"
                                    viewBox="0 0 24 24"
                                    fill="none"
                                    stroke="currentColor"
                                    strokeWidth="1.5"
                                    strokeLinecap="round"
                                    strokeLinejoin="round"
                                    className="transition-transform duration-150"
                                    style={{ transform: isGroupCollapsed ? 'rotate(0deg)' : 'rotate(90deg)' }}
                                  >
                                    <polyline points="9 18 15 12 9 6" />
                                  </svg>
                                </button>
                                <span className="text-[12px] font-semibold text-text-primary truncate">
                                  {group.name}
                                </span>
                                <span
                                  data-project-group-count={group.id}
                                  className="text-[10.5px] font-mono tabular-nums text-text-muted bg-bg-hover rounded-[4px] px-1.5 py-0.5 shrink-0"
                                >
                                  {group.tasks.length}
                                </span>
                              </div>
                            )}
                          </td>
                        );
                      })}
                      <td
                        className="p-0 relative border-b border-border-primary align-middle bg-bg-header/40"
                        style={{ height: MILESTONE_ROW_HEIGHT }}
                      >
                        <div className="relative h-full" style={{ width: totalDays * dayWidth }}>
                          {/* Background grid shared across rows */}
                          <div
                            data-timeline-background
                            className="absolute inset-0 cursor-grab"
                            style={timelineGridBackgroundStyle(chartStart, dayWidth, timeScale)}
                          />
                          {companyNonWorkSpans.map((span) => {
                            const entry = daysOff?.find((e) => e.id === span.id);
                            return (
                              <div
                                key={span.id}
                                data-day-off={span.label}
                                data-day-off-scope={span.scope}
                                className={`absolute top-0 bottom-0 pointer-events-none ${span.scope === 'person' ? 'nonwork-person' : 'nonwork-company'}`}
                                style={{ left: span.offset * dayWidth, width: span.days * dayWidth }}
                                title={entry ? `${span.label} · ${formatDayOffRange(entry)}` : span.label}
                              />
                            );
                          })}
                          {timeScale === 'day' && todayOffset >= 0 && todayOffset < totalDays && (
                            <div
                              data-today-cell="true"
                              className="absolute top-0 bottom-0 bg-accent/[0.08] pointer-events-none"
                              style={{ left: todayOffset * dayWidth, width: dayWidth }}
                            />
                          )}

                          {/* Today line marker */}
                          {showTodayLine && (
                            <div
                              data-today-line
                              className="absolute top-0 bottom-0 w-px bg-accent/50 pointer-events-none z-[1]"
                              style={{ left: todayOffset * dayWidth + dayWidth / 2 }}
                            />
                          )}

                          {/* Project summary span bar (also serves as collapsed arrow anchor) */}
                          {summaryStart && summaryEnd && (
                            <div
                              role="presentation"
                              data-task-bar={projectBarId(group.id)}
                              data-project-summary-bar={group.id}
                              onClick={(e) => {
                                e.stopPropagation();
                                toggleProjectCollapsed(group.id);
                              }}
                              onMouseDown={(e) => {
                                e.stopPropagation();
                              }}
                              title={`${group.name}: ${summaryStart} → ${summaryEnd}`}
                              className="absolute top-1/2 -translate-y-1/2 h-[22px] rounded-[4px] bg-bg-hover/90 border border-border-secondary/80 z-[2] cursor-pointer hover:border-accent/60 transition-colors"
                              style={{ left: summaryLeft, width: summaryWidth }}
                            />
                          )}

                          {/* Project milestone diamonds */}
                          {renderMilestoneDiamonds(
                            groupMilestonesInRange,
                            groupLanes,
                            Boolean(onUpdateMilestoneDate) && (group.isPrimary || allowExternalEdits),
                            !group.isPrimary,
                          )}
                        </div>
                      </td>
                    </tr>
                    {groupVisibleRows.map(renderUnifiedRow)}
                  </Fragment>
                );
              })
            )}
          </tbody>
        </table>

        {/* Single shared variable-width gridline backdrop at month & quarter scales */}
        {(timeScale === 'month' || timeScale === 'quarter') && (
          <div
            aria-hidden="true"
            data-shared-grid-backdrop
            className="pointer-events-none absolute bottom-0 flex z-[1]"
            style={{ left: fixedColsWidth, top: headerHeight, width: totalDays * dayWidth }}
          >
            {bottomCells.map((d, i) => (
              <div
                key={i}
                className="shrink-0 h-full border-r border-border-primary/30"
                style={{ width: d.days * dayWidth }}
              />
            ))}
          </div>
        )}

        <DependencyArrows
          edges={dependencyEdges}
          containerRef={innerRef}
          depViolations={depViolations}
          bars={arrowLayout.bars}
          obstacles={arrowLayout.obstacles}
          timelineLeft={fixedColsWidth}
          contentWidth={fixedColsWidth + totalDays * dayWidth}
          contentHeight={arrowLayout.contentHeight}
          dayWidth={dayWidth}
          fixedColsWidth={fixedColsWidth}
          activeBarDrag={activeBarDrag}
          selectedArrow={activeSelectedArrow}
          onSelectArrow={handleSelectArrow}
          {...(onRemoveRelation ? { onRemoveArrow: handleRemoveArrow } : {})}
          isConnecting={isConnecting}
        />

        {/* Connection line overlay — updated imperatively during drag for performance.
            Unlike committed arrows this stays above the bars (z-[4]): it follows the
            cursor across them and has to stay visible while you aim. */}
        <svg
          ref={connectionSvgRef}
          className="absolute top-0 left-0 pointer-events-none z-[4]"
          style={{ display: 'none', overflow: 'visible' }}
        >
          <path
            ref={connectionPathRef}
            fill="none"
            style={{ stroke: 'var(--color-accent)' }}
            strokeWidth="2"
            strokeDasharray="8 4"
            opacity="0.85"
          />
          <path ref={connectionHeadRef} style={{ fill: 'var(--color-accent)' }} opacity="0.9" />
        </svg>
      </div>

      {openFilterKey && filters && onFiltersChange && (
        <ColumnFilterPopover
          key={openFilterKey}
          columnKey={openFilterKey}
          anchorRef={activeFilterAnchorRef}
          anchorKey={openFilterKey}
          returnFocusRef={activeFilterAnchorRef}
          onClose={handleCloseFilterPopover}
          filters={filters}
          onFiltersChange={onFiltersChange}
          assignees={assignees ?? []}
          statuses={statuses ?? []}
          statusTypeByStatus={statusTypeByStatus}
        />
      )}
    </div>
  );
}

/* Inline list component for unscheduled tasks, projects, and initiatives. */
function UnscheduledList({
  tasks,
  rows,
  onReschedule,
  onRescheduleRow,
  onOpenRowDetail,
  allowExternalEdits = false,
  expanded,
}: {
  tasks: Task[];
  rows?: GanttRowItem[];
  onReschedule?: (taskUuid: string, newDueDate: string) => Promise<void>;
  onRescheduleRow?: (row: GanttRowItem, newDueDate: string) => Promise<void>;
  onOpenRowDetail?: (row: GanttRowItem) => void;
  allowExternalEdits?: boolean;
  expanded?: boolean;
}) {
  const todayStr = (() => {
    const d = new Date();
    return `${String(d.getFullYear())}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
  })();

  const items: Array<{
    key: string;
    id: string;
    uuid: string;
    title: string;
    assignee: string;
    status: string;
    priority: string;
    priorityVal: number;
    kindLabel?: string;
    isExternal?: boolean;
    row?: GanttRowItem;
    task?: Task;
  }> = [
    ...(rows ?? []).map((r) => ({
      key: r.rowKey,
      id: r.id,
      uuid: r.uuid,
      title: r.title,
      assignee: r.assignee,
      status: r.status,
      priority: r.priority,
      priorityVal: r.priorityVal,
      ...(r.kind === 'initiative' ? { kindLabel: 'Initiative' } : r.kind === 'project' ? { kindLabel: 'Project' } : {}),
      ...(r.isExternal !== undefined ? { isExternal: r.isExternal } : {}),
      row: r,
    })),
    ...tasks.map((t) => ({
      key: t.uuid,
      id: t.id,
      uuid: t.uuid,
      title: t.title,
      assignee: t.assignee,
      status: t.status,
      priority: t.priority,
      priorityVal: t.priorityVal,
      ...(t.isExternal !== undefined ? { isExternal: t.isExternal } : {}),
      task: t,
    })),
  ];

  return (
    <div className={`grid gap-2 ${expanded ? 'grid-cols-1' : 'grid-cols-1 md:grid-cols-2 lg:grid-cols-3'}`}>
      {items.map((item) => {
        const isLockedExternal = Boolean(item.isExternal && !allowExternalEdits);
        const itemRow = item.row;
        const itemTask = item.task;
        const onOpenDetail =
          itemRow && onOpenRowDetail
            ? () => {
                onOpenRowDetail(itemRow);
              }
            : itemRow && itemRow.kind === 'issue'
              ? () => {
                  openDetailPanel({ ...itemRow });
                }
              : itemTask
                ? () => {
                    openDetailPanel(itemTask);
                  }
                : undefined;
        const onSchedule = isLockedExternal
          ? undefined
          : itemRow && onRescheduleRow
            ? (date: string) => onRescheduleRow(itemRow, date)
            : onReschedule
              ? (date: string) => onReschedule(item.uuid, date)
              : undefined;
        return (
          <UnscheduledRow
            key={item.key}
            item={item}
            todayStr={todayStr}
            {...(onOpenDetail ? { onOpenDetail } : {})}
            {...(onSchedule ? { onSchedule } : {})}
          />
        );
      })}
    </div>
  );
}

function UnscheduledRow({
  item,
  todayStr,
  onOpenDetail,
  onSchedule,
}: {
  item: {
    id: string;
    uuid: string;
    title: string;
    assignee: string;
    status: string;
    priority: string;
    priorityVal: number;
    kindLabel?: string;
  };
  todayStr: string;
  onOpenDetail?: () => void;
  onSchedule?: (newDueDate: string) => Promise<void>;
}) {
  const [date, setDate] = useState(todayStr);
  const [busy, setBusy] = useState(false);

  const idColor = priorityColors[priorityClass(item.priorityVal)];

  const schedule = useCallback(
    async (newDate: string) => {
      if (!onSchedule || busy) return;
      setBusy(true);
      try {
        await onSchedule(newDate);
      } finally {
        setBusy(false);
      }
    },
    [busy, onSchedule],
  );

  return (
    // Card container handles row-level Enter/i shortcuts for keyboard parity with GanttRow while keeping nested buttons outside any role="button" wrapper
    // eslint-disable-next-line jsx-a11y/no-static-element-interactions
    <div
      data-unscheduled-card={item.id}
      // eslint-disable-next-line jsx-a11y/no-noninteractive-tabindex
      tabIndex={0}
      aria-label={`${item.id}: ${item.title}, ${item.priority} priority, ${item.status}, unscheduled`}
      onKeyDown={(e) => {
        const targetEl = e.target instanceof Element ? e.target : null;
        if (targetEl && !e.currentTarget.contains(targetEl)) return;
        if (targetEl?.closest('input, select, textarea')) return;
        const isInteractiveChild = Boolean(
          targetEl && targetEl !== e.currentTarget && targetEl.closest('button, a, input, select, textarea'),
        );
        if ((e.key === 'Enter' || e.key === ' ') && !isInteractiveChild && onOpenDetail) {
          e.preventDefault();
          onOpenDetail();
        } else if (e.key.toLowerCase() === 'i' && !e.ctrlKey && !e.metaKey && !e.altKey && onOpenDetail) {
          e.preventDefault();
          onOpenDetail();
        }
      }}
      className="flex items-center gap-3 bg-bg-card border border-border-primary rounded-lg p-2.5 hover:border-border-secondary transition-colors outline-none focus-visible:ring-2 focus-visible:ring-accent"
    >
      <Avatar name={item.assignee} size="sm" />
      {/* Keyboard activation is handled on the parent card container via Enter / Space / i */}
      {/* eslint-disable-next-line jsx-a11y/click-events-have-key-events, jsx-a11y/no-static-element-interactions */}
      <div
        className={`min-w-0 flex-1 ${onOpenDetail ? 'cursor-pointer' : ''}`}
        onClick={
          onOpenDetail
            ? () => {
                onOpenDetail();
              }
            : undefined
        }
        title={onOpenDetail ? 'Open details (Enter / i)' : undefined}
      >
        <div className="flex items-center gap-1.5 mb-0.5">
          <span className="font-mono tabular-nums text-[10px] tracking-[0.03em] shrink-0 px-1.5 py-0.5 rounded bg-bg-hover text-text-muted">
            {item.id}
          </span>
          {item.kindLabel && (
            <span className="text-[9.5px] font-semibold uppercase tracking-wide text-text-muted">{item.kindLabel}</span>
          )}
          <span className="text-[9.5px] font-semibold uppercase tracking-wide" style={{ color: idColor }}>
            {item.priority}
          </span>
          <span className="text-[10px] text-text-muted ml-auto">{item.status}</span>
        </div>
        <div className="text-[12.5px] font-medium text-text-primary leading-snug truncate">{item.title}</div>
      </div>
      <div className="flex items-center gap-1.5 shrink-0">
        <SingleDatePicker
          taskId={item.id}
          kind="due"
          cellAttr="none"
          value={date}
          disabled={busy || !onSchedule}
          ariaLabel={`Select due date for ${item.id}`}
          popoverLabel={`Due date for ${item.id}`}
          title={`Due date: ${date}`}
          onChange={(iso) => {
            setDate(iso);
          }}
          className="bg-bg-primary border border-border-primary rounded-md text-text-primary text-xs font-mono tabular-nums px-2 py-1 outline-none hover:border-border-secondary focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent cursor-pointer disabled:opacity-50 disabled:cursor-not-allowed"
        >
          {date}
        </SingleDatePicker>
        <button
          type="button"
          onClick={() => {
            void schedule(date);
          }}
          disabled={busy || !onSchedule || !date}
          aria-label={`Schedule ${item.id}`}
          className="px-2.5 py-1 rounded-md bg-accent text-white text-xs font-medium hover:bg-accent-light transition-colors cursor-pointer disabled:opacity-50 disabled:cursor-not-allowed"
          title="Set due date"
        >
          {busy ? '…' : 'Schedule'}
        </button>
      </div>
    </div>
  );
}

/* Inline list component for unscheduled milestones (undated with 0 assigned issues). */
function UnscheduledMilestoneList({
  milestones,
  onUpdateMilestoneDate,
  isExternal = false,
  expanded,
}: {
  milestones: Milestone[];
  onUpdateMilestoneDate?: (milestoneId: string, newTargetDate: string) => Promise<boolean | undefined>;
  isExternal?: boolean;
  expanded?: boolean;
}) {
  const todayStr = (() => {
    const d = new Date();
    return `${String(d.getFullYear())}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
  })();

  return (
    <div className={`grid gap-2 ${expanded ? 'grid-cols-1' : 'grid-cols-1 md:grid-cols-2 lg:grid-cols-3'}`}>
      {milestones.map((m) => (
        <UnscheduledMilestoneRow
          key={m.id}
          milestone={m}
          todayStr={todayStr}
          {...(onUpdateMilestoneDate ? { onUpdateMilestoneDate } : {})}
          isExternal={isExternal}
        />
      ))}
    </div>
  );
}

function UnscheduledMilestoneRow({
  milestone,
  todayStr,
  onUpdateMilestoneDate,
  isExternal = false,
}: {
  milestone: Milestone;
  todayStr: string;
  onUpdateMilestoneDate?: (milestoneId: string, newTargetDate: string) => Promise<boolean | undefined>;
  isExternal?: boolean;
}) {
  const [date, setDate] = useState(todayStr);
  const [busy, setBusy] = useState(false);

  const schedule = useCallback(
    async (newDate: string) => {
      if (!onUpdateMilestoneDate || busy) return;
      setBusy(true);
      try {
        await onUpdateMilestoneDate(milestone.id, newDate);
      } finally {
        setBusy(false);
      }
    },
    [busy, onUpdateMilestoneDate, milestone.id],
  );

  return (
    <div
      data-unscheduled-milestone={milestone.id}
      className="flex items-center gap-3 bg-bg-card border border-border-primary rounded-lg p-2.5 hover:border-border-secondary transition-colors"
    >
      <span
        className="w-3 h-3 rotate-45 rounded-[2px] bg-milestone border border-milestone-border shrink-0 ml-1"
        aria-hidden="true"
      />
      <button
        type="button"
        onClick={() => {
          openMilestonePanel(milestone, [], { isExternal });
        }}
        className="min-w-0 flex-1 text-left cursor-pointer group"
        title="Open milestone details"
      >
        <div className="flex items-center gap-1.5 mb-0.5">
          <span className="text-[10px] font-semibold uppercase tracking-wide text-milestone">Milestone</span>
          <span className="text-[10px] text-text-muted ml-auto">0 issues</span>
        </div>
        <div className="text-[12.5px] font-medium text-text-primary leading-snug truncate group-hover:text-accent transition-colors">
          {milestone.name}
        </div>
      </button>
      {onUpdateMilestoneDate ? (
        <div className="flex items-center gap-1.5 shrink-0">
          <input
            type="date"
            aria-label={`Target date for ${milestone.name}`}
            value={date}
            onChange={(e) => {
              setDate(e.target.value);
            }}
            disabled={busy}
            className="bg-bg-primary border border-border-primary rounded-md text-text-primary text-xs px-2 py-1 outline-none hover:border-border-secondary focus:border-accent disabled:opacity-50"
          />
          <button
            type="button"
            onClick={() => {
              void schedule(date);
            }}
            disabled={busy || !date}
            aria-label={`Schedule ${milestone.name}`}
            className="px-2.5 py-1 rounded-md bg-accent text-white text-xs font-medium hover:bg-accent-light transition-colors cursor-pointer disabled:opacity-50 disabled:cursor-not-allowed"
            title="Set target date"
          >
            {busy ? '…' : 'Schedule'}
          </button>
        </div>
      ) : (
        <span className="text-[11px] text-text-muted shrink-0">No target date</span>
      )}
    </div>
  );
}
