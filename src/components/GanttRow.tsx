import { Fragment, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { AssignableUser, InlineEditHandlers, DayOff, Task, TimeScale, WorkflowState } from '@/types';
import type { TaskBaseline } from '@/hooks/usePlanningHistory';
import { getColumnDef, type ColumnKey, type ColumnWidths } from '@/utils/scheduleColumns';
import { Avatar } from '@/utils/avatar';
import { isSafeUrl } from '@/utils/url';
import { BAR_HEIGHT, CELL_HIT_PAD, computeTaskIndent, ROW_HEIGHT } from '@/utils/ganttLayout';
import { priorityBadgeClasses, priorityClass, statusDotColorFor } from '@/utils/colors';
import {
  addWorkdaysInclusive,
  buildTimeCells,
  computeBarDayRange,
  countWorkdaysInclusive,
  daysBetween,
  formatDate,
  formatIsoDate,
  isWeekend,
  MAX_DURATION_WORKDAYS,
  moveTaskDatesPreservingWorkdays,
} from '@/utils/date';
import { buildNonWorkSpans, calendarFor, formatDayOffRange } from '@/utils/daysOff';
import { scheduleState, scheduleStateClass } from '@/utils/scheduleState';
import { isTaskDone } from '@/utils/tasks';
import { findWorkflowStateForTask, sortWorkflowStatesForMenu } from '@/utils/workflowStates';
import CellMenu, { type CellMenuOption } from './CellMenu';
import DependencyCellPopover from './DependencyCellPopover';
import { openDetailPanel } from './detailPanelStore';
import DueDatePicker from './DueDatePicker';
import PriorityIcon from './PriorityIcon';
import SingleDatePicker from './SingleDatePicker';
import StatusIcon from './StatusIcon';
import { toastError } from './toastStore';

export interface BgCell {
  days: number;
  isWeekend: boolean;
  isToday: boolean;
}

interface Props {
  task: Task;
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
  /** Enables the status/assignee dropdowns and double-click title rename (never for read-only rows) */
  inlineEdit?: InlineEditHandlers;
  onConnectStart?: (taskId: string, direction: 'blocks' | 'blockedBy', e: React.MouseEvent) => void;
  allKnownTasks?: Task[];
  taskByIdMap?: ReadonlyMap<string, Task>;
  onCreateRelationsByIdentifiers?: (
    anchorTaskId: string,
    direction: 'blockedBy' | 'blocks',
    identifiers: string[],
  ) => Promise<{ added: string[]; failed: Array<{ id: string; reason: string }> }>;
  onRemoveRelation?: (sourceTaskId: string, targetTaskId: string) => Promise<void>;
  isConnecting?: boolean;
  depViolation?: string[]; // list of blocker IDs whose schedule is violated
  baseline?: TaskBaseline;
  onReorder?: (draggedUuid: string, targetUuid: string, placeAfter: boolean) => void;
  isExternalReadOnly?: boolean;
  isHighlighted?: boolean;
  /** Nesting level under parent rows (0 = top level) */
  depth?: number;
  /** Number of sub-issue rows grouped under this task in the schedule */
  childCount?: number;
  /** Reserve the expand/collapse gutter, so rows line up whenever the schedule has any parent */
  showTreeGutter?: boolean;
  collapsed?: boolean;
  /** The chevron is shown but inert — every matching row is revealed while filtering */
  toggleLocked?: boolean;
  onToggleCollapse?: (taskId: string) => void;
  /** Force narrow-viewport layout rules (e.g. mobile 200px Issue column) */
  isNarrow?: boolean;
  /** Days off: shaded on the row and skipped by workday math for this task's assignee */
  daysOff?: DayOff[];
  /** Precomputed timeline grid cells shared across rows */
  bgCells?: BgCell[];
}

const REORDER_MIME = 'application/x-gantt-task';

export default function GanttRow({
  task,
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
  inlineEdit,
  onConnectStart,
  allKnownTasks,
  taskByIdMap,
  onCreateRelationsByIdentifiers,
  onRemoveRelation,
  isConnecting,
  depViolation,
  baseline,
  onReorder,
  isExternalReadOnly = false,
  isHighlighted = false,
  depth = 0,
  childCount = 0,
  showTreeGutter = false,
  collapsed = false,
  toggleLocked = false,
  onToggleCollapse,
  isNarrow: isNarrowProp,
  daysOff,
  bgCells: bgCellsProp,
}: Props) {
  const canDragDue = Boolean(onReschedule) && !isExternalReadOnly;
  const canDragStart = Boolean(onRescheduleStart) && !isExternalReadOnly;
  const canConnect = Boolean(onConnectStart) && !isExternalReadOnly;
  const canInlineEdit = Boolean(inlineEdit) && !isExternalReadOnly;
  const canEditDeps =
    Boolean(inlineEdit && onCreateRelationsByIdentifiers && onRemoveRelation) &&
    !isExternalReadOnly &&
    !task.isExternal;
  const isDone = isTaskDone(task);
  const pCls = priorityClass(task.priorityVal);
  const dueDate = useMemo(() => new Date(task.due + 'T00:00:00'), [task.due]);
  const daysLeft = daysBetween(today, dueDate);
  const overdue = daysLeft < 0;

  const hasStartDate = !!task.startDate;
  const taskStartDate = useMemo(
    () => (task.startDate ? new Date(task.startDate + 'T00:00:00') : null),
    [task.startDate],
  );
  const canEditDuration = canDragDue && Boolean(onReschedule) && hasStartDate;

  // Company-wide days off plus this assignee's own: what a bar move or duration math skips over
  const calendar = useMemo(
    () => (daysOff && daysOff.length > 0 ? calendarFor(daysOff, task.assignee) : undefined),
    [daysOff, task.assignee],
  );
  const workdays = useMemo(
    () => (taskStartDate ? countWorkdaysInclusive(taskStartDate, dueDate, calendar) : null),
    [taskStartDate, dueDate, calendar],
  );
  const depViolationSet = useMemo(
    () => (depViolation && depViolation.length > 0 ? new Set(depViolation) : null),
    [depViolation],
  );

  // What the bar's colour says: how this issue is tracking, not how important it is
  const barState = useMemo(() => scheduleState(task, today), [task, today]);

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

  const isAnyDrag = isDragging || isDraggingStart || isMoving;

  // Inline cell editing: status/assignee/dependency dropdowns (portaled menus), title rename, duration edit
  const [menu, setMenu] = useState<'status' | 'assignee' | 'blockedBy' | 'blocks' | null>(null);
  const [menuErrors, setMenuErrors] = useState<{ status: string; assignee: string }>({ status: '', assignee: '' });
  const menuLoadIdRef = useRef({ status: 0, assignee: 0 });
  const [teamStates, setTeamStates] = useState<WorkflowState[] | null>(null);
  const [teamUsers, setTeamUsers] = useState<AssignableUser[] | null>(null);
  const statusAnchorRef = useRef<HTMLDivElement>(null);
  const issueStatusAnchorRef = useRef<HTMLButtonElement>(null);
  const assigneeAnchorRef = useRef<HTMLDivElement>(null);
  const blockedByAnchorRef = useRef<HTMLDivElement>(null);
  const blocksAnchorRef = useRef<HTMLDivElement>(null);
  const [editingTitle, setEditingTitle] = useState(false);
  const [titleDraft, setTitleDraft] = useState('');
  const titleInputRef = useRef<HTMLInputElement>(null);
  const titleDoneRef = useRef(false);
  const isEditingTitle = editingTitle && canInlineEdit;

  const [editingDuration, setEditingDuration] = useState(false);
  const [durationDraft, setDurationDraft] = useState('');
  const durationInputRef = useRef<HTMLInputElement>(null);
  const durationButtonRef = useRef<HTMLButtonElement>(null);
  const durationDoneRef = useRef(false);
  const pendingDurationFocusRef = useRef(false);
  const isEditingDuration = editingDuration && canEditDuration && !task.isUnscheduledExternal;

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
    if (kind === 'status' && !teamStates) {
      inlineEdit?.loadWorkflowStates(task.teamId).then(setTeamStates).catch(fail('statuses'));
    }
    if (kind === 'assignee' && !teamUsers) {
      inlineEdit?.loadAssignableUsers(task.teamId).then(setTeamUsers).catch(fail('users'));
    }
  };

  const toggleDepMenu = (kind: 'blockedBy' | 'blocks') => {
    if (!canEditDeps) return;
    setMenu((prev) => (prev === kind ? null : kind));
  };

  const statusMenuOptions = useMemo<CellMenuOption[]>(
    () =>
      sortWorkflowStatesForMenu(teamStates ?? []).map((s) => ({
        value: s.id,
        label: s.name,
        icon: <StatusIcon type={s.type} color={statusDotColorFor(s.type)} size={14} />,
      })),
    [teamStates],
  );
  const activeStatusId = teamStates ? (findWorkflowStateForTask(task, teamStates)?.id ?? '') : '';

  const renderStatusMenu = (anchorRef: React.RefObject<HTMLElement | null>) =>
    canInlineEdit && menu === 'status' ? (
      <CellMenu
        anchorRef={anchorRef}
        options={statusMenuOptions}
        value={activeStatusId}
        loading={!teamStates && !menuErrors.status}
        error={menuErrors.status}
        emptyMessage="No workflow states"
        ariaLabel={`Status for ${task.id}`}
        onClose={() => setMenu(null)}
        onSelect={(id) => {
          const state = teamStates?.find((st) => st.id === id);
          if (state) void inlineEdit?.setStatus(task.uuid, state);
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
    task.assigneeId ?? (teamUsers?.find((u) => u.name === task.assignee && task.assignee !== 'Unassigned')?.id || '');

  const startTitleEdit = () => {
    if (!canInlineEdit) return;
    setMenu(null);
    titleDoneRef.current = false;
    setTitleDraft(task.title);
    setEditingTitle(true);
  };

  const finishTitleEdit = (save: boolean) => {
    if (titleDoneRef.current) return;
    titleDoneRef.current = true;
    setEditingTitle(false);
    const next = titleDraft.trim();
    if (save && inlineEdit && next && next !== task.title) void inlineEdit.renameTask(task.uuid, next);
  };

  const startDurationEdit = () => {
    if (!canEditDuration) return;
    setMenu(null);
    durationDoneRef.current = false;
    setDurationDraft(String(workdays ?? ''));
    setEditingDuration(true);
  };

  const finishDurationEdit = (save: boolean, restoreFocus = false) => {
    if (durationDoneRef.current) return;
    durationDoneRef.current = true;
    setEditingDuration(false);
    if (restoreFocus) {
      requestAnimationFrame(() => durationButtonRef.current?.focus());
    }
    if (!save || !canEditDuration || !onReschedule || !taskStartDate) return;
    const raw = durationDraft.trim().replace(/d$/i, '').trim();
    if (!/^\d+$/.test(raw)) return;
    const n = Number(raw);
    if (n < 1) return;
    if (n > MAX_DURATION_WORKDAYS) {
      toastError(`Duration cannot exceed ${MAX_DURATION_WORKDAYS} workdays`);
      return;
    }
    if (n === workdays && !task.isDueImplicit) return;
    const nextDue = formatIsoDate(addWorkdaysInclusive(taskStartDate, n, calendar));
    if (nextDue !== task.due || task.isDueImplicit) {
      void onReschedule(task.uuid, nextDue);
    }
  };

  // Row reorder drag state (HTML5 DnD, initiated from the grip handle only)
  const [rowDragEnabled, setRowDragEnabled] = useState(false);
  const [isRowDragging, setIsRowDragging] = useState(false);
  const [dropPosition, setDropPosition] = useState<'above' | 'below' | null>(null);

  // Bar position — always render verbatim from startDate/today to dueDate (never extend overdue bars to today)
  const { barLeft, barWidth } = computeBarDayRange({
    chartStart,
    today,
    dueDate,
    startDate: taskStartDate,
    isDone,
    dayWidth,
  });

  // Base start date for start-edge drag and whole-bar move
  const barStartBaseDate = useMemo(() => {
    if (taskStartDate) return taskStartDate;
    if (isDone || overdue) return dueDate;
    return today <= dueDate ? today : dueDate;
  }, [taskStartDate, isDone, overdue, dueDate, today]);

  const moveDays = Math.round(moveDelta / dayWidth);
  const movedPreview =
    isMoving && moveDays !== 0 ? moveTaskDatesPreservingWorkdays(barStartBaseDate, dueDate, moveDays, calendar) : null;

  // Apply due date drag (extends/shrinks right edge), start drag (moves left edge), or whole-bar move
  let displayBarWidth = Math.max(barWidth + dragDelta - startDragDelta, dayWidth);
  let displayBarLeft = barLeft + startDragDelta + moveDelta;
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
  const dragDays = Math.round(dragDelta / dayWidth);
  const newDueDate =
    dragDays !== 0
      ? (() => {
          const d = new Date(dueDate);
          d.setDate(d.getDate() + dragDays);
          return d;
        })()
      : null;

  const startDragDays = Math.round(startDragDelta / dayWidth);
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
    barLabel = newDueDate.toLocaleDateString('en-US', { month: 'short', day: 'numeric' });
  } else if (isDraggingStart && newStartDate) {
    barLabel = newStartDate.toLocaleDateString('en-US', { month: 'short', day: 'numeric' });
  } else if (movedPreview) {
    const sLabel = movedPreview.start.toLocaleDateString('en-US', { month: 'short', day: 'numeric' });
    const dLabel = movedPreview.due.toLocaleDateString('en-US', { month: 'short', day: 'numeric' });
    barLabel =
      movedPreview.workdays > 0 ? `${sLabel} → ${dLabel} (${movedPreview.workdays}d)` : `${sLabel} → ${dLabel}`;
  } else if (isMoving && moveDays !== 0) {
    barLabel = `${moveDays > 0 ? '+' : ''}${moveDays}d`;
  } else if (isDone) {
    barLabel = '✓ Done';
  } else if (task.totalChildren > 0) {
    barLabel = `${task.completedChildren}/${task.totalChildren}`;
  } else {
    barLabel = overdue ? `${Math.abs(daysLeft)}d late` : `${daysLeft}d`;
  }

  // When bar is too narrow for text, show label outside. The floor keeps labels
  // outside compressed bars at week/month scale, where dayWidth is only a few px.
  const barIsNarrow = displayBarWidth < Math.max(dayWidth * 1.8, 48);

  // Due date drag (right edge)
  const handleDragStart = useCallback(
    (e: React.MouseEvent) => {
      e.preventDefault();
      e.stopPropagation();
      dragRef.current = { startX: e.clientX };
      setIsDragging(true);

      const onMove = (ev: MouseEvent) => {
        if (!dragRef.current) return;
        setDragDelta(ev.clientX - dragRef.current.startX);
      };

      const onUp = (ev: MouseEvent) => {
        document.removeEventListener('mousemove', onMove);
        document.removeEventListener('mouseup', onUp);

        const delta = dragRef.current ? ev.clientX - dragRef.current.startX : 0;
        const days = Math.round(delta / dayWidth);

        // Reset all drag state BEFORE the mutation to avoid double-applying the delta
        setIsDragging(false);
        dragRef.current = null;
        setDragDelta(0);

        if (onReschedule && days !== 0) {
          const nd = new Date(dueDate);
          nd.setDate(nd.getDate() + days);
          const nextDue = formatIsoDate(nd);
          if (task.startDate && nextDue < task.startDate) return;
          onReschedule(task.uuid, nextDue);
        }
      };

      document.addEventListener('mousemove', onMove);
      document.addEventListener('mouseup', onUp);
    },
    [dayWidth, dueDate, onReschedule, task.uuid, task.startDate],
  );

  // Start date drag (left edge)
  const handleStartDragStart = useCallback(
    (e: React.MouseEvent) => {
      e.preventDefault();
      e.stopPropagation();
      startDragRef.current = { startX: e.clientX };
      setIsDraggingStart(true);

      const onMove = (ev: MouseEvent) => {
        if (!startDragRef.current) return;
        setStartDragDelta(ev.clientX - startDragRef.current.startX);
      };

      const onUp = (ev: MouseEvent) => {
        document.removeEventListener('mousemove', onMove);
        document.removeEventListener('mouseup', onUp);

        const delta = startDragRef.current ? ev.clientX - startDragRef.current.startX : 0;
        const days = Math.round(delta / dayWidth);

        // Reset all drag state BEFORE the mutation
        setIsDraggingStart(false);
        startDragRef.current = null;
        setStartDragDelta(0);

        if (onRescheduleStart && days !== 0) {
          const nd = new Date(barStartBaseDate);
          nd.setDate(nd.getDate() + days);
          const nextStart = formatIsoDate(nd);
          if (task.due && nextStart > task.due) return;
          onRescheduleStart(task.uuid, nextStart);
        }
      };

      document.addEventListener('mousemove', onMove);
      document.addEventListener('mouseup', onUp);
    },
    [dayWidth, barStartBaseDate, onRescheduleStart, task.uuid, task.due],
  );

  // Whole bar move (shift both start and due dates while preserving workday duration)
  const handleMoveStart = useCallback(
    (e: React.MouseEvent) => {
      e.preventDefault();
      e.stopPropagation();
      moveRef.current = { startX: e.clientX };
      didDragRef.current = false;
      setIsMoving(true);

      const onMove = (ev: MouseEvent) => {
        if (!moveRef.current) return;
        const delta = ev.clientX - moveRef.current.startX;
        if (Math.abs(delta) > 3) didDragRef.current = true;
        setMoveDelta(delta);
      };

      const onUp = (ev: MouseEvent) => {
        document.removeEventListener('mousemove', onMove);
        document.removeEventListener('mouseup', onUp);

        const delta = moveRef.current ? ev.clientX - moveRef.current.startX : 0;
        const days = Math.round(delta / dayWidth);

        // Reset all drag state BEFORE mutations
        setIsMoving(false);
        moveRef.current = null;
        setMoveDelta(0);

        if (days !== 0) {
          const moved = moveTaskDatesPreservingWorkdays(barStartBaseDate, dueDate, days, calendar);
          const nextDue = formatIsoDate(moved.due);
          const nextStart = formatIsoDate(moved.start);
          if (onRescheduleRange) {
            if (nextDue !== task.due || nextStart !== task.startDate || task.isDueImplicit) {
              void onRescheduleRange(task.uuid, nextDue, nextStart);
            }
          } else {
            if (onReschedule && nextDue !== task.due) {
              onReschedule(task.uuid, nextDue);
            }
            if (onRescheduleStart && nextStart !== task.startDate) {
              onRescheduleStart(task.uuid, nextStart);
            }
          }
        }
      };

      document.addEventListener('mousemove', onMove);
      document.addEventListener('mouseup', onUp);
    },
    [
      dayWidth,
      dueDate,
      barStartBaseDate,
      calendar,
      onReschedule,
      onRescheduleStart,
      onRescheduleRange,
      task.uuid,
      task.due,
      task.startDate,
      task.isDueImplicit,
    ],
  );

  // Background grid cells (per day/week/month depending on time scale)
  const bgCells = useMemo(
    () =>
      bgCellsProp ??
      buildTimeCells(chartStart, totalDays, timeScale).map((c) => ({
        days: c.days,
        isWeekend: timeScale === 'day' && isWeekend(c.start),
        isToday: timeScale === 'day' && c.start.getTime() === today.getTime(),
      })),
    [bgCellsProp, chartStart, totalDays, timeScale, today],
  );

  // Days off shading: spans positioned over the grid, valid at every zoom level
  const nonWorkSpans = useMemo(
    () => (daysOff ? buildNonWorkSpans(daysOff, task.assignee, chartStart, totalDays) : []),
    [daysOff, task.assignee, chartStart, totalDays],
  );

  // At week/month scale a whole cell spans many days, so mark today with a thin line instead
  const todayOffset = daysBetween(chartStart, today);
  const showTodayLine = timeScale !== 'day' && todayOffset >= 0 && todayOffset < totalDays;

  const progressWidth = task.totalChildren > 0 ? `${task.progress}%` : undefined;
  const statusDotColor = statusDotColorFor(task.statusType);

  // Ghost bar for baseline (planned vs actual) — only show when dates have drifted
  const baselineBar = (() => {
    if (!baseline || isDone) return null;
    const baseStart = baseline.planned_start ? new Date(baseline.planned_start + 'T00:00:00') : null;
    const baseDue = new Date(baseline.planned_due + 'T00:00:00');
    const actualStart = taskStartDate;
    const actualDue = dueDate;
    // Check if dates have changed
    const startChanged = (baseStart?.getTime() ?? null) !== (actualStart?.getTime() ?? null);
    const dueChanged = baseDue.getTime() !== actualDue.getTime();
    if (!startChanged && !dueChanged) return null;
    // Compute ghost bar position
    const ghostStartDate = baseStart || chartStart;
    const ghostLeft = daysBetween(chartStart, ghostStartDate) * dayWidth;
    const ghostEndDay = daysBetween(chartStart, baseDue);
    const ghostStartDay = daysBetween(chartStart, ghostStartDate);
    const ghostWidth = Math.max((ghostEndDay - ghostStartDay + 1) * dayWidth, dayWidth);
    return { left: ghostLeft, width: ghostWidth };
  })();

  const showsColumn = (key: ColumnKey) => visibleColumns.includes(key);

  /** Status dot in the Issue cell when the status column is hidden */
  const renderIssueStatusDot = () => {
    if (!canInlineEdit) {
      return (
        <span
          data-status-bubble={task.id}
          className="w-4 h-4 flex items-center justify-center shrink-0"
          title={task.isExternal ? `${task.status} · ${task.projectName || 'External'} (read-only)` : task.status}
        >
          <StatusIcon type={task.statusType} color={statusDotColor} size={14} />
        </span>
      );
    }
    return (
      <button
        ref={issueStatusAnchorRef}
        type="button"
        data-status-bubble={task.id}
        aria-haspopup="listbox"
        aria-expanded={menu === 'status'}
        aria-label={`Change status, currently ${task.status}`}
        title={`${task.status} — click to change`}
        onClick={(e) => {
          e.stopPropagation();
          toggleMenu('status');
        }}
        onMouseDown={(e) => e.stopPropagation()}
        className="group/status w-5 h-5 -m-0.5 flex items-center justify-center rounded shrink-0 cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent"
      >
        <span className="transition-transform group-hover/status:scale-110 flex items-center justify-center">
          <StatusIcon type={task.statusType} color={statusDotColor} size={14} />
        </span>
      </button>
    );
  };

  const dueColor = isDone
    ? 'var(--color-success)'
    : overdue
      ? 'var(--color-urgent)'
      : daysLeft <= 7
        ? 'var(--color-high)'
        : 'var(--color-text-secondary)';

  const issueIdLink = isSafeUrl(task.url) ? (
    <a
      href={task.url}
      target="_blank"
      rel="noopener noreferrer"
      className="font-mono text-[10px] text-text-muted tracking-[0.03em] hover:text-accent hover:underline shrink-0"
      onClick={(e) => e.stopPropagation()}
    >
      {task.id}
    </a>
  ) : (
    <span className="font-mono text-[10px] text-text-muted tracking-[0.03em] shrink-0">{task.id}</span>
  );

  /** Chevron for parents, an elbow connector for leaf sub-issues, empty space otherwise */
  const treeGutter =
    childCount > 0 ? (
      <button
        type="button"
        data-collapse-toggle={task.id}
        aria-expanded={!collapsed}
        aria-label={`${collapsed ? 'Expand' : 'Collapse'} ${childCount} ${childCount === 1 ? 'sub-issue' : 'sub-issues'} of ${task.id}`}
        title={
          toggleLocked
            ? 'Sub-issues stay expanded while filtering'
            : `${collapsed ? 'Expand' : 'Collapse'} ${childCount} ${childCount === 1 ? 'sub-issue' : 'sub-issues'}`
        }
        disabled={toggleLocked}
        onClick={(e) => {
          e.stopPropagation();
          onToggleCollapse?.(task.id);
        }}
        onMouseDown={(e) => e.stopPropagation()}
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
          style={{ transform: collapsed ? 'rotate(0deg)' : 'rotate(90deg)' }}
          aria-hidden="true"
        >
          <polyline points="9 18 15 12 9 6" />
        </svg>
      </button>
    ) : depth > 0 ? (
      <span
        className="w-[18px] h-[18px] -ml-0.5 shrink-0 flex items-center justify-center text-border-secondary"
        aria-hidden="true"
      >
        <span className="block w-2 h-2 border-l border-b border-current rounded-bl-sm -mt-1.5" />
      </span>
    ) : (
      <span className="w-[18px] shrink-0 -ml-0.5" aria-hidden="true" />
    );

  function renderCell(key: ColumnKey) {
    switch (key) {
      case 'task': {
        const indent = computeTaskIndent(depth, { isNarrow: isNarrowProp, colWidth: colWidths.task });
        return (
          <div className="flex items-center gap-2.5 min-w-0">
            {onReorder && (
              <span
                className={`shrink-0 -ml-2 text-text-muted opacity-0 group-hover:opacity-60 hover:!opacity-100 transition-opacity ${isRowDragging ? 'cursor-grabbing' : 'cursor-grab'}`}
                onMouseDown={() => setRowDragEnabled(true)}
                onMouseUp={() => setRowDragEnabled(false)}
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
              data-task-indent={depth}
            >
              {showTreeGutter && treeGutter}
              <div className="min-w-0 flex-1 flex items-center gap-1.5">
                {/* Dependency violation warning steps aside while renaming to give the input room. */}
                {!isEditingTitle && depViolation && depViolation.length > 0 && (
                  <span
                    className="inline-flex items-center gap-0.5 shrink-0 cursor-help text-high"
                    title={`Starts before ${depViolation.length === 1 ? depViolation[0] + ' is' : depViolation.join(', ') + ' are'} due — dependency may be violated`}
                  >
                    <svg width="10" height="10" viewBox="0 0 16 16" fill="currentColor">
                      <path d="M8.893 1.5c-.183-.31-.52-.5-.887-.5s-.703.19-.886.5L.138 13.499a.98.98 0 00.016 1.001c.184.31.524.5.893.5h13.906c.37 0 .709-.19.893-.5a.98.98 0 00.016-1.001L8.893 1.5zM8 5c.535 0 .954.462.9.995l-.35 3.507a.552.552 0 01-1.1 0L7.1 5.995A.905.905 0 018 5zm.002 6.5a.75.75 0 110 1.5.75.75 0 010-1.5z" />
                    </svg>
                  </span>
                )}
                {isEditingTitle ? (
                  <input
                    ref={titleInputRef}
                    type="text"
                    data-inline-edit="title"
                    aria-label={`Rename ${task.id}`}
                    value={titleDraft}
                    onChange={(e) => setTitleDraft(e.target.value)}
                    onBlur={() => finishTitleEdit(true)}
                    onKeyDown={(e) => {
                      e.stopPropagation();
                      if (e.key === 'Enter') {
                        e.preventDefault();
                        finishTitleEdit(true);
                      } else if (e.key === 'Escape') {
                        e.preventDefault();
                        finishTitleEdit(false);
                      }
                    }}
                    onMouseDown={(e) => e.stopPropagation()}
                    onClick={(e) => e.stopPropagation()}
                    onDoubleClick={(e) => e.stopPropagation()}
                    className="min-w-0 flex-auto -my-0.5 px-1 py-0.5 rounded bg-bg-primary border border-accent text-[13px] font-medium leading-snug text-text-primary outline-none"
                  />
                ) : (
                  <div
                    data-task-title={task.id}
                    className={`min-w-0 flex-auto text-[13px] font-medium leading-snug truncate ${isDone ? 'text-text-secondary line-through opacity-75' : 'text-text-primary'}`}
                    title={task.title}
                    onDoubleClick={
                      canInlineEdit
                        ? (e) => {
                            e.stopPropagation();
                            startTitleEdit();
                          }
                        : undefined
                    }
                  >
                    {task.title}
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
            <div className="flex items-center gap-2 min-w-0" title={task.assignee}>
              <Avatar name={task.assignee} size="sm" />
              <span className="text-[11.5px] text-text-secondary truncate">{task.assignee}</span>
            </div>
          );
        }
        return (
          <div
            ref={assigneeAnchorRef}
            data-assignee-cell={task.id}
            className="flex items-center gap-2 min-w-0 cursor-pointer"
            style={{ paddingBlock: CELL_HIT_PAD, marginBlock: -CELL_HIT_PAD }}
            onMouseDown={(e) => e.stopPropagation()}
            onClick={(e) => {
              e.stopPropagation();
              toggleMenu('assignee');
            }}
            onDoubleClick={(e) => e.stopPropagation()}
          >
            <Avatar name={task.assignee} size="sm" />
            <button
              type="button"
              aria-haspopup="listbox"
              aria-expanded={menu === 'assignee'}
              aria-label={`Change assignee, currently ${task.assignee}`}
              title={`${task.assignee} — click to change`}
              className="text-[11.5px] text-text-secondary truncate min-w-0 text-left cursor-pointer outline-none hover:text-text-primary focus-visible:ring-2 focus-visible:ring-accent rounded"
            >
              {task.assignee}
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
                ariaLabel={`Assignee for ${task.id}`}
                onClose={() => setMenu(null)}
                onSelect={(id) => {
                  const user = id ? (teamUsers?.find((u) => u.id === id) ?? null) : null;
                  if (id && !user) return;
                  void inlineEdit?.setAssignee(task.uuid, user);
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
                data-status-bubble={task.id}
                className="w-4 h-4 flex items-center justify-center shrink-0"
                title={task.isExternal ? `${task.status} · ${task.projectName || 'External'} (read-only)` : task.status}
              >
                <StatusIcon type={task.statusType} color={statusDotColor} size={14} />
              </span>
              <span className="text-[11.5px] text-text-secondary truncate" title={task.status}>
                {task.status}
              </span>
            </div>
          );
        }
        return (
          <div
            ref={statusAnchorRef}
            data-status-cell={task.id}
            className="flex items-center gap-2 min-w-0 cursor-pointer"
            style={{ paddingBlock: CELL_HIT_PAD, marginBlock: -CELL_HIT_PAD }}
            onMouseDown={(e) => e.stopPropagation()}
            onClick={(e) => {
              e.stopPropagation();
              toggleMenu('status');
            }}
            onDoubleClick={(e) => e.stopPropagation()}
          >
            <button
              type="button"
              data-status-bubble={task.id}
              aria-haspopup="listbox"
              aria-expanded={menu === 'status'}
              aria-label={`Change status, currently ${task.status}`}
              title={`${task.status} — click to change`}
              className="group/status flex items-center gap-2 min-w-0 text-left cursor-pointer outline-none focus-visible:ring-2 focus-visible:ring-accent rounded"
            >
              <span className="w-5 h-5 -m-0.5 flex items-center justify-center rounded shrink-0">
                <span className="transition-transform group-hover/status:scale-110 flex items-center justify-center">
                  <StatusIcon type={task.statusType} color={statusDotColor} size={14} />
                </span>
              </span>
              <span className="text-[11.5px] text-text-secondary truncate group-hover/status:text-text-primary">
                {task.status}
              </span>
            </button>
            {renderStatusMenu(statusAnchorRef)}
          </div>
        );

      case 'start': {
        const startTitle = hasStartDate
          ? formatDate(task.startDate!)
          : 'No start date — the bar starts on its due date';
        const startLabel = hasStartDate ? formatDate(task.startDate!) : <span className="text-text-muted">—</span>;
        if (canDragStart && onRescheduleStart) {
          return (
            <SingleDatePicker
              taskId={task.id}
              kind="start"
              value={task.startDate}
              title={startTitle}
              maxDate={task.due}
              onClear={hasStartDate ? () => void onRescheduleStart(task.uuid, null) : undefined}
              onChange={(iso) => {
                if (iso === task.startDate) return;
                if (task.due && iso > task.due) return;
                void onRescheduleStart(task.uuid, iso);
              }}
            >
              {startLabel}
            </SingleDatePicker>
          );
        }
        return (
          <span
            data-start-cell={task.id}
            className="text-[11.5px] font-mono tabular-nums text-text-secondary whitespace-nowrap"
            title={startTitle}
          >
            {startLabel}
          </span>
        );
      }

      case 'due': {
        const dueTitle =
          (hasStartDate ? `${formatDate(task.startDate!)} → ` : '') +
          formatDate(task.due) +
          (task.isDueImplicit ? ' (from project target)' : '') +
          (isDone ? ' · Completed' : overdue ? ` · ${Math.abs(daysLeft)}d late` : ` · ${daysLeft}d left`);
        const dueLabel = task.isDueImplicit ? (
          <span className="italic opacity-75">~{formatDate(task.due)}</span>
        ) : (
          formatDate(task.due)
        );
        if (canDragDue && onReschedule) {
          return (
            <DueDatePicker
              taskId={task.id}
              value={task.due}
              title={dueTitle}
              color={dueColor}
              minDate={task.startDate}
              onChange={(iso) => {
                // Same explicit date is a no-op; an implicit (~) date still needs confirming as explicit
                if (iso === task.due && !task.isDueImplicit) return;
                if (task.startDate && iso < task.startDate) return;
                void onReschedule(task.uuid, iso);
              }}
            >
              {dueLabel}
            </DueDatePicker>
          );
        }
        return (
          <span
            data-due-cell={task.id}
            className="text-[11.5px] font-mono tabular-nums whitespace-nowrap"
            style={{ color: dueColor }}
            title={dueTitle}
          >
            {dueLabel}
          </span>
        );
      }

      case 'duration': {
        if (task.isUnscheduledExternal) {
          return (
            <span data-duration-cell={task.id} className="text-[11.5px] text-text-muted">
              —
            </span>
          );
        }
        if (hasStartDate) {
          const durationTitle = workdays === 1 ? '1 workday' : `${workdays ?? 0} workdays`;
          if (isEditingDuration) {
            return (
              <input
                ref={durationInputRef}
                type="text"
                inputMode="numeric"
                data-inline-edit="duration"
                aria-label={`Duration in workdays for ${task.id}`}
                value={durationDraft}
                onChange={(e) => setDurationDraft(e.target.value)}
                onBlur={() => finishDurationEdit(true, false)}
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
                onMouseDown={(e) => e.stopPropagation()}
                onClick={(e) => e.stopPropagation()}
                onDoubleClick={(e) => e.stopPropagation()}
                className="w-full min-w-0 -my-0.5 px-1 py-0.5 rounded bg-bg-primary border border-accent text-[11.5px] font-mono tabular-nums text-text-primary outline-none"
              />
            );
          }
          if (canEditDuration) {
            return (
              <button
                ref={durationButtonRef}
                type="button"
                data-duration-cell={task.id}
                aria-label={`Edit duration for ${task.id}, currently ${durationTitle}`}
                title={`${durationTitle} — click to edit`}
                onMouseDown={(e) => e.stopPropagation()}
                onClick={(e) => {
                  e.stopPropagation();
                  startDurationEdit();
                }}
                onDoubleClick={(e) => e.stopPropagation()}
                onKeyDown={(e) => {
                  if (e.key === 'Enter' || e.key === ' ') e.stopPropagation();
                }}
                className="-mx-1.5 px-1.5 py-0.5 rounded text-[11.5px] font-mono tabular-nums text-text-secondary whitespace-nowrap bg-transparent border-0 cursor-pointer hover:bg-bg-hover focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent"
              >
                {workdays ?? 0}d
              </button>
            );
          }
          return (
            <span
              data-duration-cell={task.id}
              className="text-[11.5px] font-mono tabular-nums text-text-secondary whitespace-nowrap"
              title={durationTitle}
            >
              {workdays ?? 0}d
            </span>
          );
        }
        if (canDragStart && onRescheduleStart) {
          return (
            <SingleDatePicker
              taskId={task.id}
              kind="start"
              cellAttr="duration"
              value={null}
              title="No start date — click to set start date and calculate duration"
              maxDate={task.due}
              onChange={(iso) => {
                if (task.due && iso > task.due) return;
                pendingDurationFocusRef.current = true;
                void onRescheduleStart(task.uuid, iso);
              }}
            >
              <span className="text-text-muted">—</span>
            </SingleDatePicker>
          );
        }
        return (
          <span
            data-duration-cell={task.id}
            className="text-[11.5px] font-mono tabular-nums text-text-muted whitespace-nowrap"
            title="No start date"
          >
            —
          </span>
        );
      }

      case 'priority':
        return (
          <span
            className={`flex w-fit items-center gap-1.5 text-[11px] font-medium py-[2px] px-2 rounded-[4px] ${priorityBadgeClasses[pCls]}`}
          >
            <PriorityIcon priority={task.priorityVal} size={13} className="shrink-0" />
            <span>{task.priority}</span>
          </span>
        );

      case 'progress':
        return task.totalChildren > 0 ? (
          <div
            className="flex items-center gap-1.5 min-w-0"
            title={`${task.completedChildren} of ${task.totalChildren} subtasks complete`}
          >
            <span className="text-[11px] font-mono tabular-nums text-text-secondary shrink-0">
              {task.completedChildren}/{task.totalChildren}
            </span>
            <span className="h-1 flex-1 min-w-[16px] rounded-full bg-bg-hover overflow-hidden">
              <span className="block h-full rounded-full bg-accent" style={{ width: `${task.progress}%` }} />
            </span>
          </div>
        ) : (
          <span className="text-[11.5px] text-text-muted">—</span>
        );

      case 'blockedBy':
      case 'blocks': {
        const isBlockedBy = key === 'blockedBy';
        const ids = isBlockedBy ? task.blockedBy : task.blocks;
        const anchorRef = isBlockedBy ? blockedByAnchorRef : blocksAnchorRef;
        const cellAttr = isBlockedBy ? { 'data-blocked-by-cell': task.id } : { 'data-blocks-cell': task.id };
        const entries = ids.map((id) => {
          const linked = taskByIdMap?.get(id);
          return linked ? `${id} · ${linked.title}` : id;
        });
        const emptyLabel = isBlockedBy ? 'No blockers' : 'Not blocking any issues';
        const baseTitle = entries.length > 0 ? entries.join('\n') : emptyLabel;
        const depTitle = task.isExternal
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

        return (
          <div
            ref={anchorRef}
            {...cellAttr}
            className="flex items-center min-w-0 cursor-pointer"
            style={{ paddingBlock: CELL_HIT_PAD, marginBlock: -CELL_HIT_PAD }}
            onMouseDown={(e) => e.stopPropagation()}
            onClick={(e) => {
              e.stopPropagation();
              toggleDepMenu(key);
            }}
            onDoubleClick={(e) => e.stopPropagation()}
          >
            <button
              type="button"
              aria-haspopup="listbox"
              aria-expanded={menu === key}
              aria-label={`${isBlockedBy ? 'Edit blockers' : 'Edit blocked issues'} for ${task.id}${ids.length > 0 ? `, currently ${ids.join(', ')}` : ''}`}
              title={depTitle}
              className="min-w-0 w-full text-left truncate cursor-pointer outline-none rounded hover:text-text-primary focus-visible:ring-2 focus-visible:ring-accent"
            >
              {depContent}
            </button>
            {menu === key && (
              <DependencyCellPopover
                task={task}
                direction={key}
                anchorRef={anchorRef}
                allKnownTasks={allKnownTasks ?? []}
                taskByIdMap={taskByIdMap}
                depViolation={depViolation}
                onAddIdentifiers={(identifiers) => onCreateRelationsByIdentifiers!(task.id, key, identifiers)}
                onRemoveRelation={onRemoveRelation!}
                onClose={() => setMenu(null)}
              />
            )}
          </div>
        );
      }

      case 'id':
        return issueIdLink;
    }
  }

  // Reorder drop indicator: box-shadow won't render on <tr>, so paint it on the cells
  const dropIndicatorCls =
    dropPosition === 'above'
      ? '[&>td]:shadow-[inset_0_2px_0_var(--color-accent)]'
      : dropPosition === 'below'
        ? '[&>td]:shadow-[inset_0_-2px_0_var(--color-accent)]'
        : '';

  return (
    <tr
      data-task-id={task.id}
      data-task-uuid={task.uuid}
      data-task-depth={depth}
      data-task-done={isDone ? 'true' : undefined}
      data-external-task={task.isExternal ? 'true' : undefined}
      data-highlighted={isHighlighted ? 'true' : undefined}
      className={`group transition-[background-color,border-color] duration-150 [&>td>*]:transition-opacity [&>td>*]:duration-150 hover:bg-accent/[0.03] ${isHighlighted ? '!bg-accent/[0.08]' : task.isExternal ? 'bg-bg-header/35' : ''} focus-within:bg-accent/[0.04] ${isRowDragging ? '[&>td>*]:opacity-40' : isDone ? '[&>td>*]:opacity-65 hover:[&>td>*]:opacity-100 focus-within:[&>td>*]:opacity-100' : ''} ${dropIndicatorCls}`}
      tabIndex={0}
      role="row"
      aria-label={`${task.id}: ${task.title}${task.isExternal ? `, from ${task.projectName || 'External project'}` : ''}, ${task.priority} priority, due ${formatDate(task.due)}, ${task.status}`}
      draggable={rowDragEnabled}
      onDragStart={(e) => {
        if (!rowDragEnabled) {
          e.preventDefault();
          return;
        }
        e.dataTransfer.setData(REORDER_MIME, task.uuid);
        e.dataTransfer.setData('text/plain', task.uuid);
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
        const draggedUuid = e.dataTransfer.getData(REORDER_MIME);
        if (draggedUuid && draggedUuid !== task.uuid) onReorder(draggedUuid, task.uuid, placeAfter);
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
          if (isSafeUrl(task.url)) window.open(task.url, '_blank', 'noopener,noreferrer');
        }
        if (e.key === 's' && !e.ctrlKey && !e.metaKey && !e.altKey && canInlineEdit) {
          if (targetEl?.closest('input, select, textarea')) return;
          e.preventDefault();
          toggleMenu('status');
        }
        // Alt+Arrow: move row up/down in the custom order
        if (e.altKey && (e.key === 'ArrowDown' || e.key === 'ArrowUp') && onReorder) {
          e.preventDefault();
          const row = e.currentTarget as HTMLElement;
          let sibling = (
            e.key === 'ArrowDown' ? row.nextElementSibling : row.previousElementSibling
          ) as HTMLElement | null;
          // Moving a parent down steps over its own sub-issues, which travel with it
          while (e.key === 'ArrowDown' && sibling && Number(sibling.dataset.taskDepth ?? 0) > depth) {
            sibling = sibling.nextElementSibling as HTMLElement | null;
          }
          if (sibling?.hasAttribute('data-project-group')) return;
          const siblingUuid = sibling?.dataset.taskUuid;
          if (siblingUuid) {
            onReorder(task.uuid, siblingUuid, e.key === 'ArrowDown');
            requestAnimationFrame(() => row.focus());
          }
          return;
        }
        // Arrow key navigation between rows
        if (e.key === 'ArrowDown') {
          e.preventDefault();
          const next = (e.currentTarget as HTMLElement).nextElementSibling as HTMLElement;
          next?.focus();
        }
        if (e.key === 'ArrowUp') {
          e.preventDefault();
          const prev = (e.currentTarget as HTMLElement).previousElementSibling as HTMLElement;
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
                ? `border-l-2 ${isHighlighted ? 'border-l-accent' : task.isExternal ? 'border-l-accent/45' : 'border-l-transparent'} group-hover:border-l-accent group-focus-within:border-l-accent`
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
          {/* Background grid — also the drag surface for panning the timeline */}
          <div data-timeline-background className="absolute inset-0 flex cursor-grab">
            {bgCells.map((d, i) => (
              <div
                key={i}
                data-today-cell={d.isToday ? 'true' : undefined}
                className={`shrink-0 h-full border-r border-border-primary/30 ${d.isToday ? 'bg-accent/[0.08]' : d.isWeekend ? 'bg-bg-hover/30' : ''}`}
                style={{ width: d.days * dayWidth }}
              />
            ))}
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
                      ? `${span.label} · ${task.assignee} out${entry ? ` · ${formatDayOffRange(entry)}` : ''}`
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

          {/* Ghost bar — baseline (original plan) overlay, rendered above main bar */}
          {baselineBar && (
            <div
              data-baseline-bar={task.id}
              className="baseline-ghost-bar absolute rounded-[4px] top-1/2 -translate-y-1/2 z-[3] pointer-events-none"
              style={{
                height: BAR_HEIGHT,
                left: baselineBar.left,
                width: baselineBar.width,
              }}
              title={`Originally planned: ${baseline?.planned_start || '(no start)'} → ${baseline?.planned_due}`}
            />
          )}

          {/* Bar wrapper — sized to the bar height so the vertical margin pans (no transform, avoiding a z-auto stacking context under DependencyArrows z-[1]) */}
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
              data-task-bar={task.id}
              data-external-bar={task.isExternal ? 'true' : undefined}
              data-highlighted={isHighlighted ? 'true' : undefined}
              className={`gantt-bar pointer-events-auto absolute rounded-[4px] top-0 flex items-center ${barIsNarrow ? 'justify-center' : 'justify-start pl-2.5'} text-[10.5px] font-semibold text-white/95 z-[2] min-w-[20px] transition-[filter,box-shadow] duration-150 hover:brightness-115 ${isHighlighted ? 'ring-2 ring-accent ring-offset-1 ring-offset-bg-card brightness-110 shadow-lg' : isConnecting ? 'ring-2 ring-accent/40 ring-offset-1 ring-offset-transparent' : ''} ${scheduleStateClass(barState)} ${isAnyDrag ? '!transition-none opacity-80' : ''} ${task.isExternal && isExternalReadOnly ? 'opacity-80 hover:opacity-95' : task.isDueImplicit ? 'opacity-75' : ''} ${canDragDue || canDragStart ? (isMoving ? 'cursor-grabbing' : 'cursor-grab') : 'cursor-pointer'}`}
              style={{
                left: 0,
                width: displayBarWidth,
                height: BAR_HEIGHT,
                overflow: 'hidden',
                outline: task.isExternal
                  ? '1.5px dashed rgba(255,255,255,0.6)'
                  : task.isDueImplicit
                    ? '1.5px dashed rgba(255,255,255,0.45)'
                    : undefined,
                outlineOffset: task.isExternal || task.isDueImplicit ? '-3px' : undefined,
              }}
              onClick={() => {
                const wasDrag = didDragRef.current;
                didDragRef.current = false;
                if (!wasDrag || (!canDragDue && !canDragStart)) openDetailPanel(task);
              }}
              onMouseDown={canDragDue || canDragStart ? handleMoveStart : undefined}
            >
              {/* Left drag handle (start date — works for setting new or editing existing) */}
              {canDragStart && (
                <div
                  className="absolute left-0 top-0 bottom-0 w-[6px] cursor-col-resize z-[3] hover:bg-white/20 rounded-l-[4px]"
                  onMouseDown={handleStartDragStart}
                  onClick={(e) => e.stopPropagation()}
                />
              )}
              {progressWidth && (
                <div
                  className="absolute left-0 top-0 bottom-0 rounded-[4px] opacity-30 bg-white"
                  style={{ width: progressWidth }}
                />
              )}
              {/* Label inside bar — task title at rest, drag feedback when dragging */}
              {!barIsNarrow && (
                <span
                  className="relative z-[1] whitespace-nowrap tracking-[0.01em] overflow-hidden text-ellipsis max-w-full pr-2 inline-flex items-center gap-1"
                  style={{ textShadow: '0 1px 3px rgba(0,0,0,0.3)' }}
                  title={
                    isAnyDrag
                      ? undefined
                      : task.isExternal
                        ? `${task.projectName || 'External'}: ${task.title}`
                        : task.title
                  }
                >
                  {task.isExternal && isExternalReadOnly && !isAnyDrag && (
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
                  <span className="truncate">{isAnyDrag ? barLabel : isDone ? '✓ Done' : task.title}</span>
                </span>
              )}

              {canDragDue && (
                <div
                  className="absolute right-0 top-0 bottom-0 w-[6px] cursor-col-resize z-[3] hover:bg-white/20 rounded-r-[4px]"
                  onMouseDown={handleDragStart}
                  onClick={(e) => e.stopPropagation()}
                />
              )}
            </div>

            {/* Bi-directional connection dots — outside bar div to avoid overflow:hidden clipping */}
            {canConnect && !isDone && !isAnyDrag && (
              <>
                <div
                  data-connect-dot="blockedBy"
                  aria-label="Add blocker (drag to another task)"
                  title="Add blocker (drag to another task)"
                  className={`absolute w-[18px] h-[24px] flex items-center justify-center pointer-events-auto cursor-crosshair z-[4] top-1/2 -translate-y-1/2 transition-opacity ${
                    task.blockedBy.length > 0 ? 'opacity-55' : 'opacity-0'
                  } group-hover:opacity-100 group-hover/bar:opacity-100 hover:!opacity-100`}
                  style={{ left: -16 }}
                  onMouseDown={(e) => {
                    e.preventDefault();
                    e.stopPropagation();
                    onConnectStart?.(task.id, 'blockedBy', e);
                  }}
                  onClick={(e) => e.stopPropagation()}
                >
                  <span className="w-[10px] h-[10px] rounded-full bg-accent border-2 border-bg-card shadow-sm transition-transform hover:scale-125" />
                </div>
                <div
                  data-connect-dot="blocks"
                  aria-label="Add blocked task (drag to another task)"
                  title="Add blocked task (drag to another task)"
                  className={`absolute w-[18px] h-[24px] flex items-center justify-center pointer-events-auto cursor-crosshair z-[4] top-1/2 -translate-y-1/2 transition-opacity ${
                    task.blocks.length > 0 ? 'opacity-55' : 'opacity-0'
                  } group-hover:opacity-100 group-hover/bar:opacity-100 hover:!opacity-100`}
                  style={{ left: Math.max(displayBarWidth, 20) + 4 }}
                  onMouseDown={(e) => {
                    e.preventDefault();
                    e.stopPropagation();
                    onConnectStart?.(task.id, 'blocks', e);
                  }}
                  onClick={(e) => e.stopPropagation()}
                >
                  <span className="w-[10px] h-[10px] rounded-full bg-accent border-2 border-bg-card shadow-sm transition-transform hover:scale-125" />
                </div>
              </>
            )}
          </div>

          {/* Floating label for narrow bars — positioned to the right of the visual bar (min 20px) */}
          {barIsNarrow && !isAnyDrag && (
            <span
              className={`absolute top-1/2 -translate-y-1/2 z-[3] text-[10px] font-semibold whitespace-nowrap pointer-events-none${
                canConnect && !isDone && task.blocks.length === 0
                  ? ' transition-transform duration-150 group-hover:translate-x-[14px]'
                  : ''
              }`}
              style={{
                left:
                  displayBarLeft +
                  Math.max(displayBarWidth, 20) +
                  (canConnect && !isDone && task.blocks.length > 0 ? 20 : 6),
                color: isDone ? 'var(--color-success)' : overdue ? 'var(--color-urgent)' : 'var(--color-text-muted)',
              }}
            >
              {barLabel}
            </span>
          )}

          {/* Overdue marker — subtle due date indicator within the unified bar */}
        </div>
      </td>
    </tr>
  );
}
