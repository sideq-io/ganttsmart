import { describe, expect, it, vi } from 'vitest';
import type { GanttRowItem, Task } from '@/types';
import { DEFAULT_COLUMN_WIDTHS, DEFAULT_VISIBLE_COLUMNS, type ColumnKey } from '@/utils/scheduleColumns';
import type { GanttRowProps } from './GanttRow';
import { areGanttRowPropsEqual } from './ganttRowCompare';

type PropHandling = 'unconditional' | 'conditional' | 'ignored';

/**
 * Compile-time exhaustive contract for `GanttRowProps`.
 * Adding or removing a prop on `GanttRow` forces a compile error here until its memoization
 * classification is explicitly recorded. Waves 5A/5B may lower `BASELINE_PROP_COUNT`; nothing may raise it.
 */
const BASELINE_PROP_COUNT = 47;

const GANTT_ROW_PROP_CONTRACT = {
  row: 'unconditional',
  chartStart: 'unconditional',
  totalDays: 'unconditional',
  today: 'unconditional',
  dayWidth: 'unconditional',
  timeScale: 'unconditional',
  visibleColumns: 'unconditional',
  colWidths: 'unconditional',
  stickyOffsets: 'unconditional',
  lastFrozenColumn: 'unconditional',
  onReschedule: 'unconditional',
  onRescheduleStart: 'unconditional',
  onRescheduleRange: 'unconditional',
  onRescheduleRow: 'unconditional',
  onRescheduleStartRow: 'unconditional',
  onRescheduleRangeRow: 'unconditional',
  inlineEdit: 'unconditional',
  rowInlineEdit: 'unconditional',
  onOpenDetail: 'unconditional',
  showInlineMilestones: 'unconditional',
  onMilestoneMouseDown: 'unconditional',
  onMilestoneClick: 'unconditional',
  onMilestoneKeyReschedule: 'unconditional',
  activeMilestoneDrag: 'unconditional',
  multiYear: 'unconditional',
  onConnectStart: 'unconditional',
  allKnownTasks: 'conditional',
  getAllKnownTasks: 'conditional',
  projectTasks: 'conditional',
  taskByIdMap: 'conditional',
  getTaskByIdMap: 'conditional',
  onCreateRelationsByIdentifiers: 'unconditional',
  onRemoveRelation: 'unconditional',
  isConnecting: 'unconditional',
  depViolation: 'unconditional',
  onReorder: 'unconditional',
  isExternalReadOnly: 'unconditional',
  isHighlighted: 'unconditional',
  connectHighlight: 'unconditional',
  depth: 'unconditional',
  childCount: 'unconditional',
  showTreeGutter: 'unconditional',
  collapsed: 'unconditional',
  toggleLocked: 'unconditional',
  onToggleCollapse: 'unconditional',
  daysOff: 'unconditional',
  onBarDrag: 'unconditional',
} as const satisfies Record<keyof GanttRowProps, PropHandling>;

function makeTask(overrides: Partial<Task> = {}): Task {
  return {
    id: 'ENG-1',
    uuid: 'uuid-1',
    title: 'Sample Task',
    description: '',
    due: '2026-05-15',
    startDate: '2026-05-05',
    priorityVal: 2,
    priority: 'High',
    status: 'Todo',
    statusType: 'unstarted',
    assignee: 'Alice',
    url: 'https://linear.app/test/issue/ENG-1',
    teamId: 'team-1',
    blocks: [],
    blockedBy: [],
    progress: 0,
    totalChildren: 0,
    completedChildren: 0,
    ...overrides,
  };
}

