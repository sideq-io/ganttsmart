// @vitest-environment happy-dom
import { act, createElement } from 'react';
import { createRoot } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { ActiveScope, Filters, GanttRowItem, Milestone, Task } from '@/types';
import type { ColumnKey } from '@/utils/scheduleColumns';

const { computeTaskIndentSpy } = vi.hoisted(() => ({
  computeTaskIndentSpy: vi.fn<(depth: number) => number>(),
}));

vi.mock('@/utils/ganttLayout', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/utils/ganttLayout')>();
  computeTaskIndentSpy.mockImplementation(actual.computeTaskIndent);
  return {
    ...actual,
    computeTaskIndent: computeTaskIndentSpy,
  };
});

import GanttChart from './GanttChart';

const ROW_COUNT = 50;
const PROJECT_SCOPE: ActiveScope = { kind: 'project', id: 'proj-1' };
const SELECTED_COLUMNS: ColumnKey[] = ['id', 'task'];
const EMPTY_MILESTONES: Milestone[] = [];
const EMPTY_UNSCHEDULED: Task[] = [];
const BASE_FILTERS: Filters = {
  assignee: '',
  status: '',
  search: '',
  dateFrom: '',
  dateTo: '',
  showCompleted: true,
};

const noopAsync = () => Promise.resolve();
const noopSync = () => undefined;
const noopRelationById = () =>
  Promise.resolve({ added: [] as string[], failed: [] as Array<{ id: string; reason: string }> });
const noopMilestoneDate = () => Promise.resolve(true);

function makeTask(index: number, overrides: Partial<Task> = {}): Task {
  const id = `ENG-${String(index)}`;
  return {
    id,
    uuid: `uuid-${String(index)}`,
    title: `Task ${String(index)}`,
    description: '',
    due: '2026-05-15',
    startDate: '2026-05-05',
    priorityVal: 2,
    priority: 'High',
    status: 'In Progress',
    statusType: 'started',
    assignee: 'Alice',
    url: `https://linear.app/test/issue/${id}`,
    teamId: 'team-1',
    projectId: 'proj-1',
    projectName: 'Core',
    blocks: [],
    blockedBy: [],
    progress: 0,
    totalChildren: 0,
    completedChildren: 0,
    ...overrides,
  };
}

function makeIssueRow(t: Task): GanttRowItem {
  return {
    rowKey: t.id,
    kind: 'issue',
    id: t.id,
    uuid: t.uuid,
    title: t.title,
    description: t.description,
    startDate: t.startDate,
    due: t.due,
    status: t.status,
    statusType: t.statusType,
    priorityVal: t.priorityVal,
    priority: t.priority,
    assignee: t.assignee,
    assigneeId: 'u-1',
    url: t.url,
    depth: 0,
    childCount: 0,
    isExpandable: false,
    isExpanded: true,
    progress: 0,
    totalChildren: 0,
    completedChildren: 0,
    blocks: t.blocks,
    blockedBy: t.blockedBy,
    teamId: t.teamId,
    projectId: t.projectId ?? 'proj-1',
    projectName: t.projectName ?? 'Core',
  };
}

function buildProps(
  overrides: Partial<React.ComponentProps<typeof GanttChart>> = {},
): React.ComponentProps<typeof GanttChart> {
  return {
    tasks: [],
    unscheduledTasks: EMPTY_UNSCHEDULED,
    milestones: EMPTY_MILESTONES,
    loading: false,
    error: '',
    dayWidth: 28,
    selectedColumns: SELECTED_COLUMNS,
    filters: BASE_FILTERS,
    activeScope: PROJECT_SCOPE,
    unscheduledRows: [],
    onDayWidthChange: noopSync,
    onReschedule: noopAsync,
    onRescheduleStart: noopAsync,
    onRescheduleRange: noopAsync,
    onRescheduleRow: noopAsync,
    onRescheduleStartRow: noopAsync,
    onRescheduleRangeRow: noopAsync,
    onCreateRelation: noopAsync,
    onCreateRelationsByIdentifiers: noopRelationById,
    onRemoveRelation: noopAsync,
    onUpdateMilestoneDate: noopMilestoneDate,
    onReorder: noopSync,
    onToggleExpand: noopSync,
    onOpenRowDetail: noopSync,
    onFiltersChange: noopSync,
    unloadedProjectCount: 0,
    ...overrides,
  };
}

