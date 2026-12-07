import { Fragment, memo, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  PRIORITY_MAP,
  type AssignableUser,
  type DayOff,
  type GanttRowItem,
  type InitiativeStatus,
  type InlineEditHandlers,
  type ProjectStatus,
  type RowInlineEditHandlers,
  type Task,
  type TimeScale,
  type WorkflowState,
} from '@/types';
import { getColumnDef, type ColumnKey, type ColumnWidths } from '@/utils/scheduleColumns';
import { Avatar } from '@/utils/avatar';
import { isSafeUrl } from '@/utils/url';
import { BAR_HEIGHT, CELL_HIT_PAD, computeTaskIndent, ROW_HEIGHT } from '@/utils/ganttLayout';
import { priorityBadgeClasses, priorityClass, statusDotColorFor } from '@/utils/colors';
import {
  addDays,
  addWorkdaysInclusive,
  computeBarDayRange,
  countWorkdaysInclusive,
  daysBetween,
  formatDateCompact,
  formatIsoDate,
  MAX_DURATION_WORKDAYS,
  moveTaskDatesPreservingWorkdays,
} from '@/utils/date';
import { buildNonWorkSpans, calendarFor, formatDayOffRange } from '@/utils/daysOff';
import {
  assignMilestoneLanes,
  classifyMilestones,
  estimateMilestoneWidth,
  isMilestoneLabelFlipped,
  type ClassifiedMilestone,
} from '@/utils/milestones';
import {
  normalizeInitiativeStatusType,
  normalizeProjectStatusType,
  scheduleState,
  scheduleStateClass,
} from '@/utils/scheduleState';
import { isTaskDone } from '@/utils/tasks';
import { findWorkflowStateForTask, sortWorkflowStatesForMenu } from '@/utils/workflowStates';
import type { ActiveBarDrag } from './DependencyArrows';
import CellMenu, { type CellMenuOption } from './CellMenu';
import DependencyCellPopover from './DependencyCellPopover';
import { openDetailPanel } from './detailPanelStore';
import DueDatePicker from './DueDatePicker';
import InfoTooltip from './InfoTooltip';
import PriorityIcon from './PriorityIcon';
import SingleDatePicker from './SingleDatePicker';
import StatusIcon from './StatusIcon';
import { toastError } from './toastStore';

const INITIATIVE_STATUSES: InitiativeStatus[] = ['Proposed', 'Planned', 'Active', 'Completed', 'Canceled'];
const PRIORITY_LEVELS = [1, 2, 3, 4, 0] as const;

interface Props {
  row: GanttRowItem;
  chartStart: Date;
  totalDays: number;
  today: Date;
  dayWidth: number;
  timeScale?: TimeScale;
  visibleColumns: ColumnKey[];
  colWidths: ColumnWidths;
  stickyOffsets?: Partial<Record<ColumnKey, number>>;
  lastFrozenColumn?: ColumnKey;
  onReschedule?: (taskUuid: string, newDueDate: string) => Promise<void>;
  onRescheduleStart?: (taskUuid: string, newStartDate: string | null) => Promise<void>;
  onRescheduleRange?: (taskUuid: string, newDueDate: string, newStartDate: string | null) => Promise<void>;
  onRescheduleRow?: (row: GanttRowItem, newDueDate: string) => Promise<void>;
  onRescheduleStartRow?: (row: GanttRowItem, newStartDate: string | null) => Promise<void>;
  onRescheduleRangeRow?: (row: GanttRowItem, newDueDate: string, newStartDate: string | null) => Promise<void>;
  /** Enables the status/assignee/priority dropdowns and double-click title rename (never for read-only rows) */
  inlineEdit?: InlineEditHandlers;
  rowInlineEdit?: RowInlineEditHandlers;
  onOpenDetail?: (row: GanttRowItem) => void;
  showInlineMilestones?: boolean;
  onMilestoneMouseDown?: (
    e: React.MouseEvent,
    milestone: ClassifiedMilestone & { dayOffset: number },
    allowDrag: boolean,
  ) => void;
  onMilestoneClick?: (milestone: ClassifiedMilestone) => void;
  onMilestoneKeyReschedule?: (milestone: ClassifiedMilestone, deltaDays: number) => void;
  activeMilestoneDrag?: { id: string; delta: number } | null;
  multiYear?: boolean;
  onConnectStart?: (taskId: string, direction: 'blocks' | 'blockedBy', e: React.MouseEvent) => void;
  allKnownTasks?: Task[];
  getAllKnownTasks?: () => Task[];
  projectTasks?: Task[];
  taskByIdMap?: ReadonlyMap<string, Task>;
  getTaskByIdMap?: () => ReadonlyMap<string, Task> | undefined;
  onCreateRelationsByIdentifiers?: (
    anchorTaskId: string,
    direction: 'blockedBy' | 'blocks',
    identifiers: string[],
  ) => Promise<{ added: string[]; failed: Array<{ id: string; reason: string }> }>;
  onRemoveRelation?: (sourceTaskId: string, targetTaskId: string) => Promise<void>;
  isConnecting?: boolean;
  depViolation?: string[]; // list of blocker IDs whose schedule is violated
  onReorder?: (draggedUuid: string, targetUuid: string, placeAfter: boolean) => void;
  isExternalReadOnly?: boolean;
  isHighlighted?: boolean;
  connectHighlight?: 'valid' | 'cycle';
  /** Nesting level under parent rows (0 = top level) */
  depth?: number;
  /** Number of sub-issue rows grouped under this task in the schedule */
  childCount?: number;
  /** Reserve the expand/collapse gutter, so rows line up whenever the schedule has any parent */
  showTreeGutter?: boolean;
  collapsed?: boolean;
  /** The chevron is shown but inert — every matching row is revealed while filtering */
  toggleLocked?: boolean;
  onToggleCollapse?: (rowKey: string) => void;
  /** Days off: shaded on the row and skipped by workday math for this task's assignee */
  daysOff?: DayOff[];
  /** Reports rAF-coalesced live bar coordinates during edge/move drags for dependency arrow tracking */
  onBarDrag?: (drag: ActiveBarDrag | null) => void;
}

const REORDER_MIME = 'application/x-gantt-task';

function sameStringArray(a?: readonly string[], b?: readonly string[]): boolean {
  if (a === b) return true;
  if (!a || !b || a.length !== b.length) return false;
  for (let i = 0; i < a.length; i++) {
    if (a[i] !== b[i]) return false;
  }
  return true;
}

function sameMilestones(a?: GanttRowItem['milestones'], b?: GanttRowItem['milestones']): boolean {
  if (a === b) return true;
  if (!a || !b || a.length !== b.length) return false;
  for (let i = 0; i < a.length; i++) {
    const ai = a[i];
    const bi = b[i];
    if (
      !ai ||
      !bi ||
      ai.id !== bi.id ||
      ai.name !== bi.name ||
      ai.targetDate !== bi.targetDate ||
      ai.effectiveTargetDate !== bi.effectiveTargetDate
    ) {
      return false;
    }
  }
  return true;
}

function sameRowContent(a?: GanttRowItem, b?: GanttRowItem): boolean {
  if (a === b) return true;
  if (!a || !b) return false;
  return (
    a.rowKey === b.rowKey &&
    a.kind === b.kind &&
    a.id === b.id &&
    a.uuid === b.uuid &&
    a.title === b.title &&
    a.description === b.description &&
    a.startDate === b.startDate &&
    a.due === b.due &&
    a.isStartImplicit === b.isStartImplicit &&
    a.isDueImplicit === b.isDueImplicit &&
    a.isDuePlaceholder === b.isDuePlaceholder &&
    a.isUnscheduled === b.isUnscheduled &&
    a.status === b.status &&
    a.statusType === b.statusType &&
    a.statusId === b.statusId &&
    a.health === b.health &&
    a.priorityVal === b.priorityVal &&
    a.priority === b.priority &&
    a.assignee === b.assignee &&
    a.assigneeId === b.assigneeId &&
    a.url === b.url &&
    a.depth === b.depth &&
    a.childCount === b.childCount &&
    a.isExpandable === b.isExpandable &&
    a.isExpanded === b.isExpanded &&
    a.isAutoExpanded === b.isAutoExpanded &&
    a.isLoadingChildren === b.isLoadingChildren &&
    a.progress === b.progress &&
    a.totalChildren === b.totalChildren &&
    a.completedChildren === b.completedChildren &&
    a.isExternal === b.isExternal &&
    a.isUnscheduledExternal === b.isUnscheduledExternal &&
    a.teamId === b.teamId &&
    a.projectId === b.projectId &&
    a.projectName === b.projectName &&
    a.completedAt === b.completedAt &&
    sameMilestones(a.milestones, b.milestones) &&
    sameStringArray(a.blocks, b.blocks) &&
    sameStringArray(a.blockedBy, b.blockedBy)
  );
}

function areGanttRowPropsEqual(prev: Props, next: Props): boolean {
  if (
    !sameRowContent(prev.row, next.row) ||
    prev.chartStart.getTime() !== next.chartStart.getTime() ||
    prev.totalDays !== next.totalDays ||
    prev.today.getTime() !== next.today.getTime() ||
    prev.dayWidth !== next.dayWidth ||
    prev.timeScale !== next.timeScale ||
    prev.visibleColumns !== next.visibleColumns ||
    prev.colWidths !== next.colWidths ||
    prev.stickyOffsets !== next.stickyOffsets ||
    prev.lastFrozenColumn !== next.lastFrozenColumn ||
    prev.onReschedule !== next.onReschedule ||
    prev.onRescheduleStart !== next.onRescheduleStart ||
    prev.onRescheduleRange !== next.onRescheduleRange ||
    prev.onRescheduleRow !== next.onRescheduleRow ||
    prev.onRescheduleStartRow !== next.onRescheduleStartRow ||
    prev.onRescheduleRangeRow !== next.onRescheduleRangeRow ||
    prev.inlineEdit !== next.inlineEdit ||
    prev.rowInlineEdit !== next.rowInlineEdit ||
    prev.onOpenDetail !== next.onOpenDetail ||
    prev.showInlineMilestones !== next.showInlineMilestones ||
    prev.onMilestoneMouseDown !== next.onMilestoneMouseDown ||
    prev.onMilestoneClick !== next.onMilestoneClick ||
    prev.onMilestoneKeyReschedule !== next.onMilestoneKeyReschedule ||
    prev.activeMilestoneDrag?.id !== next.activeMilestoneDrag?.id ||
    prev.activeMilestoneDrag?.delta !== next.activeMilestoneDrag?.delta ||
    prev.multiYear !== next.multiYear ||
    prev.onConnectStart !== next.onConnectStart ||
    prev.onCreateRelationsByIdentifiers !== next.onCreateRelationsByIdentifiers ||
    prev.onRemoveRelation !== next.onRemoveRelation ||
    prev.isConnecting !== next.isConnecting ||
    !sameStringArray(prev.depViolation, next.depViolation) ||
    prev.onReorder !== next.onReorder ||
    prev.isExternalReadOnly !== next.isExternalReadOnly ||
    prev.isHighlighted !== next.isHighlighted ||
    prev.connectHighlight !== next.connectHighlight ||
    prev.depth !== next.depth ||
    prev.childCount !== next.childCount ||
    prev.showTreeGutter !== next.showTreeGutter ||
    prev.collapsed !== next.collapsed ||
    prev.toggleLocked !== next.toggleLocked ||
    prev.onToggleCollapse !== next.onToggleCollapse ||
    prev.daysOff !== next.daysOff ||
    prev.onBarDrag !== next.onBarDrag
  ) {
    return false;
  }

  const kind = next.row.kind;
  const blocksLen = next.row.blocks.length + next.row.blockedBy.length;
  const showsDepColumns = next.visibleColumns.includes('blockedBy') || next.visibleColumns.includes('blocks');
  if (kind === 'issue' && (blocksLen > 0 || showsDepColumns)) {
    if (prev.allKnownTasks !== next.allKnownTasks || prev.getAllKnownTasks !== next.getAllKnownTasks) {
      return false;
    }
    if (blocksLen > 0 && prev.taskByIdMap !== next.taskByIdMap) {
      return false;
    }
    if (prev.getTaskByIdMap !== next.getTaskByIdMap) {
      return false;
    }
  }
  if (next.showInlineMilestones && kind === 'project') {
    if (prev.projectTasks !== next.projectTasks || prev.allKnownTasks !== next.allKnownTasks) {
      return false;
    }
  }
  return true;
}