function makeRow(overrides: Partial<GanttRowItem> = {}): GanttRowItem {
  return {
    rowKey: 'ENG-1',
    kind: 'issue',
    id: 'ENG-1',
    uuid: 'uuid-1',
    title: 'Sample Task',
    description: '',
    startDate: '2026-05-05',
    due: '2026-05-15',
    status: 'Todo',
    statusType: 'unstarted',
    priorityVal: 2,
    priority: 'High',
    assignee: 'Alice',
    assigneeId: 'u-1',
    url: 'https://linear.app/test/issue/ENG-1',
    depth: 0,
    childCount: 0,
    isExpandable: false,
    isExpanded: true,
    progress: 0,
    totalChildren: 0,
    completedChildren: 0,
    blocks: [],
    blockedBy: [],
    teamId: 'team-1',
    projectId: 'proj-1',
    projectName: 'Core',
    ...overrides,
  };
}

const STABLE_CHART_START = new Date(2026, 4, 1);
const STABLE_TODAY = new Date(2026, 4, 10);
const STABLE_STICKY_OFFSETS = { id: 0 };
const STABLE_ON_RESCHEDULE = vi.fn();
const STABLE_ON_RESCHEDULE_START = vi.fn();
const STABLE_ON_RESCHEDULE_RANGE = vi.fn();
const STABLE_ON_RESCHEDULE_ROW = vi.fn();
const STABLE_ON_RESCHEDULE_START_ROW = vi.fn();
const STABLE_ON_RESCHEDULE_RANGE_ROW = vi.fn();
const STABLE_ON_OPEN_DETAIL = vi.fn();
const STABLE_ON_MILESTONE_MOUSE_DOWN = vi.fn();
const STABLE_ON_MILESTONE_CLICK = vi.fn();
const STABLE_ON_MILESTONE_KEY_RESCHEDULE = vi.fn();
const STABLE_ON_CONNECT_START = vi.fn();
const STABLE_EMPTY_TASKS: Task[] = [];
const STABLE_GET_ALL_KNOWN_TASKS = vi.fn(() => STABLE_EMPTY_TASKS);
const STABLE_TASK_BY_ID_MAP = new Map<string, Task>();
const STABLE_GET_TASK_BY_ID_MAP = vi.fn(() => undefined);
const STABLE_ON_CREATE_RELATIONS = vi.fn();
const STABLE_ON_REMOVE_RELATION = vi.fn();
const STABLE_ON_REORDER = vi.fn();
const STABLE_ON_TOGGLE_COLLAPSE = vi.fn();
const STABLE_ON_BAR_DRAG = vi.fn();

function makeBaseProps(overrides: Partial<GanttRowProps> = {}): GanttRowProps {
  return {
    row: makeRow(),
    chartStart: STABLE_CHART_START,
    totalDays: 30,
    today: STABLE_TODAY,
    dayWidth: 28,
    timeScale: 'day',
    visibleColumns: DEFAULT_VISIBLE_COLUMNS,
    colWidths: DEFAULT_COLUMN_WIDTHS,
    stickyOffsets: STABLE_STICKY_OFFSETS,
    lastFrozenColumn: 'task',
    onReschedule: STABLE_ON_RESCHEDULE,
    onRescheduleStart: STABLE_ON_RESCHEDULE_START,
    onRescheduleRange: STABLE_ON_RESCHEDULE_RANGE,
    onRescheduleRow: STABLE_ON_RESCHEDULE_ROW,
    onRescheduleStartRow: STABLE_ON_RESCHEDULE_START_ROW,
    onRescheduleRangeRow: STABLE_ON_RESCHEDULE_RANGE_ROW,
    onOpenDetail: STABLE_ON_OPEN_DETAIL,
    showInlineMilestones: false,
    onMilestoneMouseDown: STABLE_ON_MILESTONE_MOUSE_DOWN,
    onMilestoneClick: STABLE_ON_MILESTONE_CLICK,
    onMilestoneKeyReschedule: STABLE_ON_MILESTONE_KEY_RESCHEDULE,
    activeMilestoneDrag: null,
    multiYear: false,
    onConnectStart: STABLE_ON_CONNECT_START,
    allKnownTasks: STABLE_EMPTY_TASKS,
    getAllKnownTasks: STABLE_GET_ALL_KNOWN_TASKS,
    projectTasks: STABLE_EMPTY_TASKS,
    taskByIdMap: STABLE_TASK_BY_ID_MAP,
    getTaskByIdMap: STABLE_GET_TASK_BY_ID_MAP,
    onCreateRelationsByIdentifiers: STABLE_ON_CREATE_RELATIONS,
    onRemoveRelation: STABLE_ON_REMOVE_RELATION,
    isConnecting: false,
    onReorder: STABLE_ON_REORDER,
    isExternalReadOnly: false,
    isHighlighted: false,
    depth: 0,
    childCount: 0,
    showTreeGutter: false,
    collapsed: false,
    toggleLocked: false,
    onToggleCollapse: STABLE_ON_TOGGLE_COLLAPSE,
    onBarDrag: STABLE_ON_BAR_DRAG,
    ...overrides,
  };
}

