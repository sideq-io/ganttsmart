import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';
import type { TaskBaseline } from '@/backend/types';
import type { InlineEditHandlers, Task } from '@/types';
import { DEFAULT_COLUMN_WIDTHS, DEFAULT_VISIBLE_COLUMNS } from '@/utils/scheduleColumns';
import GanttRow from './GanttRow';

function makeTask(overrides: Partial<Task> = {}): Task {
  return {
    id: 'ENG-1',
    uuid: 'uuid-1',
    title: 'Baseline Test Task',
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

function makeBaseline(overrides: Partial<TaskBaseline> = {}): TaskBaseline {
  return {
    issue_id: 'ENG-1',
    planned_start: '2026-05-05',
    planned_due: '2026-05-15',
    first_seen_at: '2026-05-01T00:00:00Z',
    ...overrides,
  };
}

const defaultProps = {
  chartStart: new Date('2026-05-01T00:00:00'),
  totalDays: 30,
  today: new Date('2026-05-10T00:00:00'),
  dayWidth: 20,
  visibleColumns: DEFAULT_VISIBLE_COLUMNS,
  colWidths: DEFAULT_COLUMN_WIDTHS,
};

describe('GanttRow - Plan vs Actual baseline ghost overlay', () => {
  it('does not render baseline ghost when dates have not drifted', () => {
    const task = makeTask({ startDate: '2026-05-05', due: '2026-05-15' });
    const baseline = makeBaseline({
      planned_start: '2026-05-05',
      planned_due: '2026-05-15',
    });

    const html = renderToStaticMarkup(
      createElement(GanttRow, {
        ...defaultProps,
        task,
        baseline,
      }),
    );

    expect(html).not.toContain('data-baseline-bar');
    expect(html).not.toContain('baseline-ghost-bar');
  });

  it('renders neutral baseline ghost when dates have drifted', () => {
    const task = makeTask({ startDate: '2026-05-08', due: '2026-05-18' });
    const baseline = makeBaseline({
      planned_start: '2026-05-05',
      planned_due: '2026-05-15',
    });

    const html = renderToStaticMarkup(
      createElement(GanttRow, {
        ...defaultProps,
        task,
        baseline,
      }),
    );

    expect(html).toContain('data-baseline-bar="ENG-1"');
    expect(html).toContain('baseline-ghost-bar');
    expect(html).toContain('Originally planned: 2026-05-05 → 2026-05-15');
    // Must NOT contain the old amber classes or inline amber backgrounds
    expect(html).not.toContain('border-amber-400');
    expect(html).not.toContain('rgba(251, 191, 36');
  });

  it('does not render baseline ghost when the task is completed', () => {
    const task = makeTask({
      startDate: '2026-05-08',
      due: '2026-05-18',
      status: 'Done',
      statusType: 'completed',
    });
    const baseline = makeBaseline({
      planned_start: '2026-05-05',
      planned_due: '2026-05-15',
    });

    const html = renderToStaticMarkup(
      createElement(GanttRow, {
        ...defaultProps,
        task,
        baseline,
      }),
    );

    expect(html).not.toContain('data-baseline-bar');
  });
});

describe('GanttRow - Task column hierarchy indent and mobile status dot', () => {
  it('applies standard 18px-per-depth indent on desktop viewports', () => {
    const task = makeTask({ id: 'ENG-7', title: 'Deep task' });
    const html = renderToStaticMarkup(
      createElement(GanttRow, {
        ...defaultProps,
        task,
        depth: 7,
      }),
    );

    // 7 * 18 = 126px padding-left
    expect(html).toContain('padding-left:126px');
  });

  it('applies bounded indent and renders status dot in task column on narrow viewports', () => {
    const task = makeTask({ id: 'ENG-7', title: 'Deep task', status: 'In Progress' });
    const html = renderToStaticMarkup(
      createElement(GanttRow, {
        ...defaultProps,
        task,
        depth: 7,
        visibleColumns: ['id', 'task'],
        colWidths: { ...defaultProps.colWidths, id: 80, task: 200 },
        isNarrow: true,
      }),
    );

    // Depth 7 narrow indent is 62px (5 * 10 + 2 * 6)
    expect(html).toContain('padding-left:62px');
    expect(html).not.toContain('padding-left:126px');
    // Status dot is rendered in the task cell since the status column is hidden
    expect(html).toContain('data-status-bubble="ENG-7"');
  });

  it('keeps 18px-per-depth desktop indent on wide columns (300px) even when status column is omitted', () => {
    const task = makeTask({ id: 'ENG-7', title: 'Deep task' });
    const html = renderToStaticMarkup(
      createElement(GanttRow, {
        ...defaultProps,
        task,
        depth: 7,
        visibleColumns: ['id', 'task', 'assignee'],
        colWidths: { ...defaultProps.colWidths, task: 300 },
      }),
    );

    // Wide column keeps standard 7 * 18 = 126px padding-left
    expect(html).toContain('padding-left:126px');
    expect(html).not.toContain('padding-left:62px');
  });
});

describe('GanttRow - External task Issue cell', () => {
  it('does not render data-external-project-jump or inline project pill inside the Issue cell', () => {
    const task = makeTask({
      id: 'EXT-42',
      title: 'External Dependency',
      isExternal: true,
      projectId: 'proj-ext',
      projectName: 'Billing Platform',
    });

    const html = renderToStaticMarkup(
      createElement(GanttRow, {
        ...defaultProps,
        task,
        isExternalReadOnly: true,
      }),
    );

    expect(html).not.toContain('data-external-project-jump');
    expect(html).not.toContain('>Billing Platform<');
    expect(html).not.toContain('External project — click to open project');
    expect(html).toContain('External Dependency');
  });
});

const noopInlineEdit: InlineEditHandlers = {
  loadWorkflowStates: vi.fn(async () => []),
  loadAssignableUsers: vi.fn(async () => []),
  setStatus: vi.fn(async () => {}),
  setAssignee: vi.fn(async () => {}),
  renameTask: vi.fn(async () => {}),
};

describe('GanttRow - Duration cell', () => {
  it('renders Nd as an editable button when startDate and onReschedule are present', () => {
    // 2026-05-05 (Tue) to 2026-05-15 (Fri) = 9 workdays
    const task = makeTask({ startDate: '2026-05-05', due: '2026-05-15' });
    const html = renderToStaticMarkup(
      createElement(GanttRow, {
        ...defaultProps,
        task,
        visibleColumns: ['id', 'task', 'duration'],
        onReschedule: vi.fn(async () => {}),
      }),
    );

    expect(html).toContain('<button');
    expect(html).toContain('data-duration-cell="ENG-1"');
    expect(html).toContain('>9d</button>');
  });

  it('renders Nd as a plain span when read-only', () => {
    const task = makeTask({ startDate: '2026-05-05', due: '2026-05-15' });
    const html = renderToStaticMarkup(
      createElement(GanttRow, {
        ...defaultProps,
        task,
        visibleColumns: ['id', 'task', 'duration'],
        onReschedule: vi.fn(async () => {}),
        isExternalReadOnly: true,
      }),
    );

    expect(html).toContain('<span data-duration-cell="ENG-1"');
    expect(html).toContain('>9d</span>');
    expect(html).not.toContain('<button type="button" data-duration-cell');
  });

  it('renders SingleDatePicker trigger with data-duration-cell when startDate is missing and onRescheduleStart is present', () => {
    const task = makeTask({ startDate: null, due: '2026-05-15' });
    const html = renderToStaticMarkup(
      createElement(GanttRow, {
        ...defaultProps,
        task,
        visibleColumns: ['id', 'task', 'duration'],
        onRescheduleStart: vi.fn(async () => {}),
      }),
    );

    expect(html).toContain('data-duration-cell="ENG-1"');
    expect(html).toContain('aria-label="Set start date to calculate duration for ENG-1"');
    expect(html).toContain('>—</span></button>');
    expect(html).not.toContain('data-start-cell="ENG-1"');
  });

  it('renders plain — span when startDate is missing and row is read-only', () => {
    const task = makeTask({ startDate: null, due: '2026-05-15' });
    const html = renderToStaticMarkup(
      createElement(GanttRow, {
        ...defaultProps,
        task,
        visibleColumns: ['id', 'task', 'duration'],
      }),
    );

    expect(html).toContain('<span data-duration-cell="ENG-1"');
    expect(html).toContain('>—</span>');
    expect(html).not.toContain('aria-haspopup="dialog"');
  });

  it('renders plain — span for unscheduled external tasks even when handlers are provided', () => {
    const task = makeTask({ startDate: null, isExternal: true, isUnscheduledExternal: true });
    const html = renderToStaticMarkup(
      createElement(GanttRow, {
        ...defaultProps,
        task,
        visibleColumns: ['id', 'task', 'duration'],
        onRescheduleStart: vi.fn(async () => {}),
        onReschedule: vi.fn(async () => {}),
      }),
    );

    expect(html).toContain('<span data-duration-cell="ENG-1"');
    expect(html).toContain('>—</span>');
    expect(html).not.toContain('aria-haspopup="dialog"');
  });
});

describe('GanttRow - Blocked by and Blocks cells', () => {
  const blockerA = makeTask({ id: 'ENG-10', uuid: 'uuid-10', title: 'Setup DB' });
  const blockerB = makeTask({ id: 'ENG-11', uuid: 'uuid-11', title: 'Auth API' });
  const blockedC = makeTask({ id: 'ENG-20', uuid: 'uuid-20', title: 'Launch UI' });
  const taskByIdMap = new Map<string, Task>([
    [blockerA.id, blockerA],
    [blockerB.id, blockerB],
    [blockedC.id, blockedC],
  ]);

  it('renders comma-separated IDs in insertion order and highlights depViolation IDs with text-high', () => {
    const task = makeTask({
      blockedBy: ['ENG-11', 'ENG-10'],
      blocks: ['ENG-20'],
    });

    const html = renderToStaticMarkup(
      createElement(GanttRow, {
        ...defaultProps,
        task,
        visibleColumns: ['id', 'task', 'blockedBy', 'blocks'],
        taskByIdMap,
        depViolation: ['ENG-10'],
        inlineEdit: noopInlineEdit,
        onCreateRelationsByIdentifiers: vi.fn(async () => ({ added: [], failed: [] })),
        onRemoveRelation: vi.fn(async () => {}),
      }),
    );

    expect(html).toContain('data-blocked-by-cell="ENG-1"');
    expect(html).toContain('data-blocks-cell="ENG-1"');
    // Insertion order preserved: ENG-11 before ENG-10
    const idx11 = html.indexOf('>ENG-11</span>');
    const idx10 = html.indexOf('>ENG-10</span>');
    expect(idx11).toBeGreaterThan(-1);
    expect(idx10).toBeGreaterThan(idx11);
    // ENG-10 has amber text-high while ENG-11 does not
    expect(html).toContain('<span class="text-high font-medium">ENG-10</span>');
    expect(html).toContain('<span class="text-text-secondary">ENG-11</span>');
    // Tooltip has ID · Title entries
    expect(html).toContain('ENG-11 · Auth API');
    expect(html).toContain('ENG-10 · Setup DB');
    expect(html).toContain('ENG-20 · Launch UI');
    // Interactive button triggers are present
    expect(html).toContain('aria-label="Edit blockers for ENG-1, currently ENG-11, ENG-10"');
    expect(html).toContain('aria-label="Edit blocked issues for ENG-1, currently ENG-20"');
  });

  it('keeps external rows read-only even when isExternalReadOnly is false', () => {
    const task = makeTask({
      id: 'EXT-5',
      isExternal: true,
      blockedBy: ['ENG-10'],
      blocks: ['ENG-20'],
    });

    const html = renderToStaticMarkup(
      createElement(GanttRow, {
        ...defaultProps,
        task,
        visibleColumns: ['id', 'task', 'blockedBy', 'blocks'],
        taskByIdMap,
        isExternalReadOnly: false,
        inlineEdit: noopInlineEdit,
        onCreateRelationsByIdentifiers: vi.fn(async () => ({ added: [], failed: [] })),
        onRemoveRelation: vi.fn(async () => {}),
      }),
    );

    expect(html).toContain('data-blocked-by-cell="EXT-5"');
    expect(html).toContain('data-blocks-cell="EXT-5"');
    expect(html).not.toContain('Edit blockers for EXT-5');
    expect(html).not.toContain('Edit blocked issues for EXT-5');
    expect(html).toContain('partial links');
  });

  it('renders non-interactive dependency cells when relation handlers are omitted', () => {
    const task = makeTask({
      blockedBy: ['ENG-10'],
      blocks: [],
    });

    const html = renderToStaticMarkup(
      createElement(GanttRow, {
        ...defaultProps,
        task,
        visibleColumns: ['id', 'task', 'blockedBy', 'blocks'],
        taskByIdMap,
        inlineEdit: noopInlineEdit,
      }),
    );

    expect(html).toContain('data-blocked-by-cell="ENG-1"');
    expect(html).toContain('data-blocks-cell="ENG-1"');
    expect(html).not.toContain('Edit blockers for ENG-1');
    expect(html).not.toContain('Edit blocked issues for ENG-1');
    expect(html).toContain('>—</span>');
  });
});

describe('GanttRow - Bi-directional connection dots and narrow-bar label offset', () => {
  it('renders left and right connection dots with z-[4], pointer-events-none wrapper, and opacity-55 when deps exist', () => {
    const task = makeTask({
      blockedBy: ['ENG-0'],
      blocks: [],
    });

    const html = renderToStaticMarkup(
      createElement(GanttRow, {
        ...defaultProps,
        task,
        onConnectStart: vi.fn(),
      }),
    );

    expect(html).toContain('class="group/bar absolute pointer-events-none"');
    expect(html).toContain('gantt-bar pointer-events-auto');
    expect(html).toContain('data-connect-dot="blockedBy"');
    expect(html).toContain('data-connect-dot="blocks"');
    expect(html).toContain('aria-label="Add blocker (drag to another task)"');
    expect(html).toContain('aria-label="Add blocked task (drag to another task)"');
    expect(html).toContain('z-[4]');
    // Left dot has existing blockedBy dep -> opacity-55; right dot has no blocks dep -> opacity-0
    expect(html).toMatch(/data-connect-dot="blockedBy"[^>]*opacity-55/);
    expect(html).toMatch(/data-connect-dot="blocks"[^>]*opacity-0/);
  });

  it('omits connection dots when task is done or isExternalReadOnly is true', () => {
    const doneTask = makeTask({ status: 'Done', statusType: 'completed', blocks: ['ENG-2'] });
    const doneHtml = renderToStaticMarkup(
      createElement(GanttRow, {
        ...defaultProps,
        task: doneTask,
        onConnectStart: vi.fn(),
      }),
    );
    expect(doneHtml).not.toContain('data-connect-dot');

    const readOnlyTask = makeTask({ isExternal: true, blocks: ['ENG-2'] });
    const readOnlyHtml = renderToStaticMarkup(
      createElement(GanttRow, {
        ...defaultProps,
        task: readOnlyTask,
        isExternalReadOnly: true,
        onConnectStart: vi.fn(),
      }),
    );
    expect(readOnlyHtml).not.toContain('data-connect-dot');
  });

  it('offsets narrow-bar floating label by +20px when blocks exist, and adds group-hover:translate-x-[14px] at +6px when blocks are empty', () => {
    // 1-day bar (2026-05-10 -> 2026-05-10) at dayWidth=20: barLeft=180, barWidth=20 (< 48 -> narrow)
    const withBlocks = makeTask({ startDate: '2026-05-10', due: '2026-05-10', blocks: ['ENG-2'] });
    const htmlWithBlocks = renderToStaticMarkup(
      createElement(GanttRow, {
        ...defaultProps,
        task: withBlocks,
        onConnectStart: vi.fn(),
      }),
    );
    // 180 + 20 + 20 = 220px
    expect(htmlWithBlocks).toContain('left:220px');
    expect(htmlWithBlocks).not.toContain('group-hover:translate-x-[14px]');

    const withoutBlocks = makeTask({ startDate: '2026-05-10', due: '2026-05-10', blocks: [] });
    const htmlWithoutBlocks = renderToStaticMarkup(
      createElement(GanttRow, {
        ...defaultProps,
        task: withoutBlocks,
        onConnectStart: vi.fn(),
      }),
    );
    // 180 + 20 + 6 = 206px + hover shift
    expect(htmlWithoutBlocks).toContain('left:206px');
    expect(htmlWithoutBlocks).toContain('group-hover:translate-x-[14px]');

    // Read-only (no connect dots): +6px without hover shift
    const htmlReadOnly = renderToStaticMarkup(
      createElement(GanttRow, {
        ...defaultProps,
        task: withBlocks,
      }),
    );
    expect(htmlReadOnly).toContain('left:206px');
    expect(htmlReadOnly).not.toContain('group-hover:translate-x-[14px]');
  });
});
