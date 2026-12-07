// @vitest-environment happy-dom
import { act, createElement } from 'react';
import { createRoot } from 'react-dom/client';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';
import type { GanttRowItem, InlineEditHandlers, RowInlineEditHandlers, Task } from '@/types';
import { DEFAULT_COLUMN_WIDTHS, DEFAULT_VISIBLE_COLUMNS } from '@/utils/scheduleColumns';
import GanttRow from './GanttRow';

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

function makeIssueRow(overrides: Partial<Task> = {}, rowOverrides: Partial<GanttRowItem> = {}): GanttRowItem {
  const t = makeTask(overrides);
  return {
    rowKey: t.id,
    kind: 'issue',
    id: t.id,
    uuid: t.uuid,
    title: t.title,
    description: t.description,
    startDate: t.startDate,
    due: t.due,
    ...(t.isDueImplicit !== undefined ? { isDueImplicit: t.isDueImplicit } : {}),
    status: t.status,
    statusType: t.statusType,
    priorityVal: t.priorityVal,
    priority: t.priority,
    assignee: t.assignee,
    assigneeId: t.assigneeId ?? null,
    url: t.url,
    depth: 0,
    childCount: 0,
    isExpandable: false,
    isExpanded: false,
    teamId: t.teamId,
    projectId: t.projectId ?? null,
    projectName: t.projectName ?? null,
    blocks: t.blocks,
    blockedBy: t.blockedBy,
    progress: t.progress,
    totalChildren: t.totalChildren,
    completedChildren: t.completedChildren,
    ...(t.completedAt !== undefined ? { completedAt: t.completedAt } : {}),
    ...(t.isExternal !== undefined ? { isExternal: t.isExternal } : {}),
    ...(t.isUnscheduledExternal !== undefined ? { isUnscheduledExternal: t.isUnscheduledExternal } : {}),
    ...rowOverrides,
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

describe('GanttRow - Task column hierarchy indent', () => {
  it('applies standard 18px-per-depth indent', () => {
    const row = makeIssueRow({ id: 'ENG-7', title: 'Deep task' });
    const html = renderToStaticMarkup(
      createElement(GanttRow, {
        ...defaultProps,
        row,
        depth: 7,
      }),
    );

    // 7 * 18 = 126px padding-left
    expect(html).toContain('padding-left:126px');
  });

  it('keeps 18px-per-depth indent and renders status dot when status column is hidden', () => {
    const row = makeIssueRow({ id: 'ENG-7', title: 'Deep task', status: 'In Progress' });
    const html = renderToStaticMarkup(
      createElement(GanttRow, {
        ...defaultProps,
        row,
        depth: 7,
        visibleColumns: ['id', 'task', 'assignee'],
        colWidths: { ...defaultProps.colWidths, task: 300 },
      }),
    );

    expect(html).toContain('padding-left:126px');
    expect(html).toContain('data-status-bubble="ENG-7"');
  });

  it('renders blank treeGutter spacer without elbow connector for nested leaf rows', () => {
    const row = makeIssueRow({ id: 'ENG-8', title: 'Nested leaf' }, { depth: 2, childCount: 0, isExpandable: false });
    const html = renderToStaticMarkup(
      createElement(GanttRow, {
        ...defaultProps,
        row,
        showTreeGutter: true,
      }),
    );

    // 2 * 18 = 36px indent preserved
    expect(html).toContain('data-task-indent="2"');
    expect(html).toContain('padding-left:36px');
    // Blank spacer rendered instead of elbow connector
    expect(html).toContain('<span class="w-[18px] shrink-0 -ml-0.5" aria-hidden="true"></span>');
    expect(html).not.toContain('rounded-bl-sm');
    expect(html).not.toContain('border-l border-b');
    expect(html).not.toContain('data-collapse-toggle');
  });

  it('preserves expand/collapse chevron for nested expandable rows', () => {
    const row = makeIssueRow(
      { id: 'ENG-9', title: 'Nested parent' },
      { depth: 1, childCount: 2, isExpandable: true, isExpanded: false },
    );
    const html = renderToStaticMarkup(
      createElement(GanttRow, {
        ...defaultProps,
        row,
        showTreeGutter: true,
        onToggleCollapse: vi.fn(),
      }),
    );

    expect(html).toContain('data-task-indent="1"');
    expect(html).toContain('padding-left:18px');
    expect(html).toContain('data-collapse-toggle="ENG-9"');
    expect(html).not.toContain('rounded-bl-sm');
  });
});

describe('GanttRow - External task Issue cell', () => {
  it('does not render data-external-project-jump or inline project pill inside the Issue cell', () => {
    const row = makeIssueRow({
      id: 'EXT-42',
      title: 'External Dependency',
      isExternal: true,
      projectId: 'proj-ext',
      projectName: 'Billing Platform',
    });

    const html = renderToStaticMarkup(
      createElement(GanttRow, {
        ...defaultProps,
        row,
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
  loadWorkflowStates: vi.fn(() => Promise.resolve([])),
  loadAssignableUsers: vi.fn(() => Promise.resolve([])),
  setStatus: vi.fn(() => Promise.resolve()),
  setAssignee: vi.fn(() => Promise.resolve()),
  renameTask: vi.fn(() => Promise.resolve()),
};

describe('GanttRow - Duration cell', () => {
  it('renders Nd as an editable button when startDate and onReschedule are present', () => {
    // 2026-05-05 (Tue) to 2026-05-15 (Fri) = 9 workdays
    const row = makeIssueRow({ startDate: '2026-05-05', due: '2026-05-15' });
    const html = renderToStaticMarkup(
      createElement(GanttRow, {
        ...defaultProps,
        row,
        visibleColumns: ['id', 'task', 'duration'],
        onReschedule: vi.fn(() => Promise.resolve()),
      }),
    );

    expect(html).toContain('<button');
    expect(html).toContain('data-duration-cell="ENG-1"');
    expect(html).toContain('>9d</button>');
  });

  it('renders Nd as a plain span when read-only', () => {
    const row = makeIssueRow({ startDate: '2026-05-05', due: '2026-05-15' });
    const html = renderToStaticMarkup(
      createElement(GanttRow, {
        ...defaultProps,
        row,
        visibleColumns: ['id', 'task', 'duration'],
        onReschedule: vi.fn(() => Promise.resolve()),
        isExternalReadOnly: true,
      }),
    );

    expect(html).toContain('<span data-duration-cell="ENG-1"');
    expect(html).toContain('>9d</span>');
    expect(html).not.toContain('<button type="button" data-duration-cell');
  });

  it('renders SingleDatePicker trigger with data-duration-cell when startDate is missing and onRescheduleStart is present', () => {
    const row = makeIssueRow({ startDate: null, due: '2026-05-15' });
    const html = renderToStaticMarkup(
      createElement(GanttRow, {
        ...defaultProps,
        row,
        visibleColumns: ['id', 'task', 'duration'],
        onRescheduleStart: vi.fn(() => Promise.resolve()),
      }),
    );

    expect(html).toContain('data-duration-cell="ENG-1"');
    expect(html).toContain('aria-label="Set start date to calculate duration for ENG-1"');
    expect(html).toContain('>—</span></button>');
    expect(html).not.toContain('data-start-cell="ENG-1"');
  });

  it('renders plain — span when startDate is missing and row is read-only', () => {
    const row = makeIssueRow({ startDate: null, due: '2026-05-15' });
    const html = renderToStaticMarkup(
      createElement(GanttRow, {
        ...defaultProps,
        row,
        visibleColumns: ['id', 'task', 'duration'],
      }),
    );

    expect(html).toContain('<span data-duration-cell="ENG-1"');
    expect(html).toContain('>—</span>');
    expect(html).not.toContain('aria-haspopup="dialog"');
  });

  it('renders plain — span for unscheduled external tasks even when handlers are provided', () => {
    const row = makeIssueRow({ startDate: null, isExternal: true, isUnscheduledExternal: true });
    const html = renderToStaticMarkup(
      createElement(GanttRow, {
        ...defaultProps,
        row,
        visibleColumns: ['id', 'task', 'duration'],
        onRescheduleStart: vi.fn(() => Promise.resolve()),
        onReschedule: vi.fn(() => Promise.resolve()),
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
    const row = makeIssueRow({
      blockedBy: ['ENG-11', 'ENG-10'],
      blocks: ['ENG-20'],
    });

    const html = renderToStaticMarkup(
      createElement(GanttRow, {
        ...defaultProps,
        row,
        visibleColumns: ['id', 'task', 'blockedBy', 'blocks'],
        taskByIdMap,
        depViolation: ['ENG-10'],
        inlineEdit: noopInlineEdit,
        onCreateRelationsByIdentifiers: vi.fn(() => Promise.resolve({ added: [], failed: [] })),
        onRemoveRelation: vi.fn(() => Promise.resolve()),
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
    const row = makeIssueRow({
      id: 'EXT-5',
      isExternal: true,
      blockedBy: ['ENG-10'],
      blocks: ['ENG-20'],
    });

    const html = renderToStaticMarkup(
      createElement(GanttRow, {
        ...defaultProps,
        row,
        visibleColumns: ['id', 'task', 'blockedBy', 'blocks'],
        taskByIdMap,
        isExternalReadOnly: false,
        inlineEdit: noopInlineEdit,
        onCreateRelationsByIdentifiers: vi.fn(() => Promise.resolve({ added: [], failed: [] })),
        onRemoveRelation: vi.fn(() => Promise.resolve()),
      }),
    );

    expect(html).toContain('data-blocked-by-cell="EXT-5"');
    expect(html).toContain('data-blocks-cell="EXT-5"');
    expect(html).not.toContain('Edit blockers for EXT-5');
    expect(html).not.toContain('Edit blocked issues for EXT-5');
    expect(html).toContain('partial links');
  });

  it('renders non-interactive dependency cells when relation handlers are omitted', () => {
    const row = makeIssueRow({
      blockedBy: ['ENG-10'],
      blocks: [],
    });

    const html = renderToStaticMarkup(
      createElement(GanttRow, {
        ...defaultProps,
        row,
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
  it('renders left and right connection dots with z-[4], pointer-events-none wrapper, and hover-only opacity-0 even when deps exist', () => {
    const row = makeIssueRow({
      blockedBy: ['ENG-0'],
      blocks: ['ENG-2'],
    });

    const html = renderToStaticMarkup(
      createElement(GanttRow, {
        ...defaultProps,
        row,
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
    expect(html).not.toContain('opacity-55');
    expect(html).toMatch(/data-connect-dot="blockedBy"[^>]*opacity-0/);
    expect(html).toMatch(/data-connect-dot="blocks"[^>]*opacity-0/);
    expect(html).toMatch(/data-connect-dot="blockedBy"[^>]*group-hover\/row:opacity-100/);
    expect(html).toMatch(/data-connect-dot="blocks"[^>]*group-hover\/row:opacity-100/);
  });

  it('omits connection dots when task is done or isExternalReadOnly is true', () => {
    const doneRow = makeIssueRow({ status: 'Done', statusType: 'completed', blocks: ['ENG-2'] });
    const doneHtml = renderToStaticMarkup(
      createElement(GanttRow, {
        ...defaultProps,
        row: doneRow,
        onConnectStart: vi.fn(),
      }),
    );
    expect(doneHtml).not.toContain('data-connect-dot');

    const readOnlyRow = makeIssueRow({ isExternal: true, blocks: ['ENG-2'] });
    const readOnlyHtml = renderToStaticMarkup(
      createElement(GanttRow, {
        ...defaultProps,
        row: readOnlyRow,
        isExternalReadOnly: true,
        onConnectStart: vi.fn(),
      }),
    );
    expect(readOnlyHtml).not.toContain('data-connect-dot');
  });

  it('keeps narrow-bar floating label at +6px at rest with hover shift and opaque pill styling regardless of blocks', () => {
    // 1-day bar (2026-05-10 -> 2026-05-10) at dayWidth=20: barLeft=180, barWidth=20 (< 48 -> narrow)
    const withBlocks = makeIssueRow({ startDate: '2026-05-10', due: '2026-05-10', blocks: ['ENG-2'] });
    const htmlWithBlocks = renderToStaticMarkup(
      createElement(GanttRow, {
        ...defaultProps,
        row: withBlocks,
        onConnectStart: vi.fn(),
      }),
    );
    // 180 + 20 + 6 = 206px at rest + hover shift + pill classes
    expect(htmlWithBlocks).toContain('left:206px');
    expect(htmlWithBlocks).toContain('group-hover/row:translate-x-[14px]');
    expect(htmlWithBlocks).toContain('bg-bg-card/95 border border-border-primary/70 rounded px-1.5');

    const withoutBlocks = makeIssueRow({ startDate: '2026-05-10', due: '2026-05-10', blocks: [] });
    const htmlWithoutBlocks = renderToStaticMarkup(
      createElement(GanttRow, {
        ...defaultProps,
        row: withoutBlocks,
        onConnectStart: vi.fn(),
      }),
    );
    expect(htmlWithoutBlocks).toContain('left:206px');
    expect(htmlWithoutBlocks).toContain('group-hover/row:translate-x-[14px]');
    expect(htmlWithoutBlocks).toContain('bg-bg-card/95 border border-border-primary/70 rounded px-1.5');

    // Read-only (no connect dots): +6px without hover shift, still with pill styling
    const htmlReadOnly = renderToStaticMarkup(
      createElement(GanttRow, {
        ...defaultProps,
        row: withBlocks,
      }),
    );
    expect(htmlReadOnly).toContain('left:206px');
    expect(htmlReadOnly).not.toContain('translate-x-[14px]');
    expect(htmlReadOnly).toContain('bg-bg-card/95 border border-border-primary/70 rounded px-1.5');
  });

  it('scopes Done row opacity to non-chart cells and applies opacity-65 directly to the bar element', () => {
    const doneRow = makeIssueRow({ status: 'Done', statusType: 'completed' });
    const html = renderToStaticMarkup(
      createElement(GanttRow, {
        ...defaultProps,
        row: doneRow,
      }),
    );

    expect(html).toContain('[&amp;&gt;td:not(:last-child)&gt;*]:opacity-65');
    expect(html).not.toContain('[&amp;&gt;td&gt;*]:opacity-65');
    expect(html).toMatch(/data-task-bar="ENG-1"[^>]*class="[^"]*z-\[2\][^"]*opacity-65/);
  });

  it('renders urgent ring and data-connect-cycle on cycle connection target without clobbering bar classes', () => {
    const row = makeIssueRow();
    const html = renderToStaticMarkup(
      createElement(GanttRow, {
        ...defaultProps,
        row,
        isConnecting: true,
        connectHighlight: 'cycle',
      }),
    );

    expect(html).toContain('data-connect-cycle="true"');
    expect(html).toMatch(/data-task-bar="ENG-1"[^>]*ring-2 ring-urgent/);
  });
});

function makeRow(overrides: Partial<GanttRowItem> = {}): GanttRowItem {
  return {
    rowKey: 'row-1',
    kind: 'initiative',
    id: 'INIT-1',
    uuid: 'init-uuid-1',
    title: 'Platform Roadmap',
    description: '',
    startDate: '2026-05-03',
    due: '2026-05-20',
    status: 'Active',
    statusType: 'started',
    health: 'onTrack',
    priorityVal: 2,
    priority: 'High',
    assignee: 'Alice',
    assigneeId: 'user-1',
    url: 'https://linear.app/test/initiative/INIT-1',
    depth: 0,
    childCount: 2,
    isExpandable: true,
    isExpanded: true,
    teamId: '',
    projectId: null,
    projectName: null,
    blocks: [],
    blockedBy: [],
    progress: 50,
    totalChildren: 2,
    completedChildren: 1,
    ...overrides,
  };
}

const noopRowInlineEdit: RowInlineEditHandlers = {
  loadWorkflowStates: vi.fn(() => Promise.resolve([])),
  loadAssignableUsers: vi.fn(() => Promise.resolve([])),
  loadProjectStatuses: vi.fn(() => Promise.resolve([])),
  setStatus: vi.fn(() => Promise.resolve()),
  setAssignee: vi.fn(() => Promise.resolve()),
  renameRow: vi.fn(() => Promise.resolve()),
};

describe('GanttRow - Unified row kinds (initiative and project)', () => {
  it('renders an initiative row with data-row-kind, rowKey bar attr, health dot, em-dash deps, and no connection dots', () => {
    const row = makeRow({
      rowKey: 'init:init-uuid-1',
      kind: 'initiative',
      id: 'INIT',
      health: 'atRisk',
      blockedBy: ['ENG-1'],
      blocks: ['ENG-2'],
    });

    const html = renderToStaticMarkup(
      createElement(GanttRow, {
        ...defaultProps,
        row,
        visibleColumns: ['id', 'task', 'blockedBy', 'blocks'],
        rowInlineEdit: noopRowInlineEdit,
        onConnectStart: vi.fn(),
        onCreateRelationsByIdentifiers: vi.fn(() => Promise.resolve({ added: [], failed: [] })),
        onRemoveRelation: vi.fn(() => Promise.resolve()),
      }),
    );

    expect(html).toContain('data-row-kind="initiative"');
    expect(html).toContain('data-row-key="init:init-uuid-1"');
    expect(html).toContain('data-task-bar="init:init-uuid-1"');
    expect(html).toContain('bg-bg-header/60');
    expect(html).toContain('data-health-dot="atRisk"');
    expect(html).toContain('bg-medium');
    expect(html).toContain('data-blocked-by-cell="init:init-uuid-1"');
    expect(html).toContain('data-blocks-cell="init:init-uuid-1"');
    expect(html).not.toContain('ENG-1');
    expect(html).not.toContain('ENG-2');
    expect(html).not.toContain('data-connect-dot');
  });

  it('renders a project row with inline milestone diamonds and loading spinner when isLoadingChildren is true', () => {
    const row = makeRow({
      rowKey: 'init:1/proj:proj-1',
      kind: 'project',
      id: 'PROJ',
      uuid: 'proj-1',
      title: 'Billing V2',
      url: 'https://linear.app/test/project/billing-v2',
      depth: 1,
      childCount: 0,
      isExpandable: true,
      isExpanded: true,
      isLoadingChildren: true,
      health: null,
      projectId: 'proj-1',
      projectName: 'Billing V2',
      milestones: [
        { id: 'ms-alpha', name: 'Alpha', targetDate: '2026-05-06' },
        { id: 'ms-beta', name: 'Beta', targetDate: '2026-05-12' },
      ],
    });

    const html = renderToStaticMarkup(
      createElement(GanttRow, {
        ...defaultProps,
        row,
        showTreeGutter: true,
        showInlineMilestones: true,
        onMilestoneMouseDown: vi.fn(),
      }),
    );

    expect(html).toContain('data-row-kind="project"');
    expect(html).toContain('data-task-bar="init:1/proj:proj-1"');
    expect(html).toContain('bg-bg-header/35');
    expect(html).toContain('>PROJ</span>');
    // Loading spinner in tree gutter instead of chevron
    expect(html).toContain('data-loading-children="init:1/proj:proj-1"');
    expect(html).toContain('animate-spin');
    expect(html).not.toContain('data-collapse-toggle');
    // Inline milestone diamonds positioned at dayOffset * dayWidth + dayWidth / 2
    // 2026-05-06 => dayOffset 5 => 5 * 20 + 10 = 110px
    // 2026-05-12 => dayOffset 11 => 11 * 20 + 10 = 230px
    expect(html).toContain('data-inline-milestone="ms-alpha"');
    expect(html).toContain('data-milestone-diamond="ms-alpha"');
    expect(html).toContain('left:110px');
    expect(html).toContain('data-inline-milestone="ms-beta"');
    expect(html).toContain('left:230px');
  });

  it('renders project slugId in ID cell when present and falls back to PROJ when empty', () => {
    const slugRow = makeRow({
      rowKey: 'proj:proj-1',
      kind: 'project',
      id: '5114378DA6DE',
      uuid: 'proj-1',
      title: 'GanttSmart',
      url: 'https://linear.app/test/project/ganttsmart-5114378da6de',
      health: null,
      projectId: 'proj-1',
      projectName: 'GanttSmart',
    });

    const slugHtml = renderToStaticMarkup(
      createElement(GanttRow, {
        ...defaultProps,
        row: slugRow,
      }),
    );

    expect(slugHtml).toContain('data-task-id="5114378DA6DE"');
    expect(slugHtml).toContain('>5114378DA6DE</span>');
    expect(slugHtml).not.toContain('>PROJ</span>');
    expect(slugHtml).toContain('aria-label="5114378DA6DE: GanttSmart');

    const emptyIdRow = makeRow({
      rowKey: 'proj:proj-2',
      kind: 'project',
      id: '',
      uuid: 'proj-2',
      title: 'Fallback Project',
      health: null,
      projectId: 'proj-2',
      projectName: 'Fallback Project',
    });

    const fallbackHtml = renderToStaticMarkup(
      createElement(GanttRow, {
        ...defaultProps,
        row: emptyIdRow,
      }),
    );

    expect(fallbackHtml).toContain('>PROJ</span>');
  });

  it('formats Start and Due cells with years when multiYear is true', () => {
    const row = makeRow({
      startDate: '2026-05-05',
      due: '2026-05-15',
    });

    const html = renderToStaticMarkup(
      createElement(GanttRow, {
        ...defaultProps,
        row,
        visibleColumns: ['id', 'task', 'start', 'due'],
        multiYear: true,
      }),
    );

    expect(html).toContain('May 5, 2026');
    expect(html).toContain('May 15, 2026');
  });
});

describe('GanttRow - Zero per-day bgCells DOM explosion (IT-188)', () => {
  it('renders CSS gradients and only a single data-today-cell overlay at day scale', () => {
    const row = makeIssueRow();
    const html = renderToStaticMarkup(
      createElement(GanttRow, {
        ...defaultProps,
        row,
        timeScale: 'day',
        totalDays: 30,
      }),
    );

    const bgStart = html.indexOf('data-timeline-background');
    const bgEnd = html.indexOf('class="group/bar');
    expect(bgStart).toBeGreaterThan(-1);
    expect(bgEnd).toBeGreaterThan(bgStart);
    const bgSlice = html.slice(bgStart, bgEnd);

    // Uses CSS repeating-linear-gradient instead of 30 per-day cell divs
    expect(bgSlice).toContain('repeating-linear-gradient');
    expect(bgSlice).toContain('data-today-cell="true"');
    // Count <div> children inside data-timeline-background: only the 1 today cell div
    const innerDivCount = (bgSlice.match(/<div\b/g) ?? []).length;
    expect(innerDivCount).toBe(2); // 1 for [data-timeline-background] itself + 1 for [data-today-cell="true"]
  });

  it('omits data-today-cell when today is out of range and renders no gridline divs at month scale', () => {
    const row = makeIssueRow();
    const outOfRangeHtml = renderToStaticMarkup(
      createElement(GanttRow, {
        ...defaultProps,
        row,
        timeScale: 'day',
        today: new Date('2026-06-15T00:00:00'),
      }),
    );
    expect(outOfRangeHtml).not.toContain('data-today-cell');

    const monthHtml = renderToStaticMarkup(
      createElement(GanttRow, {
        ...defaultProps,
        row,
        timeScale: 'month',
      }),
    );
    const bgStart = monthHtml.indexOf('data-timeline-background');
    const bgEnd = monthHtml.indexOf('data-today-line');
    const bgSlice = monthHtml.slice(bgStart, bgEnd);
    expect((bgSlice.match(/<div\b/g) ?? []).length).toBe(1); // Only the [data-timeline-background] wrapper itself
  });

  it('renders interactive Priority badge and non-issue-bar marker for unified rows when setPriority is provided', () => {
    const row = makeRow({ kind: 'project', id: 'PROJ', uuid: 'proj-1', priorityVal: 2, priority: 'High' });
    const html = renderToStaticMarkup(
      createElement(GanttRow, {
        ...defaultProps,
        row,
        visibleColumns: ['id', 'task', 'priority'],
        rowInlineEdit: {
          loadWorkflowStates: vi.fn(() => Promise.resolve([])),
          loadAssignableUsers: vi.fn(() => Promise.resolve([])),
          loadProjectStatuses: vi.fn(() => Promise.resolve([])),
          setStatus: vi.fn(() => Promise.resolve()),
          setAssignee: vi.fn(() => Promise.resolve()),
          setPriority: vi.fn(() => Promise.resolve()),
          renameRow: vi.fn(() => Promise.resolve()),
        },
      }),
    );

    expect(html).toContain('data-priority-cell="row-1"');
    expect(html).toContain('Change priority, currently High');
    expect(html).toContain('data-non-issue-bar="true"');
  });

  it('areGanttRowPropsEqual preserves memoization for unchanged rows and detects field or dependency-column updates', () => {
    const rowA = makeRow({ rowKey: 'proj:1', kind: 'project', isExpanded: false, blocks: [], blockedBy: [] });
    const rowAClone = makeRow({ rowKey: 'proj:1', kind: 'project', isExpanded: false, blocks: [], blockedBy: [] });
    const rowChangedProj = makeRow({
      rowKey: 'proj:1',
      kind: 'project',
      projectName: 'Renamed Project',
      blocks: [],
      blockedBy: [],
    });

    const base = {
      ...defaultProps,
      row: rowA,
      visibleColumns: DEFAULT_VISIBLE_COLUMNS,
      allKnownTasks: [] as Task[],
      taskByIdMap: new Map<string, Task>(),
    };
    const areGanttRowPropsEqual = (
      GanttRow as unknown as { compare: (prev: typeof base, next: typeof base) => boolean }
    ).compare;
    expect(areGanttRowPropsEqual(base, { ...base, row: rowAClone })).toBe(true);
    expect(areGanttRowPropsEqual(base, { ...base, row: rowChangedProj })).toBe(false);
    expect(areGanttRowPropsEqual(base, { ...base, row: { ...rowAClone, isAutoExpanded: true } })).toBe(false);

    // Issue row with dependency columns visible must re-render when allKnownTasks changes even if blocks/blockedBy are empty
    const issueRow = makeRow({ rowKey: 'ENG-1', kind: 'issue', blocks: [], blockedBy: [] });
    const issueProps = {
      ...base,
      row: issueRow,
      visibleColumns: ['id', 'task', 'blockedBy'] as typeof DEFAULT_VISIBLE_COLUMNS,
    };
    expect(
      areGanttRowPropsEqual(issueProps, {
        ...issueProps,
        row: makeRow({ rowKey: 'ENG-1', kind: 'issue', blocks: [], blockedBy: [] }),
        allKnownTasks: [makeTask()],
      }),
    ).toBe(false);

    // Issue row with stable getter refs skips re-render when unrelated tasks change, and project row checks projectTasks
    const stableGetAll = () => [] as Task[];
    const stableGetMap = () => new Map<string, Task>();
    const issueWithGetters = {
      ...defaultProps,
      row: makeRow({ rowKey: 'ENG-1', kind: 'issue', blocks: [], blockedBy: [] }),
      visibleColumns: ['id', 'task', 'blockedBy'] as typeof DEFAULT_VISIBLE_COLUMNS,
      getAllKnownTasks: stableGetAll,
      getTaskByIdMap: stableGetMap,
    };
    expect(
      areGanttRowPropsEqual(
        issueWithGetters as unknown as typeof base,
        {
          ...issueWithGetters,
          row: makeRow({ rowKey: 'ENG-1', kind: 'issue', blocks: [], blockedBy: [] }),
        } as unknown as typeof base,
      ),
    ).toBe(true);

    const projTasksA = [makeTask({ projectId: 'p-1' })];
    const projTasksB = [makeTask({ projectId: 'p-1', title: 'Updated' })];
    const projProps = {
      ...defaultProps,
      row: makeRow({ rowKey: 'proj:p-1', kind: 'project', projectId: 'p-1' }),
      visibleColumns: DEFAULT_VISIBLE_COLUMNS,
      showInlineMilestones: true,
      projectTasks: projTasksA,
    };
    expect(
      areGanttRowPropsEqual(
        projProps as unknown as typeof base,
        {
          ...projProps,
          row: makeRow({ rowKey: 'proj:p-1', kind: 'project', projectId: 'p-1' }),
          projectTasks: projTasksA,
        } as unknown as typeof base,
      ),
    ).toBe(true);
    expect(
      areGanttRowPropsEqual(
        projProps as unknown as typeof base,
        {
          ...projProps,
          row: makeRow({ rowKey: 'proj:p-1', kind: 'project', projectId: 'p-1' }),
          projectTasks: projTasksB,
        } as unknown as typeof base,
      ),
    ).toBe(false);
  });

  it('uses calendar days and "days" wording for Project/Initiative duration and keeps single-milestone label visible', () => {
    // 2026-05-05 (Tue) -> 2026-05-14 (Thu) = 10 calendar days (includes Sat/Sun May 9-10)
    const projRow = makeRow({
      rowKey: 'proj:1',
      kind: 'project',
      id: 'PROJ',
      startDate: '2026-05-05',
      due: '2026-05-14',
      milestones: [{ id: 'ms-only', name: 'Core GA', targetDate: '2026-05-10' }],
    });
    const html = renderToStaticMarkup(
      createElement(GanttRow, {
        ...defaultProps,
        row: projRow,
        visibleColumns: ['id', 'task', 'duration'],
        showInlineMilestones: true,
        onRescheduleRow: vi.fn(() => Promise.resolve()),
      }),
    );

    expect(html).toContain('10d');
    expect(html).toContain('10 days');
    expect(html).not.toContain('workday');
    expect(html).toContain('Core GA');
  });

  it('uses container-aware locked chevron tooltips when toggleLocked is true', () => {
    const issueHtml = renderToStaticMarkup(
      createElement(GanttRow, {
        ...defaultProps,
        row: makeRow({ rowKey: 'ENG-1', kind: 'issue', isExpandable: true, isExpanded: true, childCount: 2 }),
        showTreeGutter: true,
        toggleLocked: true,
        onToggleCollapse: vi.fn(),
      }),
    );
    expect(issueHtml).toContain('title="Sub-issues stay expanded while filtering"');
    expect(issueHtml).toContain('disabled=""');

    const projHtml = renderToStaticMarkup(
      createElement(GanttRow, {
        ...defaultProps,
        row: makeRow({
          rowKey: 'proj:p-1',
          kind: 'project',
          isExpandable: true,
          isExpanded: true,
          isAutoExpanded: true,
          childCount: 2,
        }),
        showTreeGutter: true,
        toggleLocked: true,
        onToggleCollapse: vi.fn(),
      }),
    );
    expect(projHtml).toContain('title="Matching items stay expanded while filtering"');
    expect(projHtml).toContain('disabled=""');

    const initHtml = renderToStaticMarkup(
      createElement(GanttRow, {
        ...defaultProps,
        row: makeRow({
          rowKey: 'init:i-1',
          kind: 'initiative',
          isExpandable: true,
          isExpanded: true,
          isAutoExpanded: true,
          childCount: 2,
        }),
        showTreeGutter: true,
        toggleLocked: true,
        onToggleCollapse: vi.fn(),
      }),
    );
    expect(initHtml).toContain('title="Matching items stay expanded while filtering"');
    expect(initHtml).toContain('disabled=""');
  });

  it('adds role="img" and aria-label on dependency-violation warning triangle', () => {
    const row = makeIssueRow({ blockedBy: ['ENG-10'] });
    const html = renderToStaticMarkup(
      createElement(GanttRow, {
        ...defaultProps,
        row,
        depViolation: ['ENG-10'],
      }),
    );

    expect(html).toContain('role="img"');
    expect(html).toContain('aria-label="Starts before ENG-10 is due — dependency may be violated"');
  });
});

describe('GanttRow - Bar drag Escape cancel, unmount cleanup, and left-edge clamping (IT-204)', () => {
  function mountRow(props: Partial<React.ComponentProps<typeof GanttRow>> = {}) {
    (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
    const table = document.createElement('table');
    const tbody = document.createElement('tbody');
    table.appendChild(tbody);
    document.body.appendChild(table);
    const root = createRoot(tbody);
    const row = makeIssueRow({ startDate: '2026-05-05', due: '2026-05-10' });

    const render = async (overrideProps: Partial<React.ComponentProps<typeof GanttRow>> = {}) => {
      await act(async () => {
        await Promise.resolve();
        root.render(
          createElement(GanttRow, {
            ...defaultProps,
            row,
            onReschedule: vi.fn(() => Promise.resolve()),
            onRescheduleStart: vi.fn(() => Promise.resolve()),
            onRescheduleRange: vi.fn(() => Promise.resolve()),
            ...props,
            ...overrideProps,
          }),
        );
      });
    };

    const cleanup = async () => {
      await act(async () => {
        await Promise.resolve();
        root.unmount();
      });
      table.remove();
      document.body.style.cursor = '';
    };

    return { tbody, render, cleanup };
  }

  it('visually clamps left-edge (start) drag to <= dueDate in bar geometry and preview label', async () => {
    // 2026-05-05 (day 4, left=80) to 2026-05-10 (day 9, right=200), barWidth=120px at dayWidth=20
    const onRescheduleStart = vi.fn(() => Promise.resolve());
    const { tbody, render, cleanup } = mountRow({ onRescheduleStart });
    try {
      await render();
      const startHandle = tbody.querySelector<HTMLElement>('[data-resize-edge="start"]');
      const bar = tbody.querySelector<HTMLElement>('[data-task-bar="ENG-1"]');
      const barWrapper = bar?.parentElement ?? null;
      expect(startHandle).not.toBeNull();
      expect(bar).not.toBeNull();
      expect(barWrapper).not.toBeNull();
      if (!startHandle || !bar || !barWrapper) return;

      await act(async () => {
        await Promise.resolve();
        startHandle.dispatchEvent(new MouseEvent('mousedown', { bubbles: true, clientX: 100 }));
      });
      expect(document.body.style.cursor).toBe('col-resize');

      // Drag left edge far to the right (+200px = +10 days, past May 10 due date)
      await act(async () => {
        await Promise.resolve();
        document.dispatchEvent(new MouseEvent('mousemove', { bubbles: true, clientX: 300 }));
      });

      // Clamped to 1 day ending on May 10: left = 80 + (120 - 20) = 180px, width = 20px
      expect(barWrapper.style.left).toBe('180px');
      expect(bar.style.width).toBe('20px');

      // Release mouse -> onUp guards nextStart > item.due and does not reschedule
      await act(async () => {
        await Promise.resolve();
        document.dispatchEvent(new MouseEvent('mouseup', { bubbles: true, clientX: 300 }));
      });
      expect(onRescheduleStart).not.toHaveBeenCalled();
      expect(document.body.style.cursor).toBe('');

      // Check clamping at dayWidth=30 (6-day bar: day 4..9 -> left=120, width=180, right=300)
      await render({ dayWidth: 30 });
      const wideHandle = tbody.querySelector<HTMLElement>('[data-resize-edge="start"]');
      const wideBar = tbody.querySelector<HTMLElement>('[data-task-bar="ENG-1"]');
      const wideWrapper = wideBar?.parentElement ?? null;
      expect(wideHandle).not.toBeNull();
      expect(wideBar).not.toBeNull();
      expect(wideWrapper).not.toBeNull();
      if (!wideHandle || !wideBar || !wideWrapper) return;
      await act(async () => {
        await Promise.resolve();
        wideHandle.dispatchEvent(new MouseEvent('mousedown', { bubbles: true, clientX: 100 }));
      });
      // Drag +4 days (+120px) -> May 9..May 10 (width=60 >= 54, label visible inside bar)
      await act(async () => {
        await Promise.resolve();
        document.dispatchEvent(new MouseEvent('mousemove', { bubbles: true, clientX: 220 }));
      });
      expect(wideBar.textContent).toContain('May 9');
      // Drag +10 days (+300px, past May 10) -> clamped to May 10 (left=270, width=30, never shows May 15)
      await act(async () => {
        await Promise.resolve();
        document.dispatchEvent(new MouseEvent('mousemove', { bubbles: true, clientX: 400 }));
      });
      expect(wideWrapper.style.left).toBe('270px');
      expect(wideBar.style.width).toBe('30px');
      expect(wideBar.textContent).not.toContain('May 15');

      await act(async () => {
        await Promise.resolve();
        window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }));
      });
      expect(document.body.style.cursor).toBe('');
    } finally {
      await cleanup();
    }
  });

  it('cancels right-edge, left-edge, and move drags on Escape without calling reschedule handlers', async () => {
    const onReschedule = vi.fn(() => Promise.resolve());
    const onRescheduleStart = vi.fn(() => Promise.resolve());
    const onRescheduleRange = vi.fn(() => Promise.resolve());
    const { tbody, render, cleanup } = mountRow({ onReschedule, onRescheduleStart, onRescheduleRange });

    try {
      await render();
      const bar = tbody.querySelector<HTMLElement>('[data-task-bar="ENG-1"]');
      const barWrapper = bar?.parentElement ?? null;
      const startHandle = tbody.querySelector<HTMLElement>('[data-resize-edge="start"]');
      const dueHandle = tbody.querySelector<HTMLElement>('[data-resize-edge="due"]');
      expect(bar).not.toBeNull();
      expect(barWrapper).not.toBeNull();
      expect(startHandle).not.toBeNull();
      expect(dueHandle).not.toBeNull();
      if (!bar || !barWrapper || !startHandle || !dueHandle) return;

      // 1. Right-edge drag -> Escape
      await act(async () => {
        await Promise.resolve();
        dueHandle.dispatchEvent(new MouseEvent('mousedown', { bubbles: true, clientX: 200 }));
      });
      await act(async () => {
        await Promise.resolve();
        document.dispatchEvent(new MouseEvent('mousemove', { bubbles: true, clientX: 260 }));
      });
      expect(bar.style.width).toBe('180px');
      await act(async () => {
        await Promise.resolve();
        window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }));
      });
      expect(bar.style.width).toBe('120px');
      expect(document.body.style.cursor).toBe('');
      await act(async () => {
        await Promise.resolve();
        document.dispatchEvent(new MouseEvent('mouseup', { bubbles: true, clientX: 260 }));
      });
      expect(onReschedule).not.toHaveBeenCalled();

      // 2. Left-edge drag -> Escape
      await act(async () => {
        await Promise.resolve();
        startHandle.dispatchEvent(new MouseEvent('mousedown', { bubbles: true, clientX: 80 }));
      });
      await act(async () => {
        await Promise.resolve();
        document.dispatchEvent(new MouseEvent('mousemove', { bubbles: true, clientX: 40 }));
      });
      expect(barWrapper.style.left).toBe('40px');
      await act(async () => {
        await Promise.resolve();
        window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }));
      });
      expect(barWrapper.style.left).toBe('80px');
      expect(document.body.style.cursor).toBe('');
      await act(async () => {
        await Promise.resolve();
        document.dispatchEvent(new MouseEvent('mouseup', { bubbles: true, clientX: 40 }));
      });
      expect(onRescheduleStart).not.toHaveBeenCalled();

      // 3. Whole-bar move -> Escape
      await act(async () => {
        await Promise.resolve();
        bar.dispatchEvent(new MouseEvent('mousedown', { bubbles: true, clientX: 120 }));
      });
      expect(document.body.style.cursor).toBe('grabbing');
      await act(async () => {
        await Promise.resolve();
        document.dispatchEvent(new MouseEvent('mousemove', { bubbles: true, clientX: 180 }));
      });
      expect(barWrapper.style.left).toBe('140px');
      await act(async () => {
        await Promise.resolve();
        window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }));
      });
      expect(barWrapper.style.left).toBe('80px');
      expect(document.body.style.cursor).toBe('');
      await act(async () => {
        await Promise.resolve();
        document.dispatchEvent(new MouseEvent('mouseup', { bubbles: true, clientX: 180 }));
      });
      expect(onRescheduleRange).not.toHaveBeenCalled();
    } finally {
      await cleanup();
    }
  });

  it('cleans up active drag listeners and restores cursor when GanttRow unmounts mid-drag', async () => {
    const onReschedule = vi.fn(() => Promise.resolve());
    const { tbody, render, cleanup } = mountRow({ onReschedule });

    await render();
    const dueHandle = tbody.querySelector<HTMLElement>('[data-resize-edge="due"]');
    expect(dueHandle).not.toBeNull();
    if (!dueHandle) return;

    await act(async () => {
      await Promise.resolve();
      dueHandle.dispatchEvent(new MouseEvent('mousedown', { bubbles: true, clientX: 200 }));
    });
    expect(document.body.style.cursor).toBe('col-resize');

    await cleanup();
    expect(document.body.style.cursor).toBe('');

    // Subsequent mouseup after unmount must not trigger reschedule
    await act(async () => {
      await Promise.resolve();
      document.dispatchEvent(new MouseEvent('mouseup', { bubbles: true, clientX: 260 }));
    });
    expect(onReschedule).not.toHaveBeenCalled();
  });
});