const GanttRow = memo(function GanttRow({
  row,
  chartStart,
  totalDays,
  today,
  dayWidth,
  timeScale = 'day',
  visibleColumns,
  colWidths,
  stickyOffsets,
  lastFrozenColumn,
  onReschedule,
  onRescheduleStart,
  onRescheduleRange,
  onRescheduleRow,
  onRescheduleStartRow,
  onRescheduleRangeRow,
  inlineEdit,
  rowInlineEdit,
  onOpenDetail,
  showInlineMilestones = false,
  onMilestoneMouseDown,
  onMilestoneClick,
  onMilestoneKeyReschedule,
  activeMilestoneDrag,
  multiYear,
  onConnectStart,
  allKnownTasks,
  getAllKnownTasks,
  projectTasks: projectTasksProp,
  taskByIdMap,
  getTaskByIdMap,
  onCreateRelationsByIdentifiers,
  onRemoveRelation,
  isConnecting,
  depViolation,
  onReorder,
  isExternalReadOnly = false,
  isHighlighted = false,
  connectHighlight,
  depth: depthProp,
  childCount: childCountProp,
  showTreeGutter = false,
  collapsed: collapsedProp,
  toggleLocked = false,
  onToggleCollapse,
  daysOff,
  onBarDrag,
}: Props) {
  const item = row;

  const effectiveDepth = depthProp ?? item.depth;
  const effectiveChildCount = childCountProp ?? item.childCount;
  const effectiveCollapsed = collapsedProp ?? !item.isExpanded;
  const effectiveIsExpandable = item.isExpandable || effectiveChildCount > 0;
  const isIssueRow = item.kind === 'issue';
  const cellAttrId = isIssueRow ? item.id : item.rowKey;

  const hasReschedule = Boolean(onRescheduleRow || onReschedule);
  const hasRescheduleStart = Boolean(onRescheduleStartRow || onRescheduleStart);
  const hasRescheduleRange = Boolean(onRescheduleRangeRow || onRescheduleRange);

  const canDragDue = hasReschedule && !isExternalReadOnly && !item.isUnscheduledExternal;
  const canDragStart = hasRescheduleStart && !isExternalReadOnly && !item.isUnscheduledExternal;
  const canConnect = Boolean(onConnectStart) && isIssueRow && !isExternalReadOnly && !item.isExternal;
  const canInlineEdit = Boolean(rowInlineEdit || inlineEdit) && !isExternalReadOnly && !item.isUnscheduledExternal;
  const canEditDeps =
    Boolean((rowInlineEdit || inlineEdit) && onCreateRelationsByIdentifiers && onRemoveRelation) &&
    isIssueRow &&
    !isExternalReadOnly &&
    !item.isExternal;

  const triggerReschedule = useCallback(
    (newDueDate: string) => {
      if (onRescheduleRow) return onRescheduleRow(item, newDueDate);
      if (onReschedule) return onReschedule(item.uuid, newDueDate);
      return undefined;
    },
    [onRescheduleRow, onReschedule, item],
  );

  const triggerRescheduleStart = useCallback(
    (newStartDate: string | null) => {
      if (onRescheduleStartRow) return onRescheduleStartRow(item, newStartDate);
      if (onRescheduleStart) return onRescheduleStart(item.uuid, newStartDate);
      return undefined;
    },
    [onRescheduleStartRow, onRescheduleStart, item],
  );

  const triggerRescheduleRange = useCallback(
    (newDueDate: string, newStartDate: string | null) => {
      if (onRescheduleRangeRow) return onRescheduleRangeRow(item, newDueDate, newStartDate);
      if (onRescheduleRange) return onRescheduleRange(item.uuid, newDueDate, newStartDate);
      return undefined;
    },
    [onRescheduleRangeRow, onRescheduleRange, item],
  );

  const isDone = isTaskDone(item);
  const pCls = priorityClass(item.priorityVal);
  const hasDueDate = Boolean(item.due);
  const dueDate = useMemo(() => (item.due ? new Date(item.due + 'T00:00:00') : null), [item.due]);
  const daysLeft = dueDate ? daysBetween(today, dueDate) : 0;
  const overdue = dueDate && !item.isDuePlaceholder ? daysLeft < 0 : false;

  const hasStartDate = !!item.startDate;
  const itemStartDate = useMemo(
    () => (item.startDate ? new Date(item.startDate + 'T00:00:00') : null),
    [item.startDate],
  );
  const canEditDuration = canDragDue && hasStartDate;

  const includeYear = multiYear || chartStart.getFullYear() !== today.getFullYear();
  const todayYear = today.getFullYear();
  const formatCompactDateObj = (d: Date) =>
    formatDateCompact(formatIsoDate(d), includeYear || d.getFullYear() !== todayYear);
  const formatCompactIso = (iso: string) => {
    const d = new Date(iso + 'T00:00:00');
    return formatDateCompact(iso, includeYear || d.getFullYear() !== todayYear);
  };

  // Company-wide days off plus this assignee's own: what an issue bar move or duration math skips over
  const calendar = useMemo(
    () => (isIssueRow && daysOff && daysOff.length > 0 ? calendarFor(daysOff, item.assignee) : undefined),
    [isIssueRow, daysOff, item.assignee],
  );
  const workdays = useMemo(
    () =>
      itemStartDate && dueDate
        ? isIssueRow
          ? countWorkdaysInclusive(itemStartDate, dueDate, calendar)
          : daysBetween(itemStartDate, dueDate) + 1
        : null,
    [itemStartDate, dueDate, isIssueRow, calendar],
  );
  const depViolationSet = useMemo(
    () => (depViolation && depViolation.length > 0 ? new Set(depViolation) : null),
    [depViolation],
  );

  // What the bar's colour says: how this item is tracking, not how important it is
  const barState = useMemo(() => scheduleState(item, today), [item, today]);

  // Drag state — due date (right edge)
  const [dragDelta, setDragDelta] = useState(0);
  const [isDragging, setIsDragging] = useState(false);
  const dragRef = useRef<{ startX: number } | null>(null);

  // Drag state — start date (left edge)
  const [startDragDelta, setStartDragDelta] = useState(0);
  const [isDraggingStart, setIsDraggingStart] = useState(false);
  const startDragRef = useRef<{ startX: number } | null>(null);

  // Drag state — whole bar (move both dates)
  const [moveDelta, setMoveDelta] = useState(0);
  const [isMoving, setIsMoving] = useState(false);
  const moveRef = useRef<{ startX: number } | null>(null);
  const didDragRef = useRef(false);
  const dragCleanupRef = useRef<(() => void) | null>(null);
  const milestoneDragTrackRef = useRef<{ startX: number; didDrag: boolean } | null>(null);
  const dragRafRef = useRef<number | null>(null);

  useEffect(() => {
    return () => {
      if (dragRafRef.current !== null) {
        cancelAnimationFrame(dragRafRef.current);
        dragRafRef.current = null;
      }
    };
  }, []);

  const isAnyDrag = isDragging || isDraggingStart || isMoving;

  useEffect(() => () => dragCleanupRef.current?.(), []);

  // Inline cell editing: status/assignee/dependency dropdowns (portaled menus), title rename, duration edit
  const [menu, setMenu] = useState<'status' | 'assignee' | 'priority' | 'blockedBy' | 'blocks' | null>(null);
  const [menuErrors, setMenuErrors] = useState<{ status: string; assignee: string }>({ status: '', assignee: '' });
  const menuLoadIdRef = useRef({ status: 0, assignee: 0 });
  const [teamStates, setTeamStates] = useState<WorkflowState[] | null>(null);
  const [projectStatuses, setProjectStatuses] = useState<ProjectStatus[] | null>(null);
  const [teamUsers, setTeamUsers] = useState<AssignableUser[] | null>(null);
  const statusAnchorRef = useRef<HTMLDivElement>(null);
  const issueStatusAnchorRef = useRef<HTMLButtonElement>(null);
  const assigneeAnchorRef = useRef<HTMLDivElement>(null);
  const priorityAnchorRef = useRef<HTMLDivElement>(null);
  const blockedByAnchorRef = useRef<HTMLDivElement>(null);
  const blocksAnchorRef = useRef<HTMLDivElement>(null);
  const [editingTitle, setEditingTitle] = useState(false);
  const [titleDraft, setTitleDraft] = useState('');
  const rowRef = useRef<HTMLTableRowElement>(null);
  const titleInputRef = useRef<HTMLInputElement>(null);
  const titleDoneRef = useRef(false);
  const isEditingTitle = editingTitle && canInlineEdit;

  const [editingDuration, setEditingDuration] = useState(false);
  const [durationDraft, setDurationDraft] = useState('');
  const durationInputRef = useRef<HTMLInputElement>(null);
  const durationButtonRef = useRef<HTMLButtonElement>(null);
  const durationDoneRef = useRef(false);
  const pendingDurationFocusRef = useRef(false);
  const isEditingDuration = editingDuration && canEditDuration && !item.isUnscheduledExternal;

  useEffect(() => {
    if (!isEditingTitle) return;
    titleInputRef.current?.focus();
    titleInputRef.current?.select();
  }, [isEditingTitle]);

  useEffect(() => {
    if (!isEditingDuration) return;
    durationInputRef.current?.focus();
    durationInputRef.current?.select();
  }, [isEditingDuration]);

  useEffect(() => {
    if (hasStartDate && pendingDurationFocusRef.current) {
      pendingDurationFocusRef.current = false;
      durationButtonRef.current?.focus();
    }
  }, [hasStartDate]);

  const toggleMenu = (kind: 'status' | 'assignee') => {
    if (!canInlineEdit) return;
    if (menu === kind) {
      setMenu(null);
      return;
    }
    setMenu(kind);
    const loadId = ++menuLoadIdRef.current[kind];
    setMenuErrors((prev) => ({ ...prev, [kind]: '' }));
    const fail = (label: string) => (e: unknown) => {
      // A newer load for the same menu supersedes this one
      if (menuLoadIdRef.current[kind] !== loadId) return;
      setMenuErrors((prev) => ({ ...prev, [kind]: `Failed to load ${label}: ${(e as Error).message}` }));
    };
    if (kind === 'status') {
      if (item.kind === 'issue' && !teamStates) {
        if (rowInlineEdit) {
          rowInlineEdit.loadWorkflowStates(item.teamId).then(setTeamStates).catch(fail('statuses'));
        } else {
          inlineEdit?.loadWorkflowStates(item.teamId).then(setTeamStates).catch(fail('statuses'));
        }
      } else if (item.kind === 'project' && !projectStatuses) {
        rowInlineEdit?.loadProjectStatuses().then(setProjectStatuses).catch(fail('statuses'));
      }
    }
    if (kind === 'assignee' && !teamUsers) {
      const teamIdForUsers = item.kind === 'issue' ? item.teamId : '';
      if (rowInlineEdit) {
        rowInlineEdit.loadAssignableUsers(teamIdForUsers).then(setTeamUsers).catch(fail('users'));
      } else {
        inlineEdit?.loadAssignableUsers(teamIdForUsers).then(setTeamUsers).catch(fail('users'));
      }
    }
  };

  const toggleDepMenu = (kind: 'blockedBy' | 'blocks') => {
    if (!canEditDeps) return;
    setMenu((prev) => (prev === kind ? null : kind));
  };

  const statusMenuOptions = useMemo<CellMenuOption[]>(() => {
    if (item.kind === 'initiative') {
      return INITIATIVE_STATUSES.map((st) => {
        const normType = normalizeInitiativeStatusType(st);
        return {
          value: st,
          label: st,
          icon: <StatusIcon type={normType} color={statusDotColorFor(normType)} size={14} />,
        };
      });
    }
    if (item.kind === 'project') {
      return (projectStatuses ?? [])
        .slice()
        .sort((a, b) => a.position - b.position || a.name.localeCompare(b.name))
        .map((s) => {
          const normType = normalizeProjectStatusType(s.type);
          return {
            value: s.id,
            label: s.name,
            icon: <StatusIcon type={normType} color={s.color || statusDotColorFor(normType)} size={14} />,
          };
        });
    }
    return sortWorkflowStatesForMenu(teamStates ?? []).map((s) => ({
      value: s.id,
      label: s.name,
      icon: <StatusIcon type={s.type} color={statusDotColorFor(s.type)} size={14} />,
    }));
  }, [item.kind, teamStates, projectStatuses]);

  const activeStatusId =
    item.kind === 'initiative'
      ? item.status
      : item.kind === 'project'
        ? (item.statusId ?? projectStatuses?.find((s) => s.name.toLowerCase() === item.status.toLowerCase())?.id ?? '')
        : teamStates
          ? (findWorkflowStateForTask(item, teamStates)?.id ?? '')
          : '';

  const statusLoading =
    item.kind === 'initiative'
      ? false
      : item.kind === 'project'
        ? !projectStatuses && !menuErrors.status
        : !teamStates && !menuErrors.status;

  const renderStatusMenu = (anchorRef: React.RefObject<HTMLElement | null>) =>
    canInlineEdit && menu === 'status' ? (
      <CellMenu
        anchorRef={anchorRef}
        options={statusMenuOptions}
        value={activeStatusId}
        loading={statusLoading}
        error={menuErrors.status}
        emptyMessage="No workflow states"
        ariaLabel={`Status for ${item.id}`}
        onClose={() => {
          setMenu(null);
        }}
        onSelect={(val) => {
          if (item.kind === 'initiative') {
            const st = INITIATIVE_STATUSES.find((s) => s === val);
            if (st) void rowInlineEdit?.setStatus(item, st);
            return;
          }
          if (item.kind === 'project') {
            const ps = projectStatuses?.find((s) => s.id === val);
            if (ps) void rowInlineEdit?.setStatus(item, ps);
            return;
          }
          const state = teamStates?.find((st) => st.id === val);
          if (state) {
            if (rowInlineEdit) void rowInlineEdit.setStatus(item, state);
            else void inlineEdit?.setStatus(item.uuid, state);
          }
        }}
      />
    ) : null;

  const assigneeMenuOptions = useMemo<CellMenuOption[]>(
    () => [
      { value: '', label: 'Unassigned', icon: <Avatar name="Unassigned" size="sm" /> },
      ...(teamUsers ?? []).map((u) => ({
        value: u.id,
        label: u.name,
        keywords: u.displayName,
        icon: <Avatar name={u.name} size="sm" />,
      })),
    ],
    [teamUsers],
  );
  const activeAssigneeId =
    item.assigneeId ?? (teamUsers?.find((u) => u.name === item.assignee && item.assignee !== 'Unassigned')?.id || '');

  const triggerOpenDetail = useCallback(() => {
    if (onOpenDetail) onOpenDetail(item);
    else if (isIssueRow) openDetailPanel({ ...item });
  }, [onOpenDetail, item, isIssueRow]);

  const startTitleEdit = () => {
    if (!canInlineEdit) return;
    setMenu(null);
    titleDoneRef.current = false;
    setTitleDraft(item.title);
    setEditingTitle(true);
  };

  const finishTitleEdit = (save: boolean, restoreFocus = false) => {
    if (titleDoneRef.current) return;
    titleDoneRef.current = true;
    setEditingTitle(false);
    if (restoreFocus) {
      requestAnimationFrame(() => rowRef.current?.focus());
    }
    const next = titleDraft.trim();
    if (save && next && next !== item.title) {
      if (rowInlineEdit) void rowInlineEdit.renameRow(item, next);
      else if (inlineEdit) void inlineEdit.renameTask(item.uuid, next);
    }
  };

  const startDurationEdit = () => {
    if (!canEditDuration) return;
    setMenu(null);
    durationDoneRef.current = false;
    setDurationDraft(String(workdays ?? ''));
    setEditingDuration(true);
  };

  const durationUnit = isIssueRow ? 'workday' : 'day';

  const finishDurationEdit = (save: boolean, restoreFocus = false) => {
    if (durationDoneRef.current) return;
    durationDoneRef.current = true;
    setEditingDuration(false);
    if (restoreFocus) {
      requestAnimationFrame(() => durationButtonRef.current?.focus());
    }
    if (!save || !hasReschedule || !itemStartDate) return;
    const raw = durationDraft.trim().replace(/d$/i, '').trim();
    if (!/^\d+$/.test(raw)) return;
    const n = Number(raw);
    if (n < 1) return;
    if (n > MAX_DURATION_WORKDAYS) {
      toastError(`Duration cannot exceed ${String(MAX_DURATION_WORKDAYS)} ${durationUnit}s`);
      return;
    }
    if (n === workdays && !item.isDueImplicit) return;
    const nextDueDate = isIssueRow ? addWorkdaysInclusive(itemStartDate, n, calendar) : addDays(itemStartDate, n - 1);
    const nextDue = formatIsoDate(nextDueDate);
    if (nextDue !== item.due || item.isDueImplicit) {
      void triggerReschedule(nextDue);
    }
  };

  // Row reorder drag state (HTML5 DnD, initiated from the grip handle only)
  const [rowDragEnabled, setRowDragEnabled] = useState(false);
  const [isRowDragging, setIsRowDragging] = useState(false);
  const [dropPosition, setDropPosition] = useState<'above' | 'below' | null>(null);

  // Bar position — always render verbatim from startDate/today to dueDate (never extend overdue bars to today)
  const { barLeft, barWidth } = useMemo(() => {
    if (!dueDate) return { barLeft: 0, barWidth: 0 };
    return computeBarDayRange({
      chartStart,
      today,
      dueDate,
      startDate: itemStartDate,
      isDone,
      dayWidth,
    });
  }, [chartStart, today, dueDate, itemStartDate, isDone, dayWidth]);

  // Base start date for start-edge drag and whole-bar move
  const barStartBaseDate = useMemo(() => {
    if (itemStartDate) return itemStartDate;
    if (!dueDate) return today;
    if (isDone || overdue) return dueDate;
    return today <= dueDate ? today : dueDate;
  }, [itemStartDate, isDone, overdue, dueDate, today]);

  const moveDays = Math.round(moveDelta / dayWidth);
  const movedPreview =
    dueDate && isMoving && moveDays !== 0
      ? isIssueRow
        ? moveTaskDatesPreservingWorkdays(barStartBaseDate, dueDate, moveDays, calendar)
        : { start: addDays(barStartBaseDate, moveDays), due: addDays(dueDate, moveDays) }
      : null;

  // Apply due date drag (extends/shrinks right edge), start drag (moves left edge), or whole-bar move
  const maxStartDragPx = Math.max(0, barWidth - dayWidth);
  const clampedStartDragDelta = Math.min(startDragDelta, maxStartDragPx);
  let displayBarWidth = Math.max(barWidth + dragDelta - clampedStartDragDelta, dayWidth);
  let displayBarLeft = barLeft + clampedStartDragDelta + moveDelta;
  if (movedPreview) {
    const rawLeft = daysBetween(chartStart, movedPreview.start) * dayWidth;
    const rawWidth = Math.max((daysBetween(movedPreview.start, movedPreview.due) + 1) * dayWidth, dayWidth);
    if (rawLeft < 0) {
      displayBarLeft = 0;
      displayBarWidth = Math.max(rawWidth + rawLeft, dayWidth);
    } else {
      displayBarLeft = rawLeft;
      displayBarWidth = rawWidth;
    }
  }

  // Calculate new dates from drag deltas
  const minDragDays = itemStartDate && dueDate ? Math.min(0, -daysBetween(itemStartDate, dueDate)) : null;
  const rawDragDays = Math.round(dragDelta / dayWidth);
  const dragDays = minDragDays !== null ? Math.max(rawDragDays, minDragDays) : rawDragDays;
  const newDueDate =
    dueDate && dragDays !== 0
      ? (() => {
          const d = new Date(dueDate);
          d.setDate(d.getDate() + dragDays);
          return d;
        })()
      : null;

  const maxStartDragDays = dueDate ? Math.max(0, daysBetween(barStartBaseDate, dueDate)) : null;
  const rawStartDragDays = Math.round(startDragDelta / dayWidth);
  const startDragDays = maxStartDragDays !== null ? Math.min(rawStartDragDays, maxStartDragDays) : rawStartDragDays;
  const newStartDate =
    startDragDays !== 0
      ? (() => {
          const d = new Date(barStartBaseDate);
          d.setDate(d.getDate() + startDragDays);
          return d;
        })()
      : null;

  let barLabel: string;
  if (isDragging && newDueDate) {
    barLabel = formatCompactDateObj(newDueDate);
  } else if (isDraggingStart && newStartDate) {
    barLabel = formatCompactDateObj(newStartDate);
  } else if (movedPreview) {
    const sLabel = formatCompactDateObj(movedPreview.start);
    const dLabel = formatCompactDateObj(movedPreview.due);
    barLabel =
      'workdays' in movedPreview && movedPreview.workdays > 0
        ? `${sLabel} → ${dLabel} (${String(movedPreview.workdays)}d)`
        : `${sLabel} → ${dLabel}`;
  } else if (isMoving && moveDays !== 0) {
    barLabel = `${moveDays > 0 ? '+' : ''}${String(moveDays)}d`;
  } else if (isDone) {
    barLabel = '✓ Done';
  } else if (item.totalChildren > 0) {
    barLabel = `${String(item.completedChildren)}/${String(item.totalChildren)}`;
  } else if (item.isDuePlaceholder) {
    barLabel = 'Ongoing';
  } else {
    barLabel = overdue ? `${String(Math.abs(daysLeft))}d late` : `${String(daysLeft)}d`;
  }

  // When bar is too narrow for text, show label outside. The floor keeps labels
  // outside compressed bars at week/month scale, where dayWidth is only a few px.
  const barIsNarrow = displayBarWidth < Math.max(dayWidth * 1.8, 48);

  const computeDraggedRange = useCallback(
    (dDelta: number, sDelta: number, mDelta: number, moving: boolean): { barLeft: number; barRight: number } => {
      const mDays = Math.round(mDelta / dayWidth);
      const preview =
        dueDate && moving && mDays !== 0
          ? isIssueRow
            ? moveTaskDatesPreservingWorkdays(barStartBaseDate, dueDate, mDays, calendar)
            : { start: addDays(barStartBaseDate, mDays), due: addDays(dueDate, mDays) }
          : null;

      let width = Math.max(barWidth + dDelta - sDelta, dayWidth);
      let left = barLeft + sDelta + mDelta;
      if (preview) {
        const rawLeft = daysBetween(chartStart, preview.start) * dayWidth;
        const rawWidth = Math.max((daysBetween(preview.start, preview.due) + 1) * dayWidth, dayWidth);
        if (rawLeft < 0) {
          left = 0;
          width = Math.max(rawWidth + rawLeft, dayWidth);
        } else {
          left = rawLeft;
          width = rawWidth;
        }
      }
      return { barLeft: left, barRight: left + Math.max(width, 20) };
    },
    [barLeft, barWidth, barStartBaseDate, calendar, chartStart, dayWidth, dueDate, isIssueRow],
  );

  const scheduleBarDragReport = useCallback(
    (dDelta: number, sDelta: number, mDelta: number, moving: boolean) => {
      if (!onBarDrag) return;
      if (dragRafRef.current !== null) cancelAnimationFrame(dragRafRef.current);
      dragRafRef.current = requestAnimationFrame(() => {
        dragRafRef.current = null;
        const range = computeDraggedRange(dDelta, sDelta, mDelta, moving);
        onBarDrag({ rowKey: item.rowKey, id: item.id, ...range });
      });
    },
    [onBarDrag, computeDraggedRange, item.rowKey, item.id],
  );

  const clearBarDragReport = useCallback(() => {
    if (dragRafRef.current !== null) {
      cancelAnimationFrame(dragRafRef.current);
      dragRafRef.current = null;
    }
    onBarDrag?.(null);
  }, [onBarDrag]);

  // Due date drag (right edge)
  const handleDragStart = useCallback(
    (e: React.MouseEvent) => {
      if (!dueDate) return;
      e.preventDefault();
      e.stopPropagation();
      dragCleanupRef.current?.();
      dragRef.current = { startX: e.clientX };
      setIsDragging(true);
      const prevCursor = document.body.style.cursor;
      document.body.style.cursor = 'col-resize';

      const resetState = () => {
        setIsDragging(false);
        dragRef.current = null;
        setDragDelta(0);
        clearBarDragReport();
      };

      const cleanup = () => {
        document.removeEventListener('mousemove', onMove);
        document.removeEventListener('mouseup', onUp);
        window.removeEventListener('keydown', onKeyDown, true);
        document.body.style.cursor = prevCursor;
        dragCleanupRef.current = null;
      };

      const onMove = (ev: MouseEvent) => {
        if (!dragRef.current) return;
        const delta = ev.clientX - dragRef.current.startX;
        setDragDelta(delta);
        scheduleBarDragReport(delta, 0, 0, false);
      };

      const onKeyDown = (ev: KeyboardEvent) => {
        if (ev.key === 'Escape') {
          ev.preventDefault();
          ev.stopPropagation();
          cleanup();
          resetState();
        }
      };

      const onUp = (ev: MouseEvent) => {
        cleanup();
        const delta = dragRef.current ? ev.clientX - dragRef.current.startX : 0;
        const days = Math.round(delta / dayWidth);

        // Reset all drag state BEFORE the mutation to avoid double-applying the delta
        resetState();

        if (hasReschedule && days !== 0) {
          const nd = new Date(dueDate);
          nd.setDate(nd.getDate() + days);
          const nextDue = formatIsoDate(nd);
          if (item.startDate && nextDue < item.startDate) return;
          void triggerReschedule(nextDue);
        }
      };

      dragCleanupRef.current = cleanup;
      document.addEventListener('mousemove', onMove);
      document.addEventListener('mouseup', onUp);
      window.addEventListener('keydown', onKeyDown, true);
    },
    [dayWidth, dueDate, hasReschedule, triggerReschedule, item.startDate, scheduleBarDragReport, clearBarDragReport],
  );

  // Start date drag (left edge)
  const handleStartDragStart = useCallback(
    (e: React.MouseEvent) => {
      e.preventDefault();
      e.stopPropagation();
      dragCleanupRef.current?.();
      startDragRef.current = { startX: e.clientX };
      setIsDraggingStart(true);
      const prevCursor = document.body.style.cursor;
      document.body.style.cursor = 'col-resize';

      const resetState = () => {
        setIsDraggingStart(false);
        startDragRef.current = null;
        setStartDragDelta(0);
        clearBarDragReport();
      };

      const cleanup = () => {
        document.removeEventListener('mousemove', onMove);
        document.removeEventListener('mouseup', onUp);
        window.removeEventListener('keydown', onKeyDown, true);
        document.body.style.cursor = prevCursor;
        dragCleanupRef.current = null;
      };

      const onMove = (ev: MouseEvent) => {
        if (!startDragRef.current) return;
        const delta = ev.clientX - startDragRef.current.startX;
        setStartDragDelta(delta);
        scheduleBarDragReport(0, delta, 0, false);
      };

      const onKeyDown = (ev: KeyboardEvent) => {
        if (ev.key === 'Escape') {
          ev.preventDefault();
          ev.stopPropagation();
          cleanup();
          resetState();
        }
      };

      const onUp = (ev: MouseEvent) => {
        cleanup();
        const delta = startDragRef.current ? ev.clientX - startDragRef.current.startX : 0;
        const days = Math.round(delta / dayWidth);

        // Reset all drag state BEFORE the mutation
        resetState();

        if (hasRescheduleStart && days !== 0) {
          const nd = new Date(barStartBaseDate);
          nd.setDate(nd.getDate() + days);
          const nextStart = formatIsoDate(nd);
          if (item.due && nextStart > item.due) return;
          void triggerRescheduleStart(nextStart);
        }
      };

      dragCleanupRef.current = cleanup;
      document.addEventListener('mousemove', onMove);
      document.addEventListener('mouseup', onUp);
      window.addEventListener('keydown', onKeyDown, true);
    },
    [
      dayWidth,
      barStartBaseDate,
      hasRescheduleStart,
      triggerRescheduleStart,
      item.due,
      scheduleBarDragReport,
      clearBarDragReport,
    ],
  );

  // Whole bar move (shift both start and due dates while preserving workday duration)
  const handleMoveStart = useCallback(
    (e: React.MouseEvent) => {
      if (!dueDate) return;
      e.preventDefault();
      e.stopPropagation();
      dragCleanupRef.current?.();
      moveRef.current = { startX: e.clientX };
      didDragRef.current = false;
      setIsMoving(true);
      const prevCursor = document.body.style.cursor;
      document.body.style.cursor = 'grabbing';

      const resetState = () => {
        setIsMoving(false);
        moveRef.current = null;
        setMoveDelta(0);
        clearBarDragReport();
      };

      const cleanup = () => {
        document.removeEventListener('mousemove', onMove);
        document.removeEventListener('mouseup', onUp);
        window.removeEventListener('keydown', onKeyDown, true);
        document.body.style.cursor = prevCursor;
        dragCleanupRef.current = null;
      };

      const onMove = (ev: MouseEvent) => {
        if (!moveRef.current) return;
        const delta = ev.clientX - moveRef.current.startX;
        if (Math.abs(delta) > 3) didDragRef.current = true;
        setMoveDelta(delta);
        scheduleBarDragReport(0, 0, delta, true);
      };

      const onKeyDown = (ev: KeyboardEvent) => {
        if (ev.key === 'Escape') {
          ev.preventDefault();
          ev.stopPropagation();
          cleanup();
          resetState();
        }
      };

      const onUp = (ev: MouseEvent) => {
        cleanup();
        const delta = moveRef.current ? ev.clientX - moveRef.current.startX : 0;
        const days = Math.round(delta / dayWidth);

        // Reset all drag state BEFORE mutations
        resetState();

        if (days !== 0) {
          const moved = isIssueRow
            ? moveTaskDatesPreservingWorkdays(barStartBaseDate, dueDate, days, calendar)
            : { start: addDays(barStartBaseDate, days), due: addDays(dueDate, days) };
          const nextDue = formatIsoDate(moved.due);
          const nextStart = formatIsoDate(moved.start);
          if (hasRescheduleRange) {
            if (nextDue !== item.due || nextStart !== item.startDate || item.isDueImplicit) {
              void triggerRescheduleRange(nextDue, nextStart);
            }
          } else {
            if (hasReschedule && nextDue !== item.due) {
              void triggerReschedule(nextDue);
            }
            if (hasRescheduleStart && nextStart !== item.startDate) {
              void triggerRescheduleStart(nextStart);
            }
          }
        }
      };

      dragCleanupRef.current = cleanup;
      document.addEventListener('mousemove', onMove);
      document.addEventListener('mouseup', onUp);
      window.addEventListener('keydown', onKeyDown, true);
    },
    [
      dayWidth,
      dueDate,
      barStartBaseDate,
      isIssueRow,
      calendar,
      hasReschedule,
      hasRescheduleStart,
      hasRescheduleRange,
      triggerReschedule,
      triggerRescheduleStart,
      triggerRescheduleRange,
      item.due,
      item.startDate,
      item.isDueImplicit,
      scheduleBarDragReport,
      clearBarDragReport,
    ],
  );

  // CSS background grid style (eliminates per-day DOM nodes)
  const timelineBackgroundStyle = useMemo<React.CSSProperties | undefined>(() => {
    const lineColor = 'color-mix(in srgb, var(--color-border-primary) 30%, transparent)';
    if (timeScale === 'day') {
      const weekendColor = 'color-mix(in srgb, var(--color-bg-hover) 30%, transparent)';
      const satOffsetPx = ((6 - chartStart.getDay() + 7) % 7) * dayWidth;
      const lineStop = Math.max(0, dayWidth - 1);
      return {
        backgroundImage: `repeating-linear-gradient(to right, transparent 0, transparent ${String(lineStop)}px, ${lineColor} ${String(lineStop)}px, ${lineColor} ${String(dayWidth)}px), repeating-linear-gradient(to right, ${weekendColor} 0, ${weekendColor} ${String(2 * dayWidth)}px, transparent ${String(2 * dayWidth)}px, transparent ${String(7 * dayWidth)}px)`,
        backgroundSize: `${String(dayWidth)}px 100%, ${String(7 * dayWidth)}px 100%`,
        backgroundPosition: `0 0, ${String(satOffsetPx)}px 0`,
      };
    }
    if (timeScale === 'week') {
      const weekWidth = 7 * dayWidth;
      const monOffsetPx = ((1 - chartStart.getDay() + 7) % 7) * dayWidth;
      const lineStop = Math.max(0, weekWidth - 1);
      return {
        backgroundImage: `repeating-linear-gradient(to right, transparent 0, transparent ${String(lineStop)}px, ${lineColor} ${String(lineStop)}px, ${lineColor} ${String(weekWidth)}px)`,
        backgroundSize: `${String(weekWidth)}px 100%`,
        backgroundPosition: `${String(monOffsetPx)}px 0`,
      };
    }
    return undefined;
  }, [timeScale, chartStart, dayWidth]);

  // Days off shading: spans positioned over the grid (issues only for personal days off; company-wide for all)
  const nonWorkSpans = useMemo(
    () => (daysOff ? buildNonWorkSpans(daysOff, isIssueRow ? item.assignee : '', chartStart, totalDays) : []),
    [daysOff, isIssueRow, item.assignee, chartStart, totalDays],
  );

  // Inline project milestones (only when enabled on project rows)
  const inlineMilestones = useMemo(() => {
    if (!showInlineMilestones || item.kind !== 'project' || !item.milestones || item.milestones.length === 0) {
      return [];
    }
    const projectTasks =
      projectTasksProp ??
      (item.projectId && allKnownTasks
        ? allKnownTasks.filter((t) => !t.isExternal && t.projectId === item.projectId)
        : []);
    const { scheduled } = classifyMilestones({
      milestones: item.milestones,
      tasks: projectTasks,
      projectTargetDate: item.due || null,
      today,
    });
    return scheduled
      .map((m) => {
        const mDate = new Date(m.effectiveTargetDate + 'T00:00:00');
        const dayOffset = daysBetween(chartStart, mDate);
        return { ...m, dayOffset };
      })
      .filter((m) => m.dayOffset >= 0 && m.dayOffset < totalDays);
  }, [
    showInlineMilestones,
    item.kind,
    item.milestones,
    item.projectId,
    item.due,
    projectTasksProp,
    allKnownTasks,
    today,
    chartStart,
    totalDays,
  ]);

  const inlineMilestoneLanes = useMemo(
    () =>
      inlineMilestones.length > 0
        ? assignMilestoneLanes(inlineMilestones, dayWidth, totalDays * dayWidth)
        : new Map<string, 0 | 1>(),
    [inlineMilestones, dayWidth, totalDays],
  );

  // At week/month scale a whole cell spans many days, so mark today with a thin line instead
  const todayOffset = daysBetween(chartStart, today);
  const showTodayCell = timeScale === 'day' && todayOffset >= 0 && todayOffset < totalDays;
  const showTodayLine = timeScale !== 'day' && todayOffset >= 0 && todayOffset < totalDays;

  const progressWidth = item.totalChildren > 0 ? `${String(item.progress)}%` : undefined;
  const statusDotColor = statusDotColorFor(item.statusType);

  const showsColumn = (key: ColumnKey) => visibleColumns.includes(key);

  /** Status dot in the Issue/Title cell when the status column is hidden */
  const renderIssueStatusDot = () => {
    if (!canInlineEdit) {
      return (
        <span
          data-status-bubble={cellAttrId}
          className="w-4 h-4 flex items-center justify-center shrink-0"
          title={item.isExternal ? `${item.status} · ${item.projectName || 'External'} (read-only)` : item.status}
        >
          <StatusIcon type={item.statusType} color={statusDotColor} size={14} />
        </span>
      );
    }
    return (
      <button
        ref={issueStatusAnchorRef}
        type="button"
        data-status-bubble={cellAttrId}
        aria-haspopup="listbox"
        aria-expanded={menu === 'status'}
        aria-label={`Change status, currently ${item.status}`}
        title={`${item.status} — click to change`}
        onClick={(e) => {
          e.stopPropagation();
          toggleMenu('status');
        }}
        onMouseDown={(e) => {
          e.stopPropagation();
        }}
        className="group/status w-5 h-5 -m-0.5 flex items-center justify-center rounded shrink-0 cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent"
      >
        <span className="transition-transform group-hover/status:scale-110 flex items-center justify-center">
          <StatusIcon type={item.statusType} color={statusDotColor} size={14} />
        </span>
      </button>
    );
  };

  const dueColor =
    !hasDueDate || item.isDuePlaceholder
      ? 'var(--color-text-muted)'
      : isDone
        ? 'var(--color-success)'
        : overdue
          ? 'var(--color-urgent)'
          : daysLeft <= 7
            ? 'var(--color-high)'
            : 'var(--color-text-secondary)';

  const renderIdCell = () => {
    if (item.kind === 'initiative') {
      const healthDotClass =
        item.health === 'onTrack'
          ? 'bg-success'
          : item.health === 'atRisk'
            ? 'bg-medium'
            : item.health === 'offTrack'
              ? 'bg-urgent'
              : null;
      const healthTitle =
        item.health === 'onTrack'
          ? 'On track'
          : item.health === 'atRisk'
            ? 'At risk'
            : item.health === 'offTrack'
              ? 'Off track'
              : undefined;
      const badge = (
        <span className="inline-flex items-center gap-1 font-mono text-[10px] font-semibold tracking-[0.04em] px-1.5 py-0.5 rounded bg-accent/12 text-accent border border-accent/25 shrink-0">
          {healthDotClass && (
            <span
              data-health-dot={item.health}
              className={`w-1.5 h-1.5 rounded-full shrink-0 ${healthDotClass}`}
              title={healthTitle}
              aria-label={healthTitle}
            />
          )}
          <span>{item.id || 'INIT'}</span>
        </span>
      );
      return isSafeUrl(item.url) ? (
        <a
          href={item.url}
          target="_blank"
          rel="noopener noreferrer"
          className="inline-flex items-center hover:opacity-85 shrink-0"
          onClick={(e) => {
            e.stopPropagation();
          }}
        >
          {badge}
        </a>
      ) : (
        badge
      );
    }

    if (item.kind === 'project') {
      const badge = (
        <span className="inline-flex items-center font-mono text-[10px] font-semibold tracking-[0.04em] px-1.5 py-0.5 rounded bg-bg-hover text-text-secondary border border-border-secondary shrink-0">
          {item.id || 'PROJ'}
        </span>
      );
      return isSafeUrl(item.url) ? (
        <a
          href={item.url}
          target="_blank"
          rel="noopener noreferrer"
          className="inline-flex items-center hover:opacity-85 shrink-0"
          onClick={(e) => {
            e.stopPropagation();
          }}
        >
          {badge}
        </a>
      ) : (
        badge
      );
    }

    return isSafeUrl(item.url) ? (
      <a
        href={item.url}
        target="_blank"
        rel="noopener noreferrer"
        className="font-mono text-[10px] text-text-muted tracking-[0.03em] hover:text-accent hover:underline shrink-0"
        onClick={(e) => {
          e.stopPropagation();
        }}
      >
        {item.id}
      </a>
    ) : (
      <span className="font-mono text-[10px] text-text-muted tracking-[0.03em] shrink-0">{item.id}</span>
    );
  };

  /** Spinner while loading children, chevron for expandable rows, empty space otherwise */
  const treeGutter = item.isLoadingChildren ? (
    <span
      data-loading-children={item.rowKey}
      className="w-[18px] h-[18px] -ml-0.5 shrink-0 flex items-center justify-center text-accent"
      aria-label={`Loading children of ${item.title}`}
      title="Loading…"
    >
      <span className="w-3 h-3 border-[1.5px] border-border-secondary border-t-accent rounded-full animate-spin" />
    </span>
  ) : effectiveIsExpandable ? (
    <button
      type="button"
      data-collapse-toggle={item.rowKey}
      aria-expanded={!effectiveCollapsed}
      aria-label={`${effectiveCollapsed ? 'Expand' : 'Collapse'}${effectiveChildCount > 0 ? ` ${String(effectiveChildCount)}` : ''} ${item.kind === 'initiative' ? (effectiveChildCount === 1 ? 'child' : 'children') : item.kind === 'project' ? (effectiveChildCount === 1 ? 'issue' : 'issues') : effectiveChildCount === 1 ? 'sub-issue' : 'sub-issues'} of ${item.id}`}
      title={
        toggleLocked
          ? item.kind === 'issue'
            ? 'Sub-issues stay expanded while filtering'
            : 'Matching items stay expanded while filtering'
          : `${effectiveCollapsed ? 'Expand' : 'Collapse'}${effectiveChildCount > 0 ? ` ${String(effectiveChildCount)}` : ''}`
      }
      disabled={toggleLocked}
      onClick={(e) => {
        e.stopPropagation();
        onToggleCollapse?.(item.rowKey);
      }}
      onMouseDown={(e) => {
        e.stopPropagation();
      }}
      className="w-[18px] h-[18px] -ml-0.5 shrink-0 flex items-center justify-center rounded text-text-muted hover:text-text-primary hover:bg-bg-hover disabled:opacity-50 disabled:cursor-default disabled:hover:bg-transparent cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent"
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
        style={{ transform: effectiveCollapsed ? 'rotate(0deg)' : 'rotate(90deg)' }}
        aria-hidden="true"
      >
        <polyline points="9 18 15 12 9 6" />
      </svg>
    </button>
  ) : (
    <span className="w-[18px] shrink-0 -ml-0.5" aria-hidden="true" />
  );

  function renderCell(key: ColumnKey) {
    switch (key) {
      case 'task': {
        const indent = computeTaskIndent(effectiveDepth);
        return (
          <div className="flex items-center gap-2.5 min-w-0">
            {onReorder && (
              <span
                className={`shrink-0 -ml-2 text-text-muted opacity-0 group-hover:opacity-60 hover:!opacity-100 transition-opacity ${isRowDragging ? 'cursor-grabbing' : 'cursor-grab'}`}
                onMouseDown={() => {
                  setRowDragEnabled(true);
                }}
                onMouseUp={() => {
                  setRowDragEnabled(false);
                }}
                title="Drag to reorder (Alt+↑/↓)"
                aria-hidden="true"
              >
                <svg width="10" height="14" viewBox="0 0 10 14" fill="currentColor">
                  <circle cx="3" cy="2.5" r="1.2" />
                  <circle cx="7" cy="2.5" r="1.2" />
                  <circle cx="3" cy="7" r="1.2" />
                  <circle cx="7" cy="7" r="1.2" />
                  <circle cx="3" cy="11.5" r="1.2" />
                  <circle cx="7" cy="11.5" r="1.2" />
                </svg>
              </span>
            )}
            <div
              className="min-w-0 flex-1 flex items-center gap-1"
              style={indent > 0 ? { paddingLeft: indent } : undefined}
              data-task-indent={effectiveDepth}
            >
              {showTreeGutter && treeGutter}
              <div className="min-w-0 flex-1 flex items-center gap-1.5">
                {/* Dependency violation warning steps aside while renaming to give the input room. */}
                {!isEditingTitle &&
                  depViolation &&
                  depViolation.length > 0 &&
                  (() => {
                    const depViolationMsg = `Starts before ${depViolation.length === 1 ? `${depViolation[0] ?? ''} is` : `${depViolation.join(', ')} are`} due — dependency may be violated`;
                    return (
                      <span
                        role="img"
                        aria-label={depViolationMsg}
                        className="inline-flex items-center gap-0.5 shrink-0 cursor-help text-high"
                        title={depViolationMsg}
                      >
                        <svg width="10" height="10" viewBox="0 0 16 16" fill="currentColor" aria-hidden="true">
                          <path d="M8.893 1.5c-.183-.31-.52-.5-.887-.5s-.703.19-.886.5L.138 13.499a.98.98 0 00.016 1.001c.184.31.524.5.893.5h13.906c.37 0 .709-.19.893-.5a.98.98 0 00.016-1.001L8.893 1.5zM8 5c.535 0 .954.462.9.995l-.35 3.507a.552.552 0 01-1.1 0L7.1 5.995A.905.905 0 018 5zm.002 6.5a.75.75 0 110 1.5.75.75 0 010-1.5z" />
                        </svg>
                      </span>
                    );
                  })()}
                {isEditingTitle ? (
                  <input
                    ref={titleInputRef}
                    type="text"
                    data-inline-edit="title"
                    aria-label={`Rename ${item.kind}`}
                    value={titleDraft}
                    onChange={(e) => {
                      setTitleDraft(e.target.value);
                    }}
                    onBlur={() => {
                      finishTitleEdit(true);
                    }}
                    onKeyDown={(e) => {
                      e.stopPropagation();
                      if (e.key === 'Enter') {
                        e.preventDefault();
                        finishTitleEdit(true, true);
                      } else if (e.key === 'Escape') {
                        e.preventDefault();
                        finishTitleEdit(false, true);
                      }
                    }}
                    onMouseDown={(e) => {
                      e.stopPropagation();
                    }}
                    onClick={(e) => {
                      e.stopPropagation();
                    }}
                    onDoubleClick={(e) => {
                      e.stopPropagation();
                    }}
                    className="min-w-0 flex-auto -my-0.5 px-1 py-0.5 rounded bg-bg-primary border border-accent text-[13px] font-medium leading-snug text-text-primary outline-none"
                  />
                ) : (
                  <div
                    data-task-title={cellAttrId}
                    className={`min-w-0 flex-auto text-[13px] font-medium leading-snug truncate ${isDone ? 'text-text-secondary line-through opacity-75' : 'text-text-primary'}`}
                    title={item.title}
                    onDoubleClick={
                      canInlineEdit
                        ? (e) => {
                            e.stopPropagation();
                            startTitleEdit();
                          }
                        : undefined
                    }
                  >
                    {item.title}
                  </div>
                )}
                {/* Keep status dropdown reachable when the status column is hidden, stepping aside during rename */}
                {!showsColumn('status') && !isEditingTitle && (
                  <span className="ml-auto flex items-center shrink-0">
                    {renderIssueStatusDot()}
                    {renderStatusMenu(issueStatusAnchorRef)}
                  </span>
                )}
              </div>
            </div>
          </div>
        );
      }

      case 'assignee':
        if (!canInlineEdit) {
          return (
            <div className="flex items-center gap-2 min-w-0" title={item.assignee}>
              <Avatar name={item.assignee} size="sm" />
              <span className="text-[11.5px] text-text-secondary truncate">{item.assignee}</span>
            </div>
          );
        }
        return (
          <div
            ref={assigneeAnchorRef}
            role="presentation"
            data-assignee-cell={cellAttrId}
            className="flex items-center gap-2 min-w-0 cursor-pointer"
            style={{ paddingBlock: CELL_HIT_PAD, marginBlock: -CELL_HIT_PAD }}
            onMouseDown={(e) => {
              e.stopPropagation();
            }}
            onClick={(e) => {
              e.stopPropagation();
              toggleMenu('assignee');
            }}
            onDoubleClick={(e) => {
              e.stopPropagation();
            }}
          >
            <Avatar name={item.assignee} size="sm" />
            <button
              type="button"
              aria-haspopup="listbox"
              aria-expanded={menu === 'assignee'}
              aria-label={`Change assignee, currently ${item.assignee}`}
              title={`${item.assignee} — click to change`}
              className="text-[11.5px] text-text-secondary truncate min-w-0 text-left cursor-pointer outline-none hover:text-text-primary focus-visible:ring-2 focus-visible:ring-accent rounded"
            >
              {item.assignee}
            </button>
            {menu === 'assignee' && (
              <CellMenu
                anchorRef={assigneeAnchorRef}
                options={assigneeMenuOptions}
                value={activeAssigneeId}
                searchable
                searchPlaceholder="Search people…"
                emptyMessage="No matching people"
                loading={!teamUsers && !menuErrors.assignee}
                error={menuErrors.assignee}
                ariaLabel={`Assignee for ${item.id}`}
                onClose={() => {
                  setMenu(null);
                }}
                onSelect={(id) => {
                  const user = id ? (teamUsers?.find((u) => u.id === id) ?? null) : null;
                  if (id && !user) return;
                  if (rowInlineEdit) void rowInlineEdit.setAssignee(item, user);
                  else void inlineEdit?.setAssignee(item.uuid, user);
                }}
              />
            )}
          </div>
        );

      case 'status':
        if (!canInlineEdit) {
          return (
            <div className="flex items-center gap-2 min-w-0">
              <span
                data-status-bubble={cellAttrId}
                className="w-4 h-4 flex items-center justify-center shrink-0"
                title={item.isExternal ? `${item.status} · ${item.projectName || 'External'} (read-only)` : item.status}
              >
                <StatusIcon type={item.statusType} color={statusDotColor} size={14} />
              </span>
              <span className="text-[11.5px] text-text-secondary truncate" title={item.status}>
                {item.status}
              </span>
            </div>
          );
        }
        return (
          <div
            ref={statusAnchorRef}
            role="presentation"
            data-status-cell={cellAttrId}
            className="flex items-center gap-2 min-w-0 cursor-pointer"
            style={{ paddingBlock: CELL_HIT_PAD, marginBlock: -CELL_HIT_PAD }}
            onMouseDown={(e) => {
              e.stopPropagation();
            }}
            onClick={(e) => {
              e.stopPropagation();
              toggleMenu('status');
            }}
            onDoubleClick={(e) => {
              e.stopPropagation();
            }}
          >
            <button
              type="button"
              data-status-bubble={cellAttrId}
              aria-haspopup="listbox"
              aria-expanded={menu === 'status'}
              aria-label={`Change status, currently ${item.status}`}
              title={`${item.status} — click to change`}
              className="group/status flex items-center gap-2 min-w-0 text-left cursor-pointer outline-none focus-visible:ring-2 focus-visible:ring-accent rounded"
            >
              <span className="w-5 h-5 -m-0.5 flex items-center justify-center rounded shrink-0">
                <span className="transition-transform group-hover/status:scale-110 flex items-center justify-center">
                  <StatusIcon type={item.statusType} color={statusDotColor} size={14} />
                </span>
              </span>
              <span className="text-[11.5px] text-text-secondary truncate group-hover/status:text-text-primary">
                {item.status}
              </span>
            </button>
            {renderStatusMenu(statusAnchorRef)}
          </div>
        );

      case 'start': {
        const formattedStart = item.startDate ? formatCompactIso(item.startDate) : '';
        const startTitle = hasStartDate ? formattedStart : 'No start date — the bar starts on its due date';
        const implicitStartTooltip = item.isStartImplicit
          ? isIssueRow
            ? "Estimated from the parent project's dates because this issue has no explicit start date in Linear."
            : 'Estimated from child dates because no explicit start date is set in Linear.'
          : undefined;
        const startLabel = hasStartDate ? (
          item.isStartImplicit ? (
            <span className="italic opacity-75">~{formattedStart}</span>
          ) : (
            formattedStart
          )
        ) : (
          <span className="text-text-muted">—</span>
        );
        if (canDragStart) {
          return (
            <SingleDatePicker
              taskId={cellAttrId}
              kind="start"
              value={item.startDate}
              title={startTitle}
              {...(implicitStartTooltip !== undefined ? { tooltip: implicitStartTooltip } : {})}
              {...(item.due ? { maxDate: item.due } : {})}
              {...(hasStartDate && !item.isStartImplicit
                ? {
                    onClear: () => {
                      void triggerRescheduleStart(null);
                    },
                  }
                : {})}
              onChange={(iso) => {
                if (iso === item.startDate && !item.isStartImplicit) return;
                if (item.due && iso > item.due) return;
                void triggerRescheduleStart(iso);
              }}
            >
              {startLabel}
            </SingleDatePicker>
          );
        }
        return (
          <InfoTooltip content={implicitStartTooltip ?? ''} disabled={!implicitStartTooltip}>
            {(tipProps) => (
              <span
                data-start-cell={cellAttrId}
                className="text-[11.5px] font-mono tabular-nums text-text-secondary whitespace-nowrap"
                title={implicitStartTooltip ? undefined : startTitle}
                {...tipProps}
              >
                {startLabel}
              </span>
            )}
          </InfoTooltip>
        );
      }

      case 'due': {
        const hasRealDue = hasDueDate && !item.isDuePlaceholder;
        const formattedDue = hasRealDue ? formatCompactIso(item.due) : '';
        const dueTitle = hasRealDue
          ? (item.startDate ? `${formatCompactIso(item.startDate)} → ` : '') +
            formattedDue +
            (item.isDueImplicit ? (isIssueRow ? ' (from project target)' : ' (estimated from child dates)') : '') +
            (isDone
              ? ' · Completed'
              : overdue
                ? ` · ${String(Math.abs(daysLeft))}d late`
                : ` · ${String(daysLeft)}d left`)
          : 'No target date — click to set date';
        const implicitDueTooltip =
          hasRealDue && item.isDueImplicit
            ? isIssueRow
              ? "Estimated from the parent project's target date because this issue has no explicit due date in Linear."
              : 'Estimated from child dates because no explicit target date is set in Linear.'
            : undefined;
        const dueLabel = !hasRealDue ? (
          <span className="text-text-muted">—</span>
        ) : item.isDueImplicit ? (
          <span className="italic opacity-75">~{formattedDue}</span>
        ) : (
          formattedDue
        );
        if (canDragDue) {
          return (
            <DueDatePicker
              taskId={cellAttrId}
              value={hasRealDue ? item.due : ''}
              title={dueTitle}
              {...(implicitDueTooltip !== undefined ? { tooltip: implicitDueTooltip } : {})}
              color={dueColor}
              minDate={item.startDate}
              onChange={(iso) => {
                // Same explicit date is a no-op; an implicit (~) date still needs confirming as explicit
                if (iso === item.due && !item.isDueImplicit) return;
                if (item.startDate && iso < item.startDate) return;
                void triggerReschedule(iso);
              }}
            >
              {dueLabel}
            </DueDatePicker>
          );
        }
        return (
          <InfoTooltip content={implicitDueTooltip ?? ''} disabled={!implicitDueTooltip}>
            {(tipProps) => (
              <span
                data-due-cell={cellAttrId}
                className="text-[11.5px] font-mono tabular-nums whitespace-nowrap"
                style={{ color: dueColor }}
                title={implicitDueTooltip ? undefined : dueTitle}
                {...tipProps}
              >
                {dueLabel}
              </span>
            )}
          </InfoTooltip>
        );
      }

      case 'duration': {
        if (item.isUnscheduledExternal || !hasDueDate || item.isDuePlaceholder) {
          return (
            <span data-duration-cell={cellAttrId} className="text-[11.5px] text-text-muted">
              —
            </span>
          );
        }
        if (hasStartDate) {
          const durationTitle = workdays === 1 ? `1 ${durationUnit}` : `${String(workdays ?? 0)} ${durationUnit}s`;
          if (isEditingDuration) {
            return (
              <input
                ref={durationInputRef}
                type="text"
                inputMode="numeric"
                data-inline-edit="duration"
                aria-label={`Duration in ${durationUnit}s for ${item.id}`}
                value={durationDraft}
                onChange={(e) => {
                  setDurationDraft(e.target.value);
                }}
                onBlur={() => {
                  finishDurationEdit(true, false);
                }}
                onKeyDown={(e) => {
                  e.stopPropagation();
                  if (e.key === 'Enter') {
                    e.preventDefault();
                    finishDurationEdit(true, true);
                  } else if (e.key === 'Escape') {
                    e.preventDefault();
                    finishDurationEdit(false, true);
                  }
                }}
                onMouseDown={(e) => {
                  e.stopPropagation();
                }}
                onClick={(e) => {
                  e.stopPropagation();
                }}
                onDoubleClick={(e) => {
                  e.stopPropagation();
                }}
                className="w-full min-w-0 -my-0.5 px-1 py-0.5 rounded bg-bg-primary border border-accent text-[11.5px] font-mono tabular-nums text-text-primary outline-none"
              />
            );
          }
          if (canEditDuration) {
            return (
              <InfoTooltip content="Counts workdays between start and due dates, excluding weekends and the assignee's Days Off. Click to edit and shift the due date.">
                {({ ref: tipRef, onMouseDown: tipMouseDown, ...tipProps }) => (
                  <button
                    ref={(el) => {
                      durationButtonRef.current = el;
                      tipRef(el);
                    }}
                    type="button"
                    data-duration-cell={cellAttrId}
                    aria-label={`Edit duration for ${item.id}, currently ${durationTitle}`}
                    {...tipProps}
                    onMouseDown={(e) => {
                      tipMouseDown();
                      e.stopPropagation();
                    }}
                    onClick={(e) => {
                      e.stopPropagation();
                      startDurationEdit();
                    }}
                    onDoubleClick={(e) => {
                      e.stopPropagation();
                    }}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter' || e.key === ' ') e.stopPropagation();
                    }}
                    className="-mx-1.5 px-1.5 py-0.5 rounded text-[11.5px] font-mono tabular-nums text-text-secondary whitespace-nowrap bg-transparent border-0 cursor-pointer hover:bg-bg-hover focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent"
                  >
                    {workdays ?? 0}d
                  </button>
                )}
              </InfoTooltip>
            );
          }
          return (
            <InfoTooltip content="Counts workdays between start and due dates, excluding weekends and the assignee's Days Off.">
              {(tipProps) => (
                <span
                  data-duration-cell={cellAttrId}
                  className="text-[11.5px] font-mono tabular-nums text-text-secondary whitespace-nowrap"
                  {...tipProps}
                >
                  {workdays ?? 0}d
                </span>
              )}
            </InfoTooltip>
          );
        }
        if (canDragStart) {
          return (
            <SingleDatePicker
              taskId={cellAttrId}
              kind="start"
              cellAttr="duration"
              value={null}
              title="No start date — click to set start date and calculate duration"
              maxDate={item.due}
              onChange={(iso) => {
                if (item.due && iso > item.due) return;
                pendingDurationFocusRef.current = true;
                void triggerRescheduleStart(iso);
              }}
            >
              <span className="text-text-muted">—</span>
            </SingleDatePicker>
          );
        }
        return (
          <span
            data-duration-cell={cellAttrId}
            className="text-[11.5px] font-mono tabular-nums text-text-muted whitespace-nowrap"
            title="No start date"
          >
            —
          </span>
        );
      }

      case 'priority': {
        const canEditPriority = canInlineEdit && Boolean(rowInlineEdit?.setPriority || inlineEdit?.setPriority);
        const priorityBadge = (
          <span
            className={`flex w-fit items-center gap-1.5 text-[11px] font-medium py-[2px] px-2 rounded-[4px] ${priorityBadgeClasses[pCls] ?? ''}`}
          >
            <PriorityIcon priority={item.priorityVal} size={13} className="shrink-0" />
            <span>{item.priority}</span>
          </span>
        );
        if (!canEditPriority) return priorityBadge;
        const priorityOptions: CellMenuOption[] = PRIORITY_LEVELS.map((val) => ({
          value: String(val),
          label: PRIORITY_MAP[val] || 'None',
          icon: <PriorityIcon priority={val} size={13} className="shrink-0" />,
        }));
        return (
          <div
            ref={priorityAnchorRef}
            role="presentation"
            data-priority-cell={cellAttrId}
            className="flex items-center cursor-pointer"
            style={{ paddingBlock: CELL_HIT_PAD, marginBlock: -CELL_HIT_PAD }}
            onMouseDown={(e) => {
              e.stopPropagation();
            }}
            onClick={(e) => {
              e.stopPropagation();
              setMenu((prev) => (prev === 'priority' ? null : 'priority'));
            }}
            onDoubleClick={(e) => {
              e.stopPropagation();
            }}
          >
            <button
              type="button"
              aria-haspopup="listbox"
              aria-expanded={menu === 'priority'}
              aria-label={`Change priority, currently ${item.priority}`}
              title={`${item.priority} — click to change`}
              className="cursor-pointer outline-none rounded hover:brightness-110 focus-visible:ring-2 focus-visible:ring-accent"
            >
              {priorityBadge}
            </button>
            {menu === 'priority' && (
              <CellMenu
                anchorRef={priorityAnchorRef}
                options={priorityOptions}
                value={String(item.priorityVal)}
                ariaLabel={`Priority for ${item.id}`}
                onClose={() => {
                  setMenu(null);
                }}
                onSelect={(id) => {
                  const val = Number(id);
                  if (!Number.isInteger(val)) return;
                  if (rowInlineEdit?.setPriority) void rowInlineEdit.setPriority(item, val);
                  else void inlineEdit?.setPriority?.(item.uuid, val);
                }}
              />
            )}
          </div>
        );
      }

      case 'progress':
        return item.totalChildren > 0 ? (
          <div
            className="flex items-center gap-1.5 min-w-0"
            title={`${String(item.completedChildren)} of ${String(item.totalChildren)} subtasks complete`}
          >
            <span className="text-[11px] font-mono tabular-nums text-text-secondary shrink-0">
              {item.completedChildren}/{item.totalChildren}
            </span>
            <span className="h-1 flex-1 min-w-[16px] rounded-full bg-bg-hover overflow-hidden">
              <span className="block h-full rounded-full bg-accent" style={{ width: `${String(item.progress)}%` }} />
            </span>
          </div>
        ) : (
          <span className="text-[11.5px] text-text-muted">—</span>
        );

      case 'blockedBy':
      case 'blocks': {
        const isBlockedBy = key === 'blockedBy';
        const cellAttr = isBlockedBy ? { 'data-blocked-by-cell': cellAttrId } : { 'data-blocks-cell': cellAttrId };
        if (!isIssueRow) {
          return (
            <div {...cellAttr} className="flex items-center min-w-0">
              <span className="text-[11.5px] text-text-muted">—</span>
            </div>
          );
        }
        const ids = isBlockedBy ? item.blockedBy : item.blocks;
        const anchorRef = isBlockedBy ? blockedByAnchorRef : blocksAnchorRef;
        const entries = ids.map((id) => {
          const linked = taskByIdMap?.get(id);
          return linked ? `${id} · ${linked.title}` : id;
        });
        const emptyLabel = isBlockedBy ? 'No blockers' : 'Not blocking any issues';
        const baseTitle = entries.length > 0 ? entries.join('\n') : emptyLabel;
        const depTitle = item.isExternal
          ? entries.length > 0
            ? `${baseTitle}\nRead-only: external row shows partial links only`
            : 'Read-only: external row shows partial links only'
          : canEditDeps
            ? entries.length > 0
              ? `${baseTitle}\nClick to edit`
              : `${emptyLabel} — click to add`
            : baseTitle;

        const depContent =
          ids.length === 0 ? (
            <span className="text-[11.5px] text-text-muted">—</span>
          ) : (
            <span className="block truncate font-mono text-[11.5px]">
              {ids.map((id, idx) => {
                const isViolated = isBlockedBy && (depViolationSet?.has(id) ?? false);
                return (
                  <Fragment key={id}>
                    {idx > 0 && <span className="text-text-muted">, </span>}
                    <span className={isViolated ? 'text-high font-medium' : 'text-text-secondary'}>{id}</span>
                  </Fragment>
                );
              })}
            </span>
          );

        if (!canEditDeps) {
          return (
            <div {...cellAttr} className="flex items-center min-w-0" title={depTitle}>
              {depContent}
            </div>
          );
        }

        const popoverTask: Task = { ...item };

        return (
          <div
            ref={anchorRef}
            role="presentation"
            {...cellAttr}
            className="flex items-center min-w-0 cursor-pointer"
            style={{ paddingBlock: CELL_HIT_PAD, marginBlock: -CELL_HIT_PAD }}
            onMouseDown={(e) => {
              e.stopPropagation();
            }}
            onClick={(e) => {
              e.stopPropagation();
              toggleDepMenu(key);
            }}
            onDoubleClick={(e) => {
              e.stopPropagation();
            }}
          >
            <InfoTooltip
              content="Linear dependency links for this issue. Click to add dependencies, or drag from a bar's edge dot."
              disabled={menu === key || entries.length > 0}
            >
              {({ onMouseDown: tipMouseDown, ...tipProps }) => (
                <button
                  type="button"
                  aria-haspopup="listbox"
                  aria-expanded={menu === key}
                  aria-label={`${isBlockedBy ? 'Edit blockers' : 'Edit blocked issues'} for ${item.id}${ids.length > 0 ? `, currently ${ids.join(', ')}` : ''}`}
                  title={entries.length > 0 ? depTitle : undefined}
                  {...tipProps}
                  onMouseDown={() => {
                    tipMouseDown();
                  }}
                  className="min-w-0 w-full text-left truncate cursor-pointer outline-none rounded hover:text-text-primary focus-visible:ring-2 focus-visible:ring-accent"
                >
                  {depContent}
                </button>
              )}
            </InfoTooltip>
            {menu === key && onCreateRelationsByIdentifiers && onRemoveRelation && (
              <DependencyCellPopover
                task={popoverTask}
                direction={key}
                anchorRef={anchorRef}
                allKnownTasks={getAllKnownTasks ? getAllKnownTasks() : (allKnownTasks ?? [])}
                {...(() => {
                  const resolvedMap = taskByIdMap ?? getTaskByIdMap?.();
                  return resolvedMap ? { taskByIdMap: resolvedMap } : {};
                })()}
                {...(depViolation ? { depViolation } : {})}
                onAddIdentifiers={(identifiers) => onCreateRelationsByIdentifiers(item.id, key, identifiers)}
                onRemoveRelation={onRemoveRelation}
                onClose={() => {
                  setMenu(null);
                }}
              />
            )}
          </div>
        );
      }

      case 'id':
        return renderIdCell();
    }
  }

  // Reorder drop indicator: box-shadow won't render on <tr>, so paint it on the cells
  const dropIndicatorCls =
    dropPosition === 'above'
      ? '[&>td]:shadow-[inset_0_2px_0_var(--color-accent)]'
      : dropPosition === 'below'
        ? '[&>td]:shadow-[inset_0_-2px_0_var(--color-accent)]'
        : '';

  const rowTintCls = isHighlighted
    ? '!bg-accent/[0.08]'
    : item.kind === 'initiative'
      ? 'bg-bg-header/60'
      : item.kind === 'project' || item.isExternal
        ? 'bg-bg-header/35'
        : '';

  const barAttr = isIssueRow ? item.id : item.rowKey;

  return (
    <tr
      ref={rowRef}
      data-row-kind={item.kind}
      data-row-key={item.rowKey}
      data-task-id={item.id}
      data-task-uuid={item.uuid}
      data-task-depth={effectiveDepth}
      data-task-done={isDone ? 'true' : undefined}
      data-external-task={item.isExternal ? 'true' : undefined}
      data-highlighted={isHighlighted ? 'true' : undefined}
      className={`group group/row transition-[background-color,border-color] duration-150 [&>td:not(:last-child)>*]:transition-opacity [&>td:not(:last-child)>*]:duration-150 hover:bg-accent/[0.03] ${rowTintCls} focus-within:bg-accent/[0.04] ${isRowDragging ? '[&>td:not(:last-child)>*]:opacity-40' : isDone ? '[&>td:not(:last-child)>*]:opacity-65 hover:[&>td:not(:last-child)>*]:opacity-100 focus-within:[&>td:not(:last-child)>*]:opacity-100' : ''} ${dropIndicatorCls}`}
      tabIndex={0}
      role="row"
      aria-label={`${item.id}: ${item.title}${item.isExternal ? `, from ${item.projectName || 'External project'}` : ''}, ${item.priority} priority, ${dueDate ? `due ${formatCompactIso(item.due)}` : 'unscheduled'}, ${item.status}`}
      draggable={rowDragEnabled}
      onDragStart={(e) => {
        if (!rowDragEnabled) {
          e.preventDefault();
          return;
        }
        const reorderKey = item.rowKey;
        e.dataTransfer.setData(REORDER_MIME, reorderKey);
        e.dataTransfer.setData('text/plain', reorderKey);
        e.dataTransfer.effectAllowed = 'move';
        setIsRowDragging(true);
      }}
      onDragEnd={() => {
        setIsRowDragging(false);
        setRowDragEnabled(false);
      }}
      onDragOver={(e) => {
        if (!onReorder || !e.dataTransfer.types.includes(REORDER_MIME)) return;
        e.preventDefault();
        e.dataTransfer.dropEffect = 'move';
        const rect = e.currentTarget.getBoundingClientRect();
        setDropPosition(e.clientY < rect.top + rect.height / 2 ? 'above' : 'below');
      }}
      onDragLeave={(e) => {
        if (e.currentTarget.contains(e.relatedTarget as Node)) return;
        setDropPosition(null);
      }}
      onDrop={(e) => {
        if (!onReorder || !e.dataTransfer.types.includes(REORDER_MIME)) return;
        e.preventDefault();
        const rect = e.currentTarget.getBoundingClientRect();
        const placeAfter = e.clientY >= rect.top + rect.height / 2;
        setDropPosition(null);
        const draggedKey = e.dataTransfer.getData(REORDER_MIME);
        const targetKey = item.rowKey;
        if (draggedKey && draggedKey !== targetKey) onReorder(draggedKey, targetKey, placeAfter);
      }}
      onKeyDown={(e) => {
        const targetEl = e.target instanceof Element ? e.target : null;
        // Keys typed in an inline editor or a portaled cell menu belong to that editor, not the row
        if (targetEl && (!e.currentTarget.contains(targetEl) || targetEl.closest('[data-inline-edit]'))) return;
        const isInteractiveChild = Boolean(
          targetEl && targetEl !== e.currentTarget && targetEl.closest('button, a, input, select, textarea'),
        );
        if (e.key === 'Enter' || e.key === ' ') {
          if (isInteractiveChild) return;
          e.preventDefault();
          triggerOpenDetail();
        }
        if (e.key.toLowerCase() === 'i' && !e.ctrlKey && !e.metaKey && !e.altKey) {
          if (targetEl?.closest('input, select, textarea')) return;
          e.preventDefault();
          triggerOpenDetail();
        }
        if (e.key === 'F2' && !e.ctrlKey && !e.metaKey && !e.altKey && canInlineEdit) {
          if (targetEl?.closest('input, select, textarea')) return;
          e.preventDefault();
          startTitleEdit();
        }
        if (e.key === 's' && !e.ctrlKey && !e.metaKey && !e.altKey && canInlineEdit) {
          if (targetEl?.closest('input, select, textarea')) return;
          e.preventDefault();
          toggleMenu('status');
        }
        // Alt+Arrow: move row up/down in the custom order
        if (e.altKey && (e.key === 'ArrowDown' || e.key === 'ArrowUp') && onReorder) {
          e.preventDefault();
          const rowEl = e.currentTarget;
          let sibling = (
            e.key === 'ArrowDown' ? rowEl.nextElementSibling : rowEl.previousElementSibling
          ) as HTMLElement | null;
          // Moving a parent down/up steps over a sibling's expanded children
          while (e.key === 'ArrowDown' && sibling && Number(sibling.dataset['taskDepth'] ?? 0) > effectiveDepth) {
            sibling = sibling.nextElementSibling as HTMLElement | null;
          }
          while (e.key === 'ArrowUp' && sibling && Number(sibling.dataset['taskDepth'] ?? 0) > effectiveDepth) {
            sibling = sibling.previousElementSibling as HTMLElement | null;
          }
          if (sibling?.hasAttribute('data-project-group')) return;
          const siblingKey = sibling?.dataset['rowKey'] || sibling?.dataset['taskUuid'];
          if (siblingKey) {
            onReorder(item.rowKey, siblingKey, e.key === 'ArrowDown');
            requestAnimationFrame(() => {
              rowEl.focus();
            });
          }
          return;
        }
        // Arrow key navigation between rows
        if (e.key === 'ArrowDown') {
          e.preventDefault();
          const next = e.currentTarget.nextElementSibling as HTMLElement | null;
          next?.focus();
        }
        if (e.key === 'ArrowUp') {
          e.preventDefault();
          const prev = e.currentTarget.previousElementSibling as HTMLElement | null;
          prev?.focus();
        }
      }}
    >
      {visibleColumns.map((key, i) => {
        const stickyLeft = stickyOffsets?.[key];
        const isSticky = stickyLeft !== undefined;
        const isLastFrozen = key === lastFrozenColumn;
        const isFirstCol = i === 0;

        return (
          <td
            key={key}
            data-column-key={key}
            data-frozen={isSticky ? 'true' : undefined}
            className={`border-b border-r border-border-primary align-middle overflow-hidden gantt-sticky-cell ${
              key === 'task' ? 'px-[18px]' : 'px-3'
            } ${isSticky ? 'sticky z-[6]' : ''} ${
              isFirstCol
                ? `border-l-2 ${isHighlighted ? 'border-l-accent' : item.isExternal ? 'border-l-accent/45' : 'border-l-transparent'} group-hover:border-l-accent group-focus-within:border-l-accent`
                : ''
            } ${isLastFrozen ? 'border-r-border-secondary shadow-[2px_0_4px_-1px_rgba(0,0,0,0.2)]' : ''}`}
            style={{
              width: colWidths[key],
              minWidth: Math.min(getColumnDef(key).minWidth, colWidths[key]),
              maxWidth: colWidths[key],
              left: isSticky ? stickyLeft : undefined,
              height: ROW_HEIGHT,
            }}
          >
            {renderCell(key)}
          </td>
        );
      })}
      {/* Chart */}
      <td className="p-0 relative border-b border-border-primary align-middle" style={{ height: ROW_HEIGHT }}>
        <div className="relative h-full flex items-center" style={{ width: totalDays * dayWidth }}>
          {/* Background grid — CSS gradients at day/week scale, plus today cell and days-off spans */}
          <div data-timeline-background className="absolute inset-0 cursor-grab" style={timelineBackgroundStyle}>
            {showTodayCell && (
              <div
                data-today-cell="true"
                className="absolute top-0 bottom-0 border-r border-border-primary/30 bg-accent/[0.08] pointer-events-none"
                style={{ left: todayOffset * dayWidth, width: dayWidth }}
              />
            )}
            {nonWorkSpans.map((span) => {
              const entry = daysOff?.find((e) => e.id === span.id);
              return (
                <div
                  key={span.id}
                  data-day-off={span.label}
                  data-day-off-scope={span.scope}
                  className={`absolute top-0 bottom-0 ${span.scope === 'person' ? 'nonwork-person' : 'nonwork-company'}`}
                  style={{ left: span.offset * dayWidth, width: span.days * dayWidth }}
                  title={
                    span.scope === 'person'
                      ? `${span.label} · ${item.assignee} out${entry ? ` · ${formatDayOffRange(entry)}` : ''}`
                      : `${span.label}${entry ? ` · ${formatDayOffRange(entry)}` : ''}`
                  }
                />
              );
            })}
          </div>

          {/* Today marker at week/month scale (cells are too coarse to highlight) */}
          {showTodayLine && (
            <div
              data-today-line
              className="absolute top-0 bottom-0 w-px bg-accent/50 pointer-events-none z-[1]"
              style={{ left: todayOffset * dayWidth + dayWidth / 2 }}
            />
          )}

          {/* Bar wrapper — sized to the bar height so the vertical margin pans (no transform, avoiding a z-auto stacking context under DependencyArrows z-[1]) */}
          {dueDate && (
            <div
              className="group/bar absolute pointer-events-none"
              style={{
                top: (ROW_HEIGHT - BAR_HEIGHT) / 2,
                left: displayBarLeft,
                width: Math.max(displayBarWidth, 20) + 20,
                height: BAR_HEIGHT,
              }}
            >
              {/* Main bar */}
              <div
                role="presentation"
                data-task-bar={barAttr}
                data-bar-row-key={item.rowKey}
                data-non-issue-bar={!isIssueRow ? 'true' : undefined}
                data-external-bar={item.isExternal ? 'true' : undefined}
                data-highlighted={isHighlighted ? 'true' : undefined}
                data-connect-cycle={connectHighlight === 'cycle' ? 'true' : undefined}
                className={`gantt-bar pointer-events-auto absolute rounded-[4px] top-0 flex items-center ${barIsNarrow ? 'justify-center' : 'justify-start pl-2.5'} text-[10.5px] font-semibold text-white/95 z-[2] min-w-[20px] transition-[filter,box-shadow,opacity] duration-150 hover:brightness-115 ${
                  connectHighlight === 'cycle'
                    ? 'ring-2 ring-urgent ring-offset-1 ring-offset-bg-card brightness-105 shadow-lg'
                    : connectHighlight === 'valid' || isHighlighted
                      ? 'ring-2 ring-accent ring-offset-1 ring-offset-bg-card brightness-110 shadow-lg'
                      : isConnecting
                        ? 'ring-2 ring-accent/40 ring-offset-1 ring-offset-transparent'
                        : ''
                } ${scheduleStateClass(barState)} ${
                  isRowDragging
                    ? 'opacity-40'
                    : isAnyDrag
                      ? '!transition-none opacity-80'
                      : isDone
                        ? 'opacity-65 group-hover/row:opacity-100 group-focus-within/row:opacity-100'
                        : item.isExternal && isExternalReadOnly
                          ? 'opacity-80 hover:opacity-95'
                          : item.isDueImplicit
                            ? 'opacity-75'
                            : ''
                } ${canDragDue || canDragStart ? (isMoving ? 'cursor-grabbing' : 'cursor-grab') : 'cursor-pointer'}`}
                style={{
                  left: 0,
                  width: displayBarWidth,
                  height: BAR_HEIGHT,
                  overflow: 'hidden',
                  outline: item.isExternal
                    ? '1.5px dashed rgba(255,255,255,0.6)'
                    : item.isDueImplicit
                      ? '1.5px dashed rgba(255,255,255,0.45)'
                      : undefined,
                  outlineOffset: item.isExternal || item.isDueImplicit ? '-3px' : undefined,
                }}
                onClick={() => {
                  const wasDrag = didDragRef.current;
                  didDragRef.current = false;
                  if (!wasDrag || (!canDragDue && !canDragStart)) {
                    triggerOpenDetail();
                  }
                }}
                onMouseDown={canDragDue || canDragStart ? handleMoveStart : undefined}
              >
                {/* Left drag handle (start date — works for setting new or editing existing) */}
                {canDragStart && (
                  <div
                    role="presentation"
                    data-resize-edge="start"
                    className="absolute left-0 top-0 bottom-0 w-[6px] cursor-col-resize z-[3] hover:bg-white/20 rounded-l-[4px]"
                    onMouseDown={handleStartDragStart}
                    onClick={(e) => {
                      e.stopPropagation();
                    }}
                  />
                )}
                {progressWidth && (
                  <div
                    className="absolute left-0 top-0 bottom-0 rounded-[4px] opacity-30 bg-white"
                    style={{ width: progressWidth }}
                  />
                )}
                {/* Label inside bar — title at rest, drag feedback when dragging */}
                {!barIsNarrow && (
                  <span
                    className="relative z-[1] whitespace-nowrap tracking-[0.01em] overflow-hidden text-ellipsis max-w-full pr-2 inline-flex items-center gap-1"
                    style={{ textShadow: '0 1px 3px rgba(0,0,0,0.3)' }}
                    title={
                      isAnyDrag
                        ? undefined
                        : item.isExternal
                          ? `${item.projectName || 'External'}: ${item.title}`
                          : item.title
                    }
                  >
                    {item.isExternal && isExternalReadOnly && !isAnyDrag && (
                      <svg
                        width="9"
                        height="9"
                        viewBox="0 0 24 24"
                        fill="none"
                        stroke="currentColor"
                        strokeWidth="1.5"
                        strokeLinecap="round"
                        strokeLinejoin="round"
                        className="shrink-0 opacity-85"
                        aria-hidden="true"
                      >
                        <rect x="3" y="11" width="18" height="11" rx="2" ry="2" />
                        <path d="M7 11V7a5 5 0 0110 0v4" />
                      </svg>
                    )}
                    <span className="truncate">{isAnyDrag ? barLabel : isDone ? '✓ Done' : item.title}</span>
                  </span>
                )}

                {canDragDue && (
                  <div
                    role="presentation"
                    data-resize-edge="due"
                    className="absolute right-0 top-0 bottom-0 w-[6px] cursor-col-resize z-[3] hover:bg-white/20 rounded-r-[4px]"
                    onMouseDown={handleDragStart}
                    onClick={(e) => {
                      e.stopPropagation();
                    }}
                  />
                )}
              </div>

              {/* Bi-directional connection dots — outside bar div to avoid overflow:hidden clipping (issues only) */}
              {canConnect && !isDone && !isAnyDrag && (
                <>
                  <InfoTooltip
                    content="Drag onto another task bar to mark it as blocking this issue in Linear."
                    placement="top"
                    disabled={isConnecting || isAnyDrag}
                  >
                    {({ onMouseDown: tipMouseDown, ...tipProps }) => (
                      <div
                        role="button"
                        tabIndex={-1}
                        data-connect-dot="blockedBy"
                        aria-label="Add blocker (drag to another task)"
                        {...tipProps}
                        className="absolute w-[18px] h-[24px] flex items-center justify-center pointer-events-auto cursor-crosshair z-[4] top-1/2 -translate-y-1/2 transition-opacity opacity-0 group-hover/row:opacity-100 group-hover/bar:opacity-100 hover:!opacity-100"
                        style={{ left: -16 }}
                        onMouseDown={(e) => {
                          tipMouseDown();
                          e.preventDefault();
                          e.stopPropagation();
                          onConnectStart?.(item.id, 'blockedBy', e);
                        }}
                        onClick={(e) => {
                          e.stopPropagation();
                        }}
                        onKeyDown={(e) => {
                          if (e.key === 'Enter' || e.key === ' ') e.stopPropagation();
                        }}
                      >
                        <span className="w-[10px] h-[10px] rounded-full bg-accent border-2 border-bg-card shadow-sm transition-transform hover:scale-125" />
                      </div>
                    )}
                  </InfoTooltip>
                  <InfoTooltip
                    content="Drag onto another task bar to mark this issue as blocking it in Linear."
                    placement="top"
                    disabled={isConnecting || isAnyDrag}
                  >
                    {({ onMouseDown: tipMouseDown, ...tipProps }) => (
                      <div
                        role="button"
                        tabIndex={-1}
                        data-connect-dot="blocks"
                        aria-label="Add blocked task (drag to another task)"
                        {...tipProps}
                        className="absolute w-[18px] h-[24px] flex items-center justify-center pointer-events-auto cursor-crosshair z-[4] top-1/2 -translate-y-1/2 transition-opacity opacity-0 group-hover/row:opacity-100 group-hover/bar:opacity-100 hover:!opacity-100"
                        style={{ left: Math.max(displayBarWidth, 20) + 4 }}
                        onMouseDown={(e) => {
                          tipMouseDown();
                          e.preventDefault();
                          e.stopPropagation();
                          onConnectStart?.(item.id, 'blocks', e);
                        }}
                        onClick={(e) => {
                          e.stopPropagation();
                        }}
                        onKeyDown={(e) => {
                          if (e.key === 'Enter' || e.key === ' ') e.stopPropagation();
                        }}
                      >
                        <span className="w-[10px] h-[10px] rounded-full bg-accent border-2 border-bg-card shadow-sm transition-transform hover:scale-125" />
                      </div>
                    )}
                  </InfoTooltip>
                </>
              )}
            </div>
          )}

          {/* Floating label for narrow bars — positioned to the right of the visual bar (min 20px) */}
          {dueDate && barIsNarrow && !isAnyDrag && (
            <span
              className={`absolute top-1/2 -translate-y-1/2 z-[3] text-[10px] font-semibold whitespace-nowrap pointer-events-none bg-bg-card/95 border border-border-primary/70 rounded px-1.5${
                canConnect && !isDone ? ' transition-transform duration-150 group-hover/row:translate-x-[14px]' : ''
              }`}
              style={{
                left: displayBarLeft + Math.max(displayBarWidth, 20) + 6,
                color: isDone ? 'var(--color-success)' : overdue ? 'var(--color-urgent)' : 'var(--color-text-muted)',
              }}
            >
              {barLabel}
            </span>
          )}

          {/* Inline project milestone diamonds (project rows only, when enabled) */}
          {inlineMilestones.map((m) => {
            const allowDrag = Boolean(onMilestoneMouseDown) && !isExternalReadOnly;
            const isDraggingMilestone = activeMilestoneDrag?.id === m.id;
            const dragDelta = isDraggingMilestone ? activeMilestoneDrag.delta : 0;
            const lane = inlineMilestoneLanes.get(m.id) ?? 0;
            const x = m.dayOffset * dayWidth + dayWidth / 2 + dragDelta;
            const anchorDate = m.effectiveTargetDate;
            const dragDays = isDraggingMilestone ? Math.round(dragDelta / dayWidth) : 0;
            const dragDateLabel =
              isDraggingMilestone && dragDays !== 0 && anchorDate
                ? (() => {
                    const nd = addDays(new Date(anchorDate + 'T00:00:00'), dragDays);
                    return formatCompactDateObj(nd);
                  })()
                : null;
            const labelText = dragDateLabel ?? m.name;
            const width = estimateMilestoneWidth(labelText);
            const flipLeft = isMilestoneLabelFlipped(x, totalDays * dayWidth, width);
            const dateDisplay = m.isTargetImplicit ? `~${m.effectiveTargetDate} (estimated)` : m.effectiveTargetDate;
            const tooltip = allowDrag
              ? `${m.name} — ${dateDisplay} · drag to reschedule, click for details`
              : `${m.name} — ${dateDisplay}`;
            return (
              <div
                key={m.id}
                className="absolute pointer-events-none select-none"
                style={{
                  left: x,
                  top: inlineMilestoneLanes.size > 1 ? (lane === 0 ? 3 : 23) : '50%',
                  transform: inlineMilestoneLanes.size > 1 ? undefined : 'translateY(-50%)',
                  height: 18,
                  zIndex: isDraggingMilestone ? 10 : 4,
                }}
              >
                <div
                  data-milestone-diamond={m.id}
                  data-inline-milestone={m.id}
                  data-milestone-implicit={m.isTargetImplicit ? 'true' : undefined}
                  role="button"
                  tabIndex={0}
                  className={`pointer-events-auto absolute left-0 top-1/2 -translate-x-1/2 -translate-y-1/2 w-5 h-5 flex items-center justify-center outline-none focus-visible:ring-2 focus-visible:ring-accent rounded ${
                    allowDrag ? 'cursor-grab active:cursor-grabbing' : 'cursor-pointer'
                  }`}
                  title={tooltip}
                  aria-label={
                    allowDrag
                      ? `${m.name}, milestone target date ${dateDisplay}. Use Left/Right arrow keys or drag to reschedule, Enter for details.`
                      : `${m.name}, milestone target date ${dateDisplay}`
                  }
                  onMouseDown={(e) => {
                    e.stopPropagation();
                    milestoneDragTrackRef.current = { startX: e.clientX, didDrag: false };
                    onMilestoneMouseDown?.(e, m, allowDrag);
                  }}
                  onMouseMove={(e) => {
                    if (
                      milestoneDragTrackRef.current &&
                      Math.abs(e.clientX - milestoneDragTrackRef.current.startX) > 3
                    ) {
                      milestoneDragTrackRef.current.didDrag = true;
                    }
                  }}
                  onClick={(e) => {
                    e.stopPropagation();
                    const wasDrag = milestoneDragTrackRef.current?.didDrag ?? false;
                    milestoneDragTrackRef.current = null;
                    if (!wasDrag && !onMilestoneMouseDown) onMilestoneClick?.(m);
                  }}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter' || e.key === ' ') {
                      e.preventDefault();
                      e.stopPropagation();
                      onMilestoneClick?.(m);
                    } else if (
                      allowDrag &&
                      onMilestoneKeyReschedule &&
                      (e.key === 'ArrowLeft' || e.key === 'ArrowRight')
                    ) {
                      e.preventDefault();
                      e.stopPropagation();
                      onMilestoneKeyReschedule(m, e.key === 'ArrowRight' ? 1 : -1);
                    }
                  }}
                >
                  <span
                    className={`w-2.5 h-2.5 rotate-45 rounded-[2px] transition-transform ${
                      isDraggingMilestone
                        ? 'bg-accent border-2 border-accent scale-125 shadow-md'
                        : m.isTargetImplicit
                          ? 'bg-milestone/40 border border-dashed border-milestone opacity-80 hover:scale-125'
                          : 'bg-milestone border border-milestone-border shadow-sm hover:scale-125'
                    }`}
                  />
                </div>
                {(dragDateLabel || inlineMilestoneLanes.size > 0) && (
                  <span
                    className={`pointer-events-none absolute top-1/2 -translate-y-1/2 whitespace-nowrap text-[10px] max-w-[120px] truncate px-1 rounded bg-bg-primary/90 border border-border-primary/40 shadow-sm ${
                      flipLeft ? 'right-[11px] text-right' : 'left-[11px] text-left'
                    } ${isDraggingMilestone ? 'font-bold text-accent' : 'font-medium text-text-primary'}`}
                  >
                    {labelText}
                  </span>
                )}
              </div>
            );
          })}

          {/* Overdue marker — subtle due date indicator within the unified bar */}
        </div>
      </td>
    </tr>
  );
}, areGanttRowPropsEqual);

export default GanttRow;