function trackReads(obj: GanttRowProps): { proxy: GanttRowProps; readKeys: Set<string> } {
  const readKeys = new Set<string>();
  const proxy = new Proxy(obj, {
    get(target, prop, receiver): unknown {
      if (typeof prop === 'string') readKeys.add(prop);
      return Reflect.get(target, prop, receiver) as unknown;
    },
  });
  return { proxy, readKeys };
}

describe('areGanttRowPropsEqual contract', () => {
  it('keeps total prop count at or below baseline and reads every unconditional prop on a full pass', () => {
    const entries = Object.entries(GANTT_ROW_PROP_CONTRACT) as Array<[keyof GanttRowProps, PropHandling]>;
    expect(entries.length).toBeLessThanOrEqual(BASELINE_PROP_COUNT);

    const prev = makeBaseProps();
    const next = makeBaseProps({ row: makeRow() });
    const trackedPrev = trackReads(prev);
    const trackedNext = trackReads(next);

    expect(areGanttRowPropsEqual(trackedPrev.proxy, trackedNext.proxy)).toBe(true);

    for (const [key, mode] of entries) {
      if (mode === 'unconditional') {
        expect(trackedPrev.readKeys.has(key), `prev.${key} not read`).toBe(true);
        expect(trackedNext.readKeys.has(key), `next.${key} not read`).toBe(true);
      } else {
        expect(trackedPrev.readKeys.has(key), `conditional prev.${key} read unexpectedly`).toBe(false);
        expect(trackedNext.readKeys.has(key), `conditional next.${key} read unexpectedly`).toBe(false);
      }
    }
  });

  it('skips conditional lookups on plain issue rows and engages them only when deps or milestones require them', () => {
    const depColumns: ColumnKey[] = ['id', 'task', 'blockedBy'];

    // Plain issue row with no deps and no dep columns: taskByIdMap and projectTasks changes are ignored
    const plainPrev = makeBaseProps();
    const plainNext = makeBaseProps({
      row: makeRow(),
      taskByIdMap: new Map([['ENG-2', makeTask({ id: 'ENG-2' })]]),
      projectTasks: [makeTask()],
    });
    expect(areGanttRowPropsEqual(plainPrev, plainNext)).toBe(true);

    // Issue row with dep columns visible, blocksLen === 0: taskByIdMap change is STILL ignored, getAllKnownTasks/getTaskByIdMap checked
    const depColPrev = makeBaseProps({ visibleColumns: depColumns });
    const depColNext = makeBaseProps({
      visibleColumns: depColumns,
      row: makeRow(),
      taskByIdMap: new Map([['ENG-2', makeTask({ id: 'ENG-2' })]]),
    });
    expect(areGanttRowPropsEqual(depColPrev, depColNext)).toBe(true);

    // Issue row with blocksLen > 0: taskByIdMap change triggers re-render, projectTasks does not
    const hasBlockPrev = makeBaseProps({ row: makeRow({ blocks: ['ENG-2'] }) });
    const trackedPrev = trackReads(hasBlockPrev);
    const trackedNext = trackReads(
      makeBaseProps({
        row: makeRow({ blocks: ['ENG-2'] }),
        taskByIdMap: new Map([['ENG-2', makeTask({ id: 'ENG-2' })]]),
      }),
    );
    expect(areGanttRowPropsEqual(trackedPrev.proxy, trackedNext.proxy)).toBe(false);
    expect(trackedPrev.readKeys.has('taskByIdMap')).toBe(true);
    expect(trackedPrev.readKeys.has('projectTasks')).toBe(false);

    // Project row with showInlineMilestones=true: projectTasks change triggers re-render; issue row ignores projectTasks
    const projPrev = makeBaseProps({
      row: makeRow({ rowKey: 'proj:1', kind: 'project', projectId: 'proj-1' }),
      showInlineMilestones: true,
    });
    const projNext = makeBaseProps({
      row: makeRow({ rowKey: 'proj:1', kind: 'project', projectId: 'proj-1' }),
      showInlineMilestones: true,
      projectTasks: [makeTask()],
    });
    expect(areGanttRowPropsEqual(projPrev, projNext)).toBe(false);

    const issueWithMilestonesPrev = makeBaseProps({ showInlineMilestones: true });
    const issueWithMilestonesNext = makeBaseProps({
      row: makeRow(),
      showInlineMilestones: true,
      projectTasks: [makeTask()],
    });
    expect(areGanttRowPropsEqual(issueWithMilestonesPrev, issueWithMilestonesNext)).toBe(true);
  });

  it('detects scalar, date, row, and array mutations while treating content-equal arrays as equal', () => {
    const base = makeBaseProps({ depViolation: ['ENG-0'] });

    expect(areGanttRowPropsEqual(base, makeBaseProps({ ...base, row: makeRow(), depViolation: ['ENG-0'] }))).toBe(true);
    expect(areGanttRowPropsEqual(base, makeBaseProps({ ...base, row: makeRow({ isAutoExpanded: true }) }))).toBe(false);
    expect(areGanttRowPropsEqual(base, makeBaseProps({ ...base, dayWidth: 32 }))).toBe(false);
    expect(areGanttRowPropsEqual(base, makeBaseProps({ ...base, chartStart: new Date(2026, 4, 2) }))).toBe(false);
    expect(areGanttRowPropsEqual(base, makeBaseProps({ ...base, depViolation: ['ENG-9'] }))).toBe(false);

    const msBase = makeBaseProps({
      row: makeRow({
        milestones: [
          {
            id: 'ms-1',
            name: 'Alpha',
            description: '',
            targetDate: '2026-05-12',
            effectiveTargetDate: '2026-05-12',
            sortOrder: 0,
            createdAt: '2026-01-01T00:00:00Z',
            updatedAt: '2026-01-01T00:00:00Z',
          },
        ],
      }),
    });
    const firstMs = msBase.row.milestones?.[0];
    if (!firstMs) throw new Error('expected milestone');
    expect(areGanttRowPropsEqual(msBase, makeBaseProps({ row: makeRow({ milestones: [{ ...firstMs }] }) }))).toBe(true);
    expect(
      areGanttRowPropsEqual(msBase, makeBaseProps({ row: makeRow({ milestones: [{ ...firstMs, name: 'Beta' }] }) })),
    ).toBe(false);
    expect(
      areGanttRowPropsEqual(
        msBase,
        makeBaseProps({ row: makeRow({ milestones: [{ ...firstMs, targetDate: '2026-05-14' }] }) }),
      ),
    ).toBe(false);
    expect(
      areGanttRowPropsEqual(
        msBase,
        makeBaseProps({ row: makeRow({ milestones: [{ ...firstMs, effectiveTargetDate: '2026-05-15' }] }) }),
      ),
    ).toBe(false);
  });
});