describe('GanttChart memoization render-count gate', () => {
  let host: HTMLDivElement;
  let root: ReturnType<typeof createRoot>;

  beforeEach(() => {
    vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
    computeTaskIndentSpy.mockClear();
    host = document.createElement('div');
    document.body.appendChild(host);
    root = createRoot(host);
  });

  afterEach(async () => {
    await act(async () => {
      await Promise.resolve();
      root.unmount();
    });
    host.remove();
    vi.unstubAllGlobals();
  });

  it('re-renders only affected GanttRow instances across mount, single-row edit, allKnownTasks updates, and unrelated props', async () => {
    const baseTasks = Array.from({ length: ROW_COUNT }, (_, i) => makeTask(i));
    const baseRows = baseTasks.map(makeIssueRow);
    const initialProps = buildProps({
      tasks: baseTasks,
      allKnownTasks: baseTasks,
      rows: baseRows,
    });

    // Step 1: Mount 50 rows (none with blocks/blockedBy) -> exactly 50 row renders
    await act(async () => {
      await Promise.resolve();
      root.render(createElement(GanttChart, initialProps));
    });
    expect(computeTaskIndentSpy).toHaveBeenCalledTimes(ROW_COUNT);

    // Step 2: Edit a single row's title -> strictly 1 row re-render + updated DOM text
    computeTaskIndentSpy.mockClear();
    const firstRow = baseRows[0];
    if (!firstRow) throw new Error('expected baseRows[0]');
    const updatedRow0: GanttRowItem = { ...firstRow, title: 'Updated Row 0 Title' };
    const editedRows = [updatedRow0, ...baseRows.slice(1)];
    await act(async () => {
      await Promise.resolve();
      root.render(createElement(GanttChart, { ...initialProps, rows: editedRows }));
    });
    expect(computeTaskIndentSpy).toHaveBeenCalledTimes(1);
    expect(host.textContent).toContain('Updated Row 0 Title');

    // Step 3: New allKnownTasks identity with no dep columns and no row deps -> 0 row re-renders
    computeTaskIndentSpy.mockClear();
    const nextKnownTasks = [...baseTasks, makeTask(999)];
    await act(async () => {
      await Promise.resolve();
      root.render(createElement(GanttChart, { ...initialProps, rows: editedRows, allKnownTasks: nextKnownTasks }));
    });
    expect(computeTaskIndentSpy).toHaveBeenCalledTimes(0);

    // Step 4: Unrelated GanttChart prop change -> 0 row re-renders
    computeTaskIndentSpy.mockClear();
    await act(async () => {
      await Promise.resolve();
      root.render(
        createElement(GanttChart, {
          ...initialProps,
          rows: editedRows,
          allKnownTasks: nextKnownTasks,
          unloadedProjectCount: 1,
        }),
      );
    });
    expect(computeTaskIndentSpy).toHaveBeenCalledTimes(0);

    // Step 5: Give row 0 a dependency, then swap allKnownTasks -> only the 1 dependent row re-renders
    const firstTask = baseTasks[0];
    if (!firstTask) throw new Error('expected baseTasks[0]');
    const row0WithDep: GanttRowItem = { ...updatedRow0, blocks: ['ENG-1'] };
    const depRows = [row0WithDep, ...baseRows.slice(1)];
    const depTasks = [{ ...firstTask, blocks: ['ENG-1'] }, ...baseTasks.slice(1)];
    await act(async () => {
      await Promise.resolve();
      root.render(
        createElement(GanttChart, {
          ...initialProps,
          tasks: depTasks,
          allKnownTasks: depTasks,
          rows: depRows,
          unloadedProjectCount: 1,
        }),
      );
    });

    computeTaskIndentSpy.mockClear();
    const updatedKnownTasks = [...depTasks, makeTask(1000)];
    await act(async () => {
      await Promise.resolve();
      root.render(
        createElement(GanttChart, {
          ...initialProps,
          tasks: depTasks,
          allKnownTasks: updatedKnownTasks,
          rows: depRows,
          unloadedProjectCount: 1,
        }),
      );
    });
    expect(computeTaskIndentSpy).toHaveBeenCalledTimes(1);
  });
});
