// @vitest-environment happy-dom
import { act, createElement } from 'react';
import { createRoot } from 'react-dom/client';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';
import GanttChart from './GanttChart';
import { registerMilestonePanelHandlers } from './milestonePanelStore';
import { registerDetailPanelHandlers } from './detailPanelStore';
import { MAX_COLUMN_WIDTH } from '@/utils/scheduleColumns';
import type { InlineEditHandlers, Milestone, Task, Filters } from '@/types';

function makeTask(overrides: Partial<Task> = {}): Task {
  return {
    id: 'ENG-1',
    uuid: 'uuid-1',
    title: 'Sample task',
    description: '',
    due: '2026-05-15',
    startDate: '2026-05-01',
    priorityVal: 2,
    priority: 'High',
    status: 'In Progress',
    statusType: 'started',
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

const baseMilestone: Milestone = {
  id: 'ms-1',
  name: 'Beta Release',
  description: 'Initial release',
  targetDate: '2026-05-10',
  sortOrder: 1,
  createdAt: '2026-01-01T00:00:00Z',
  updatedAt: '2026-01-01T00:00:00Z',
};

function makeTestRow(t: Task): import('@/types').GanttRowItem {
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
  };
}

function withRows(props: React.ComponentProps<typeof GanttChart>): React.ComponentProps<typeof GanttChart> {
  return {
    ...props,
    rows: props.rows ?? props.tasks.map(makeTestRow),
    unscheduledRows: props.unscheduledRows ?? (props.unscheduledTasks ?? []).map(makeTestRow),
  };
}

describe('GanttChart pinned milestone row', () => {
  const defaultProps = {
    tasks: [makeTask()],
    unscheduledTasks: [],
    milestones: [],
    loading: false,
    error: '',
    dayWidth: 30,
    timeScale: 'day' as const,
  };

  it('always renders the pinned milestone row when tasks are shown, even with no milestones', () => {
    const html = renderToStaticMarkup(createElement(GanttChart, withRows({ ...defaultProps, milestones: [] })));
    expect(html).toContain('data-milestone-row');
    expect(html).toContain('Milestones');
    expect(html).not.toContain('data-milestone-diamond');
  });

  it('omits the milestone row when tasks are empty', () => {
    const html = renderToStaticMarkup(
      createElement(GanttChart, withRows({ ...defaultProps, tasks: [], milestones: [baseMilestone] })),
    );
    expect(html).not.toContain('data-milestone-row');
  });

  it('renders pinned milestone row when milestones are present within chart range', () => {
    const html = renderToStaticMarkup(
      createElement(GanttChart, withRows({ ...defaultProps, milestones: [baseMilestone] })),
    );
    expect(html).toContain('data-milestone-row');
    expect(html).toContain('data-milestone-diamond="ms-1"');
    expect(html).toContain('Milestones');
    expect(html).toContain('Beta Release');
  });

  it('renders read-only milestone diamonds without drag handles when onUpdateMilestoneDate is omitted', () => {
    const html = renderToStaticMarkup(
      createElement(GanttChart, withRows({ ...defaultProps, milestones: [baseMilestone] })),
    );
    expect(html).toContain('data-milestone-diamond="ms-1"');
    const diamondMatch = html.match(/data-milestone-diamond="ms-1"[^>]*class="([^"]*)"/);
    expect(diamondMatch?.[1]).toContain('cursor-pointer');
    expect(diamondMatch?.[1]).not.toContain('cursor-grab');
    // Tooltip does not mention dragging
    expect(html).toContain('Beta Release — 2026-05-10');
    expect(html).not.toContain('drag to reschedule');
  });

  it('renders draggable milestone diamonds when onUpdateMilestoneDate is provided', () => {
    const onUpdate = vi.fn().mockResolvedValue(undefined);
    const html = renderToStaticMarkup(
      createElement(
        GanttChart,
        withRows({
          ...defaultProps,
          milestones: [baseMilestone],
          onUpdateMilestoneDate: onUpdate,
        }),
      ),
    );
    expect(html).toContain('data-milestone-diamond="ms-1"');
    const diamondMatch = html.match(/data-milestone-diamond="ms-1"[^>]*class="([^"]*)"/);
    expect(diamondMatch?.[1]).toContain('cursor-grab');
    expect(diamondMatch?.[1]).not.toContain('cursor-pointer');
    expect(html).toContain('drag to reschedule, click for details');
  });
});

function makeUnscheduledTask(id: string, uuid: string, title: string): Task {
  return {
    id,
    uuid,
    title,
    description: '',
    due: '',
    startDate: '',
    priorityVal: 4,
    priority: 'Low',
    status: 'Backlog',
    statusType: 'backlog',
    assignee: 'Bob',
    url: `https://linear.app/test/issue/${id}`,
    teamId: 'team-1',
    blocks: [],
    blockedBy: [],
    progress: 0,
    totalChildren: 0,
    completedChildren: 0,
  };
}

describe('GanttChart unscheduled section and exports', () => {
  const baseProps = {
    tasks: [makeTask()],
    unscheduledTasks: [],
    milestones: [],
    loading: false,
    error: '',
    dayWidth: 20,
  };

  it('renders unscheduled section with data-export-hide, print:hidden, and max-h-[240px] overflow-y-auto', () => {
    const unscheduledTasks = [
      makeUnscheduledTask('ENG-101', 'u-101', 'Draft architectural proposal'),
      makeUnscheduledTask('ENG-102', 'u-102', 'Order pressure test valves'),
    ];

    const html = renderToStaticMarkup(
      createElement(
        GanttChart,
        withRows({
          ...baseProps,
          unscheduledTasks,
        }),
      ),
    );

    // Section container specifically has test id, data-export-hide, and print:hidden
    const sectionMatch = html.match(/<div[^>]*data-testid="unscheduled-section"[^>]*>/);
    expect(sectionMatch).not.toBeNull();
    expect(sectionMatch?.[0]).toContain('data-export-hide="true"');
    expect(sectionMatch?.[0]).toContain('print:hidden');

    // List container caps height and enables scrolling for long lists
    const listContainerMatch = html.match(/<div[^>]*data-testid="unscheduled-list-container"[^>]*>/);
    expect(listContainerMatch).not.toBeNull();
    expect(listContainerMatch?.[0]).toContain('max-h-[240px]');
    expect(listContainerMatch?.[0]).toContain('overflow-y-auto');

    // Shows count and tasks
    expect(html).toContain('data-testid="unscheduled-count"');
    expect(html).toContain('>2<');
    expect(html).toContain('data-testid="unscheduled-milestones-count"');
    expect(html).toContain('>0<');
    expect(html).not.toContain('no date set');
    expect(html).toContain('data-testid="unscheduled-issues-group"');
    expect(html).not.toContain('data-testid="unscheduled-milestones-group"');
    expect(html).toContain('ENG-101');
    expect(html).toContain('Draft architectural proposal');
    expect(html).toContain('ENG-102');
    expect(html).toContain('Order pressure test valves');
  });

  it('renders derived milestones on the pinned row and unscheduled milestones in a dedicated subgroup', () => {
    const derivedMilestone: Milestone = {
      id: 'ms-derived',
      name: 'Derived Beta',
      targetDate: null,
      sortOrder: 1,
    };
    const emptyMilestone: Milestone = {
      id: 'ms-empty',
      name: 'Future Phase',
      targetDate: null,
      sortOrder: 2,
    };
    const taskLinked = makeTask({ id: 'ENG-10', uuid: 'u-10', due: '2026-05-15', milestoneId: 'ms-derived' });
    const html = renderToStaticMarkup(
      createElement(
        GanttChart,
        withRows({
          ...baseProps,
          tasks: [taskLinked],
          unscheduledTasks: [],
          milestones: [derivedMilestone, emptyMilestone],
          onUpdateMilestoneDate: vi.fn().mockResolvedValue(undefined),
        }),
      ),
    );

    expect(html).toContain('data-milestone-diamond="ms-derived"');
    expect(html).toContain('data-milestone-implicit="true"');
    expect(html).toContain('~2026-05-15');
    expect(html).toContain('data-testid="unscheduled-section"');
    expect(html).toContain('data-testid="unscheduled-milestones-count"');
    expect(html).toContain('>1<');
    expect(html).toContain('data-testid="unscheduled-milestones-group"');
    expect(html).not.toContain('data-testid="unscheduled-issues-group"');
    expect(html).toContain('Future Phase');
    expect(html).toContain('Set target date');
  });

  it('renders unscheduled milestones read-only without Schedule controls when onUpdateMilestoneDate is omitted', () => {
    const emptyMilestone: Milestone = {
      id: 'ms-empty',
      name: 'Shared Empty MS',
      targetDate: null,
    };
    const html = renderToStaticMarkup(
      createElement(
        GanttChart,
        withRows({
          ...baseProps,
          tasks: [makeTask()],
          unscheduledTasks: [],
          milestones: [emptyMilestone],
        }),
      ),
    );

    expect(html).toContain('data-unscheduled-milestone="ms-empty"');
    expect(html).toContain('No target date');
    expect(html).not.toContain('Set target date');
  });

  it('renders unscheduled milestones view instead of "No tasks to display" when only unscheduled milestones exist', () => {
    const emptyMilestone: Milestone = {
      id: 'ms-only',
      name: 'Solo Unscheduled MS',
      targetDate: null,
    };
    const html = renderToStaticMarkup(
      createElement(
        GanttChart,
        withRows({
          ...baseProps,
          tasks: [],
          unscheduledTasks: [],
          milestones: [emptyMilestone],
        }),
      ),
    );

    expect(html).not.toContain('No tasks to display');
    expect(html).toContain('No issues with dates yet');
    expect(html).toContain('Solo Unscheduled MS');
    expect(html).toContain('data-testid="unscheduled-milestones-group"');
  });

  it('omits unscheduled section when there are no unscheduled tasks', () => {
    const html = renderToStaticMarkup(
      createElement(
        GanttChart,
        withRows({
          ...baseProps,
          unscheduledTasks: [],
        }),
      ),
    );

    expect(html).not.toContain('data-testid="unscheduled-section"');
    expect(html).not.toContain('Unscheduled');
  });

  it('renders "No issues with dates yet" hint banner when only unscheduled tasks exist', () => {
    const unscheduledTasks = [makeUnscheduledTask('ENG-201', 'u-201', 'Task without schedule')];

    const html = renderToStaticMarkup(
      createElement(
        GanttChart,
        withRows({
          ...baseProps,
          tasks: [],
          unscheduledTasks,
        }),
      ),
    );

    expect(html).toContain('No issues with dates yet');
    expect(html).toContain('1 issue need a due date');
    expect(html).toContain('ENG-201');
    expect(html).toContain('Task without schedule');
    // Does not render the schedule table
    expect(html).not.toContain('gantt-export-target');
    expect(html).not.toContain('<table');
  });

  it('renders "No tasks to display" when neither scheduled nor unscheduled tasks exist', () => {
    const html = renderToStaticMarkup(
      createElement(
        GanttChart,
        withRows({
          ...baseProps,
          tasks: [],
          unscheduledTasks: [],
        }),
      ),
    );

    expect(html).toContain('No tasks to display');
    expect(html).not.toContain('<table');
  });
});

describe('GanttChart column header filters', () => {
  const baseFilters: Filters = {
    search: '',
    assignee: '',
    status: '',
    dateFrom: '',
    dateTo: '',
    showCompleted: true,
  };

  const defaultProps = {
    tasks: [makeTask()],
    unscheduledTasks: [],
    milestones: [],
    loading: false,
    error: '',
    dayWidth: 30,
    timeScale: 'day' as const,
    assignees: ['Alice', 'Bob'],
    statuses: ['In Progress', 'Done'],
  };

  it('renders filter trigger buttons on filterable columns (assignee, status, due) when filters prop is provided', () => {
    const html = renderToStaticMarkup(
      createElement(
        GanttChart,
        withRows({
          ...defaultProps,
          filters: baseFilters,
          onFiltersChange: vi.fn(),
        }),
      ),
    );
    expect(html).toContain('data-testid="column-filter-assignee"');
    expect(html).toContain('data-testid="column-filter-status"');
    expect(html).toContain('data-testid="column-filter-due"');
    // Non-filterable columns like task and id have no filter trigger button
    expect(html).not.toContain('data-testid="column-filter-task"');
    expect(html).not.toContain('data-testid="column-filter-id"');
  });

  it('marks column as active when that column has an active filter', () => {
    const html = renderToStaticMarkup(
      createElement(
        GanttChart,
        withRows({
          ...defaultProps,
          filters: { ...baseFilters, assignee: 'Alice' },
          onFiltersChange: vi.fn(),
        }),
      ),
    );
    const assigneeMatch = html.match(/<th[^>]*data-column-key="assignee"[^>]*>/);
    expect(assigneeMatch).not.toBeNull();
    expect(assigneeMatch?.[0]).toContain('data-filter-active="true"');

    const statusMatch = html.match(/<th[^>]*data-column-key="status"[^>]*>/);
    expect(statusMatch).not.toBeNull();
    expect(statusMatch?.[0]).not.toContain('data-filter-active="true"');
  });

  it('marks BOTH start and due columns active when date range filter is set', () => {
    const html = renderToStaticMarkup(
      createElement(
        GanttChart,
        withRows({
          ...defaultProps,
          selectedColumns: ['task', 'start', 'due'],
          filters: { ...baseFilters, dateFrom: '2026-05-01', dateTo: '2026-05-15' },
          onFiltersChange: vi.fn(),
        }),
      ),
    );
    const startMatch = html.match(/<th[^>]*data-column-key="start"[^>]*>/);
    expect(startMatch).not.toBeNull();
    expect(startMatch?.[0]).toContain('data-filter-active="true"');

    const dueMatch = html.match(/<th[^>]*data-column-key="due"[^>]*>/);
    expect(dueMatch).not.toBeNull();
    expect(dueMatch?.[0]).toContain('data-filter-active="true"');
  });

  it('marks status column active when completed tasks are hidden', () => {
    const html = renderToStaticMarkup(
      createElement(
        GanttChart,
        withRows({
          ...defaultProps,
          filters: { ...baseFilters, showCompleted: false },
          onFiltersChange: vi.fn(),
        }),
      ),
    );
    const statusMatch = html.match(/<th[^>]*data-column-key="status"[^>]*>/);
    expect(statusMatch).not.toBeNull();
    expect(statusMatch?.[0]).toContain('data-filter-active="true"');
  });

  it('renders interactive Clear filters button in empty state when filters are active', () => {
    const onFiltersChange = vi.fn();
    const html = renderToStaticMarkup(
      createElement(
        GanttChart,
        withRows({
          ...defaultProps,
          tasks: [],
          unscheduledTasks: [],
          filters: { ...baseFilters, assignee: 'Alice' },
          onFiltersChange,
        }),
      ),
    );
    expect(html).toContain('Clear filters');
    expect(html).toContain('<button type="button" class="px-2 py-1 bg-bg-hover');
  });

  it('renders compact search input inside task column header with accessibility, export-hide, and print:hidden attributes', () => {
    const projectHtml = renderToStaticMarkup(
      createElement(
        GanttChart,
        withRows({
          ...defaultProps,
          filters: baseFilters,
          onFiltersChange: vi.fn(),
        }),
      ),
    );
    const taskHeaderMatch = projectHtml.match(/<th[^>]*data-column-key="task"[^>]*>[\s\S]*?<\/th>/);
    expect(taskHeaderMatch).not.toBeNull();
    const taskHeaderHtml = taskHeaderMatch?.[0] ?? '';
    expect(taskHeaderHtml).toContain('type="search"');
    expect(taskHeaderHtml).toContain('data-search-input="true"');
    expect(taskHeaderHtml).toContain('aria-label="Search tasks…"');
    expect(taskHeaderHtml).toContain('data-export-hide="true"');
    expect(taskHeaderHtml).toContain('print:hidden');
    expect(taskHeaderHtml).not.toContain('aria-label="Clear search"');

    const initiativeHtml = renderToStaticMarkup(
      createElement(
        GanttChart,
        withRows({
          ...defaultProps,
          activeScope: { kind: 'initiative', id: 'init-1' },
          filters: { ...baseFilters, search: 'valve' },
          onFiltersChange: vi.fn(),
        }),
      ),
    );
    const initTaskHeader = initiativeHtml.match(/<th[^>]*data-column-key="task"[^>]*>[\s\S]*?<\/th>/)?.[0] ?? '';
    expect(initTaskHeader).toContain('Item');
    expect(initTaskHeader).toContain('aria-label="Search items…"');
    expect(initTaskHeader).toContain('aria-label="Clear search"');
  });

  it('keeps ColumnPicker, Issue label, and search input together when id column is hidden', () => {
    const html = renderToStaticMarkup(
      createElement(
        GanttChart,
        withRows({
          ...defaultProps,
          selectedColumns: ['task', 'due'],
          filters: baseFilters,
          onFiltersChange: vi.fn(),
        }),
      ),
    );
    const taskHeader = html.match(/<th[^>]*data-column-key="task"[^>]*>[\s\S]*?<\/th>/)?.[0] ?? '';
    expect(taskHeader).toContain('data-frozen="true"');
    expect(taskHeader).toMatch(/left:0(?:px)?(?:;|")/);
    expect(taskHeader).toContain('Issue');
    expect(taskHeader).toContain('aria-label="Choose columns"');
    expect(taskHeader).toContain('data-search-input="true"');
  });

  it('updates and clears filters.search from the task column header search input', async () => {
    vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
    const host = document.createElement('div');
    document.body.appendChild(host);
    const root = createRoot(host);
    const onFiltersChange = vi.fn();

    try {
      await act(async () => {
        await Promise.resolve();
        root.render(
          createElement(
            GanttChart,
            withRows({
              ...defaultProps,
              filters: { ...baseFilters, search: 'manifold' },
              onFiltersChange,
            }),
          ),
        );
      });

      const input = host.querySelector<HTMLInputElement>('th[data-column-key="task"] input[data-search-input="true"]');
      expect(input).not.toBeNull();
      expect(input?.value).toBe('manifold');
      if (!input) return;

      await act(async () => {
        await Promise.resolve();
        Reflect.set(HTMLInputElement.prototype, 'value', 'valve', input);
        input.dispatchEvent(new Event('input', { bubbles: true }));
      });
      expect(onFiltersChange).toHaveBeenCalledWith({ ...baseFilters, search: 'valve' });

      const clearBtn = host.querySelector<HTMLButtonElement>(
        'th[data-column-key="task"] button[aria-label="Clear search"]',
      );
      expect(clearBtn).not.toBeNull();
      await act(async () => {
        await Promise.resolve();
        clearBtn?.dispatchEvent(new MouseEvent('click', { bubbles: true }));
      });
      expect(onFiltersChange).toHaveBeenCalledWith({ ...baseFilters, search: '' });
    } finally {
      await act(async () => {
        await Promise.resolve();
        root.unmount();
      });
      host.remove();
      vi.unstubAllGlobals();
    }
  });
});

describe('GanttChart project grouping (IT-172)', () => {
  const localTask = makeTask({
    id: 'COMM-1',
    uuid: 'u-comm-1',
    projectId: 'proj-1',
    projectName: 'Commissioning',
    startDate: '2026-05-01',
    due: '2026-05-15',
  });
  const extTask = makeTask({
    id: 'CTRL-1',
    uuid: 'u-ctrl-1',
    isExternal: true,
    projectId: 'proj-2',
    projectName: 'Controls',
    startDate: '2026-05-03',
    due: '2026-05-12',
  });

  it('groups rows by project, hides the top milestone row, and renders project summary bars + milestones when 2+ projects are visible', () => {
    const html = renderToStaticMarkup(
      createElement(
        GanttChart,
        withRows({
          tasks: [localTask, extTask],
          unscheduledTasks: [],
          milestones: [baseMilestone],
          projectId: 'proj-1',
          projectName: 'Commissioning',
          projectStartDate: '2026-05-01',
          projectTargetDate: '2026-05-20',
          externalProjects: [
            {
              id: 'proj-2',
              name: 'Controls',
              startDate: '2026-05-02',
              targetDate: '2026-05-18',
              milestones: [{ id: 'ms-ext-1', name: 'PLC Freeze', targetDate: '2026-05-11' }],
            },
          ],
          loading: false,
          error: '',
          dayWidth: 30,
        }),
      ),
    );

    expect(html).not.toContain('data-milestone-row');
    expect(html).toContain('data-project-group="proj-1"');
    expect(html).toContain('data-project-group="proj-2"');
    expect(html).toContain('data-project-summary-bar="proj-1"');
    expect(html).toContain('data-project-summary-bar="proj-2"');
    expect(html).toContain('data-task-bar="project-group:proj-1"');
    expect(html).toContain('data-task-bar="project-group:proj-2"');
    expect(html).toContain('data-milestone-diamond="ms-1"');
    expect(html).toContain('data-milestone-diamond="ms-ext-1"');
    expect(html).toContain('PLC Freeze');
    expect(html).not.toContain('data-external-project-jump');
  });

  it('groups unscheduled issues and milestones by project when 2+ projects have unscheduled items', () => {
    const html = renderToStaticMarkup(
      createElement(
        GanttChart,
        withRows({
          tasks: [localTask, extTask],
          unscheduledTasks: [makeUnscheduledTask('COMM-2', 'u-comm-2', 'Local Unsched')],
          externalUnscheduledTasks: [
            makeTask({
              id: 'CTRL-2',
              uuid: 'u-ctrl-2',
              title: 'Ext Unsched',
              due: '',
              startDate: null,
              isExternal: true,
              projectId: 'proj-2',
              projectName: 'Controls',
            }),
          ],
          milestones: [{ id: 'ms-unsched', name: 'Local Unsched MS', targetDate: null }],
          projectId: 'proj-1',
          projectName: 'Commissioning',
          externalProjects: [
            {
              id: 'proj-2',
              name: 'Controls',
              startDate: null,
              targetDate: null,
              milestones: [{ id: 'ms-ext-unsched', name: 'Controls Unsched MS', targetDate: null }],
            },
          ],
          loading: false,
          error: '',
          dayWidth: 30,
        }),
      ),
    );

    expect(html).toContain('data-unscheduled-project-group="proj-1"');
    expect(html).toContain('data-unscheduled-project-group="proj-2"');
    expect(html).toContain('Local Unsched MS');
    expect(html).toContain('Controls Unsched MS');
  });

  it('stays flat with the top milestone row when only 1 project is visible', () => {
    const html = renderToStaticMarkup(
      createElement(
        GanttChart,
        withRows({
          tasks: [localTask],
          unscheduledTasks: [],
          milestones: [baseMilestone],
          projectId: 'proj-1',
          projectName: 'Commissioning',
          loading: false,
          error: '',
          dayWidth: 30,
        }),
      ),
    );

    expect(html).toContain('data-milestone-row');
    expect(html).not.toContain('data-project-group=');
  });
});

describe('GanttChart dependency columns and connection dots', () => {
  const inlineEdit: InlineEditHandlers = {
    loadWorkflowStates: vi.fn().mockResolvedValue([]),
    loadAssignableUsers: vi.fn().mockResolvedValue([]),
    setStatus: vi.fn().mockResolvedValue(undefined),
    setAssignee: vi.fn().mockResolvedValue(undefined),
    renameTask: vi.fn().mockResolvedValue(undefined),
  };

  it('passes taskByIdMap and dependency handlers cleanly and renders duration, blockedBy, and blocks columns', () => {
    const blocker = makeTask({
      id: 'ENG-10',
      uuid: 'uuid-10',
      title: 'Blocker task',
      blocks: ['ENG-1'],
    });
    const blocked = makeTask({
      id: 'ENG-1',
      uuid: 'uuid-1',
      title: 'Target task',
      blockedBy: ['ENG-10'],
      blocks: ['ENG-20'],
    });
    const externalKnown = makeTask({
      id: 'ENG-20',
      uuid: 'uuid-20',
      title: 'Downstream external',
      isExternal: true,
      projectId: 'proj-2',
      projectName: 'External',
    });

    const html = renderToStaticMarkup(
      createElement(
        GanttChart,
        withRows({
          tasks: [blocker, blocked],
          allKnownTasks: [blocker, blocked, externalKnown],
          unscheduledTasks: [],
          milestones: [],
          loading: false,
          error: '',
          dayWidth: 30,
          selectedColumns: ['id', 'task', 'duration', 'blockedBy', 'blocks'],
          inlineEdit,
          onCreateRelation: vi.fn().mockResolvedValue(undefined),
          onCreateRelationsByIdentifiers: vi.fn().mockResolvedValue({ added: [], failed: [] }),
          onRemoveRelation: vi.fn().mockResolvedValue(undefined),
        }),
      ),
    );

    expect(html).toContain('<th data-column-key="duration"');
    expect(html).toContain('<th data-column-key="blockedBy"');
    expect(html).toContain('<th data-column-key="blocks"');
    expect(html).toContain('<td data-column-key="duration"');
    expect(html).toContain('<td data-column-key="blockedBy"');
    expect(html).toContain('<td data-column-key="blocks"');
  });

  it('renders data-project-summary-bar alongside data-task-bar without data-connect-dot on summary bars', () => {
    const localTask = makeTask({
      id: 'COMM-1',
      uuid: 'u-comm-1',
      projectId: 'proj-1',
      projectName: 'Commissioning',
      startDate: '2026-05-01',
      due: '2026-05-15',
    });
    const extTask = makeTask({
      id: 'CTRL-1',
      uuid: 'u-ctrl-1',
      isExternal: true,
      projectId: 'proj-2',
      projectName: 'Controls',
      startDate: '2026-05-03',
      due: '2026-05-12',
    });

    const html = renderToStaticMarkup(
      createElement(
        GanttChart,
        withRows({
          tasks: [localTask, extTask],
          unscheduledTasks: [],
          milestones: [baseMilestone],
          projectId: 'proj-1',
          projectName: 'Commissioning',
          projectStartDate: '2026-05-01',
          projectTargetDate: '2026-05-20',
          externalProjects: [
            {
              id: 'proj-2',
              name: 'Controls',
              startDate: '2026-05-02',
              targetDate: '2026-05-18',
              milestones: [{ id: 'ms-ext-1', name: 'PLC Freeze', targetDate: '2026-05-11' }],
            },
          ],
          loading: false,
          error: '',
          dayWidth: 30,
          onCreateRelation: vi.fn().mockResolvedValue(undefined),
        }),
      ),
    );

    const summaryBarMatch = html.match(/<div[^>]*data-project-summary-bar="proj-1"[^>]*>/);
    expect(summaryBarMatch).not.toBeNull();
    expect(summaryBarMatch?.[0]).toContain('data-task-bar="project-group:proj-1"');

    const projectGroupRowMatch = html.match(/<tr[^>]*data-project-group="proj-1"[\s\S]*?<\/tr>/);
    expect(projectGroupRowMatch).not.toBeNull();
    expect(projectGroupRowMatch?.[0]).toContain('data-project-summary-bar="proj-1"');
    expect(projectGroupRowMatch?.[0]).not.toContain('data-connect-dot');
  });

  it('renders both blockedBy and blocks connection dots on editable task bars and omits them in read-only mode', () => {
    const editableHtml = renderToStaticMarkup(
      createElement(
        GanttChart,
        withRows({
          tasks: [makeTask({ id: 'ENG-1', uuid: 'uuid-1' })],
          unscheduledTasks: [],
          milestones: [],
          loading: false,
          error: '',
          dayWidth: 30,
          onCreateRelation: vi.fn().mockResolvedValue(undefined),
        }),
      ),
    );

    expect(editableHtml).toContain('data-connect-dot="blockedBy"');
    expect(editableHtml).toContain('data-connect-dot="blocks"');

    const readOnlyHtml = renderToStaticMarkup(
      createElement(
        GanttChart,
        withRows({
          tasks: [makeTask({ id: 'ENG-1', uuid: 'uuid-1' })],
          unscheduledTasks: [],
          milestones: [],
          loading: false,
          error: '',
          dayWidth: 30,
        }),
      ),
    );

    expect(readOnlyHtml).not.toContain('data-connect-dot="blockedBy"');
    expect(readOnlyHtml).not.toContain('data-connect-dot="blocks"');
  });
});

describe('GanttChart unified tree, unscheduled parity, and quarter scale (IT-187)', () => {
  it('renders external unscheduled tasks in unified project scope when ungrouped (count matches list)', () => {
    const extUnsched = makeTask({
      id: 'EXT-U1',
      uuid: 'u-ext-u1',
      title: 'External Undated',
      due: '',
      startDate: null,
      isExternal: true,
      isUnscheduledExternal: true,
      projectId: 'proj-ext',
      projectName: 'Controls',
    });

    const html = renderToStaticMarkup(
      createElement(GanttChart, {
        tasks: [makeTask({ id: 'ENG-1', uuid: 'u-1', projectId: 'proj-1', projectName: 'Alpha' })],
        unscheduledTasks: [],
        externalUnscheduledTasks: [extUnsched],
        externalProjects: [{ id: 'proj-ext', name: 'Controls', startDate: null, targetDate: null, milestones: [] }],
        milestones: [],
        loading: false,
        error: '',
        dayWidth: 28,
        activeScope: { kind: 'project', id: 'proj-1' },
        rows: [
          {
            rowKey: 'ENG-1',
            kind: 'issue',
            id: 'ENG-1',
            uuid: 'u-1',
            title: 'Task 1',
            description: '',
            startDate: '2026-05-01',
            due: '2026-05-10',
            status: 'Todo',
            statusType: 'unstarted',
            priorityVal: 2,
            priority: 'High',
            assignee: 'Alice',
            assigneeId: 'user-1',
            url: '',
            depth: 0,
            childCount: 0,
            isExpandable: false,
            isExpanded: false,
            teamId: 'team-1',
            projectId: 'proj-1',
            projectName: 'Alpha',
            blocks: [],
            blockedBy: [],
            progress: 0,
            totalChildren: 0,
            completedChildren: 0,
          },
        ],
        unscheduledRows: [],
      }),
    );

    expect(html).toMatch(/data-testid="unscheduled-count"[^>]*>1<\/span>/);
    expect(html).toContain('EXT-U1');
    expect(html).toContain('External Undated');
  });

  it('renders initiative scope with quarter headers, shared grid backdrop, and keeps project collapse toggles unlocked while filtering', () => {
    const html = renderToStaticMarkup(
      createElement(GanttChart, {
        tasks: [],
        unscheduledTasks: [],
        milestones: [],
        loading: false,
        error: '',
        dayWidth: 1,
        timeScale: 'quarter',
        ignoreCollapsed: true,
        activeScope: { kind: 'initiative', id: 'init-1' },
        onToggleExpand: vi.fn(),
        rows: [
          {
            rowKey: 'proj:p-1',
            kind: 'project',
            id: 'PROJ',
            uuid: 'p-1',
            title: 'Reactor Core',
            description: '',
            startDate: '2026-01-01',
            due: '2028-12-31',
            status: 'Active',
            statusType: 'started',
            priorityVal: 1,
            priority: 'Urgent',
            assignee: 'Bob',
            assigneeId: 'u-2',
            url: '',
            depth: 0,
            childCount: 2,
            isExpandable: true,
            isExpanded: false,
            teamId: '',
            projectId: 'p-1',
            projectName: 'Reactor Core',
            blocks: [],
            blockedBy: [],
            progress: 0,
            totalChildren: 2,
            completedChildren: 0,
          },
        ],
        unscheduledRows: [],
      }),
    );

    expect(html).toContain('Q1');
    expect(html).toContain('data-shared-grid-backdrop');
    expect(html).toContain('data-non-issue-bar="true"');
    // Collapsed project toggle must NOT be disabled when ignoreCollapsed is true
    const toggleMatch = html.match(/<button[^>]*data-collapse-toggle="proj:p-1"[^>]*>/);
    expect(toggleMatch).not.toBeNull();
    expect(toggleMatch?.[0]).not.toContain('disabled=""');
    expect(toggleMatch?.[0]).not.toContain('disabled ');
  });

  it('matches grouped unscheduled count to filtered grouped items when a search filter is active', () => {
    const u1 = makeTask({
      id: 'ENG-10',
      uuid: 'u-10',
      title: 'Valve check',
      due: '',
      startDate: null,
      projectId: 'proj-1',
      projectName: 'Alpha',
    });
    const u2 = makeTask({
      id: 'ENG-11',
      uuid: 'u-11',
      title: 'Other task',
      due: '',
      startDate: null,
      projectId: 'proj-1',
      projectName: 'Alpha',
    });
    const extU = makeTask({
      id: 'EXT-10',
      uuid: 'u-ext-10',
      title: 'Valve wiring',
      due: '',
      startDate: null,
      isExternal: true,
      isUnscheduledExternal: true,
      projectId: 'proj-ext',
      projectName: 'Controls',
    });

    const html = renderToStaticMarkup(
      createElement(GanttChart, {
        tasks: [
          makeTask({ id: 'ENG-1', uuid: 'u-1', title: 'Valve scheduled', projectId: 'proj-1', projectName: 'Alpha' }),
        ],
        unscheduledTasks: [u1, u2],
        externalUnscheduledTasks: [extU],
        externalProjects: [{ id: 'proj-ext', name: 'Controls', startDate: null, targetDate: null, milestones: [] }],
        milestones: [],
        loading: false,
        error: '',
        dayWidth: 28,
        filters: { assignee: '', status: '', search: 'valve', dateFrom: '', dateTo: '', showCompleted: true },
        activeScope: { kind: 'project', id: 'proj-1' },
        rows: [
          {
            rowKey: 'ENG-1',
            kind: 'issue',
            id: 'ENG-1',
            uuid: 'u-1',
            title: 'Valve scheduled',
            description: '',
            startDate: '2026-05-01',
            due: '2026-05-10',
            status: 'Todo',
            statusType: 'unstarted',
            priorityVal: 2,
            priority: 'High',
            assignee: 'Alice',
            assigneeId: 'user-1',
            url: '',
            depth: 0,
            childCount: 0,
            isExpandable: false,
            isExpanded: false,
            teamId: 'team-1',
            projectId: 'proj-1',
            projectName: 'Alpha',
            blocks: [],
            blockedBy: [],
            progress: 0,
            totalChildren: 0,
            completedChildren: 0,
          },
        ],
        unscheduledRows: [],
      }),
    );

    expect(html).toMatch(/data-testid="unscheduled-count"[^>]*>2<\/span>/);
    expect(html).toContain('ENG-10');
    expect(html).toContain('EXT-10');
    expect(html).not.toContain('ENG-11');
  });

  it('does not leak unscheduled drawer filters into milestone issue grouping or issuesByMilestone', async () => {
    const msTaskSched = makeTask({
      id: 'ENG-1',
      uuid: 'u-1',
      title: 'Feature alpha',
      milestoneId: 'ms-1',
      projectId: 'proj-1',
      projectName: 'Alpha',
    });
    const msTaskFilteredSched = makeTask({
      id: 'ENG-3',
      uuid: 'u-3',
      title: 'Unrelated scheduled',
      due: '2026-05-18',
      milestoneId: 'ms-1',
      projectId: 'proj-1',
      projectName: 'Alpha',
    });
    const msTaskUnsched = makeTask({
      id: 'ENG-2',
      uuid: 'u-2',
      title: 'Unrelated undated',
      due: '',
      startDate: null,
      milestoneId: 'ms-1',
      projectId: 'proj-1',
      projectName: 'Alpha',
    });
    const chartProps = {
      tasks: [msTaskSched],
      milestoneTasks: [msTaskSched, msTaskFilteredSched],
      unscheduledTasks: [msTaskUnsched],
      milestones: [{ id: 'ms-1', name: 'Release', targetDate: null }],
      loading: false,
      error: '',
      dayWidth: 28,
      filters: { assignee: '', status: '', search: 'feature', dateFrom: '', dateTo: '', showCompleted: true },
      activeScope: { kind: 'project' as const, id: 'proj-1' },
      rows: [
        {
          rowKey: 'ENG-1',
          kind: 'issue' as const,
          id: 'ENG-1',
          uuid: 'u-1',
          title: 'Feature alpha',
          description: '',
          startDate: '2026-05-01',
          due: '2026-05-10',
          status: 'Todo',
          statusType: 'unstarted',
          priorityVal: 2,
          priority: 'High',
          assignee: 'Alice',
          assigneeId: 'user-1',
          url: '',
          depth: 0,
          childCount: 0,
          isExpandable: false,
          isExpanded: false,
          teamId: 'team-1',
          projectId: 'proj-1',
          projectName: 'Alpha',
          blocks: [],
          blockedBy: [],
          progress: 0,
          totalChildren: 0,
          completedChildren: 0,
        },
      ],
      unscheduledRows: [],
    };
    const html = renderToStaticMarkup(createElement(GanttChart, chartProps));

    // Filtered out of the Unscheduled drawer, so section doesn't show ENG-2
    expect(html).not.toContain('ENG-2');
    // Milestone diamond derives count from all assigned issues (milestoneTasks + unscheduledTasks)
    expect(html).toContain('data-milestone-diamond="ms-1"');
    expect(html).toContain('estimated from 3 issues');

    // Verify issuesByMilestone handed to MilestonePanel includes all 3 unfiltered issues
    const openSpy = vi.fn();
    registerMilestonePanelHandlers(openSpy, null);
    const container = document.createElement('div');
    document.body.appendChild(container);
    const root = createRoot(container);
    try {
      await act(async () => {
        await Promise.resolve();
        root.render(createElement(GanttChart, chartProps));
      });
      const diamond = container.querySelector<HTMLElement>('[data-milestone-diamond="ms-1"]');
      expect(diamond).not.toBeNull();
      await act(async () => {
        await Promise.resolve();
        diamond?.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));
      });
      expect(openSpy).toHaveBeenCalledTimes(1);
      const passedIssues = (openSpy.mock.calls[0]?.[1] as Task[] | undefined) ?? [];
      expect(passedIssues.map((t) => t.id).sort()).toEqual(['ENG-1', 'ENG-2', 'ENG-3']);
    } finally {
      await act(async () => {
        await Promise.resolve();
        root.unmount();
      });
      container.remove();
      registerMilestonePanelHandlers(null, null);
    }
  });

  it('classifies external undated milestones from unfiltered tasks and prunes empty groups under filters', () => {
    const primarySched = makeTask({
      id: 'ENG-1',
      uuid: 'u-1',
      title: 'Valve work',
      projectId: 'proj-1',
      projectName: 'Alpha',
    });
    const primaryUnsched = makeTask({
      id: 'ENG-2',
      uuid: 'u-2',
      title: 'Unmatched primary undated',
      due: '',
      startDate: null,
      projectId: 'proj-1',
      projectName: 'Alpha',
    });
    const extUnschedAssigned = makeTask({
      id: 'EXT-U1',
      uuid: 'u-ext-1',
      title: 'Unmatched external undated',
      due: '',
      startDate: null,
      milestoneId: 'ext-ms-1',
      isExternal: true,
      isUnscheduledExternal: true,
      projectId: 'proj-ext',
      projectName: 'Controls',
    });

    const baseRow = {
      rowKey: 'ENG-1',
      kind: 'issue' as const,
      id: 'ENG-1',
      uuid: 'u-1',
      title: 'Valve work',
      description: '',
      startDate: '2026-05-01',
      due: '2026-05-10',
      status: 'Todo',
      statusType: 'unstarted',
      priorityVal: 2,
      priority: 'High',
      assignee: 'Alice',
      assigneeId: 'user-1',
      url: '',
      depth: 0,
      childCount: 0,
      isExpandable: false,
      isExpanded: false,
      teamId: 'team-1',
      projectId: 'proj-1',
      projectName: 'Alpha',
      blocks: [],
      blockedBy: [],
      progress: 0,
      totalChildren: 0,
      completedChildren: 0,
    };

    // When ext-ms-1 has an assigned (filtered-out) external unscheduled task, it must NOT be misclassified as unscheduled,
    // and both primary & external groups prune cleanly to zero unscheduled items.
    const prunedHtml = renderToStaticMarkup(
      createElement(GanttChart, {
        tasks: [primarySched],
        unscheduledTasks: [primaryUnsched],
        externalUnscheduledTasks: [extUnschedAssigned],
        externalProjects: [
          {
            id: 'proj-ext',
            name: 'Controls',
            startDate: null,
            targetDate: null,
            milestones: [{ id: 'ext-ms-1', name: 'Controls Implicit MS', targetDate: null }],
          },
        ],
        milestones: [],
        loading: false,
        error: '',
        dayWidth: 28,
        filters: { assignee: '', status: '', search: 'valve', dateFrom: '', dateTo: '', showCompleted: true },
        activeScope: { kind: 'project', id: 'proj-1' },
        rows: [baseRow],
        unscheduledRows: [],
      }),
    );

    expect(prunedHtml).not.toContain('data-testid="unscheduled-count"');
    expect(prunedHtml).not.toContain('Controls Implicit MS');
    expect(prunedHtml).not.toContain('data-unscheduled-project-group');

    // When external project has an empty undated milestone (0 assigned tasks) and primary group is empty after filtering,
    // primary empty group is pruned so only the single external milestone remains (ungrouped).
    const extOnlyMsHtml = renderToStaticMarkup(
      createElement(GanttChart, {
        tasks: [primarySched],
        unscheduledTasks: [primaryUnsched],
        externalUnscheduledTasks: [{ ...extUnschedAssigned, milestoneId: null }],
        externalProjects: [
          {
            id: 'proj-ext',
            name: 'Controls',
            startDate: null,
            targetDate: null,
            milestones: [{ id: 'ext-ms-empty', name: 'Empty External MS', targetDate: null }],
          },
        ],
        milestones: [],
        loading: false,
        error: '',
        dayWidth: 28,
        filters: { assignee: '', status: '', search: 'valve', dateFrom: '', dateTo: '', showCompleted: true },
        activeScope: { kind: 'project', id: 'proj-1' },
        rows: [baseRow],
        unscheduledRows: [],
      }),
    );

    expect(extOnlyMsHtml).toContain('data-testid="unscheduled-milestones-count"');
    expect(extOnlyMsHtml).toMatch(/data-testid="unscheduled-count"[^>]*>0<\/span>/);
    expect(extOnlyMsHtml).not.toContain('data-unscheduled-project-group="proj-1"');
    expect(extOnlyMsHtml).not.toContain('data-unscheduled-project-group="proj-ext"');
  });

  it('locks chevrons only on auto-expanded rows while keeping collapsed/unloaded and user-expanded rows unlocked', () => {
    const html = renderToStaticMarkup(
      createElement(GanttChart, {
        tasks: [],
        unscheduledTasks: [],
        milestones: [],
        loading: false,
        error: '',
        dayWidth: 2,
        timeScale: 'month',
        ignoreCollapsed: true,
        activeScope: { kind: 'initiative', id: 'init-root' },
        onToggleExpand: vi.fn(),
        rows: [
          {
            rowKey: 'init:i-auto',
            kind: 'initiative',
            id: 'I-1',
            uuid: 'i-auto',
            title: 'Auto Initiative',
            description: '',
            startDate: '2026-01-01',
            due: '2026-12-31',
            status: 'Active',
            statusType: 'started',
            priorityVal: 1,
            priority: 'Urgent',
            assignee: 'Alice',
            assigneeId: 'u-1',
            url: '',
            depth: 0,
            childCount: 1,
            isExpandable: true,
            isExpanded: true,
            isAutoExpanded: true,
            teamId: '',
            projectId: null,
            projectName: null,
            blocks: [],
            blockedBy: [],
            progress: 0,
            totalChildren: 1,
            completedChildren: 0,
          },
          {
            rowKey: 'init:i-auto/proj:p-auto',
            kind: 'project',
            id: 'PROJ',
            uuid: 'p-auto',
            title: 'Auto Project',
            description: '',
            startDate: '2026-02-01',
            due: '2026-09-30',
            status: 'Active',
            statusType: 'started',
            priorityVal: 2,
            priority: 'High',
            assignee: 'Bob',
            assigneeId: 'u-2',
            url: '',
            depth: 1,
            childCount: 1,
            isExpandable: true,
            isExpanded: true,
            isAutoExpanded: true,
            teamId: '',
            projectId: 'p-auto',
            projectName: 'Auto Project',
            blocks: [],
            blockedBy: [],
            progress: 0,
            totalChildren: 1,
            completedChildren: 0,
          },
          {
            rowKey: 'init:i-auto/proj:p-auto/ENG-1',
            kind: 'issue',
            id: 'ENG-1',
            uuid: 'u-eng-1',
            title: 'Parent Issue',
            description: '',
            startDate: '2026-03-01',
            due: '2026-04-01',
            status: 'Todo',
            statusType: 'unstarted',
            priorityVal: 2,
            priority: 'High',
            assignee: 'Alice',
            assigneeId: 'u-1',
            url: '',
            depth: 2,
            childCount: 1,
            isExpandable: true,
            isExpanded: true,
            isAutoExpanded: true,
            teamId: 't-1',
            projectId: 'p-auto',
            projectName: 'Auto Project',
            blocks: [],
            blockedBy: [],
            progress: 0,
            totalChildren: 1,
            completedChildren: 0,
          },
          {
            rowKey: 'proj:p-collapsed',
            kind: 'project',
            id: 'PROJ',
            uuid: 'p-collapsed',
            title: 'Unloaded Project',
            description: '',
            startDate: '2026-02-01',
            due: '2026-08-30',
            status: 'Planned',
            statusType: 'unstarted',
            priorityVal: 3,
            priority: 'Medium',
            assignee: 'Bob',
            assigneeId: 'u-2',
            url: '',
            depth: 0,
            childCount: 0,
            isExpandable: true,
            isExpanded: false,
            isAutoExpanded: false,
            teamId: '',
            projectId: 'p-collapsed',
            projectName: 'Unloaded Project',
            blocks: [],
            blockedBy: [],
            progress: 0,
            totalChildren: 0,
            completedChildren: 0,
          },
          {
            rowKey: 'proj:p-user',
            kind: 'project',
            id: 'PROJ',
            uuid: 'p-user',
            title: 'User Expanded Project',
            description: '',
            startDate: '2026-02-01',
            due: '2026-08-30',
            status: 'Planned',
            statusType: 'unstarted',
            priorityVal: 3,
            priority: 'Medium',
            assignee: 'Bob',
            assigneeId: 'u-2',
            url: '',
            depth: 0,
            childCount: 1,
            isExpandable: true,
            isExpanded: true,
            isAutoExpanded: false,
            teamId: '',
            projectId: 'p-user',
            projectName: 'User Expanded Project',
            blocks: [],
            blockedBy: [],
            progress: 0,
            totalChildren: 1,
            completedChildren: 0,
          },
        ],
        unscheduledRows: [],
      }),
    );

    const initToggle = html.match(/<button[^>]*data-collapse-toggle="init:i-auto"[^>]*>/)?.[0] ?? '';
    expect(initToggle).toContain('disabled=""');
    expect(initToggle).toContain('title="Matching items stay expanded while filtering"');

    const projAutoToggle = html.match(/<button[^>]*data-collapse-toggle="init:i-auto\/proj:p-auto"[^>]*>/)?.[0] ?? '';
    expect(projAutoToggle).toContain('disabled=""');
    expect(projAutoToggle).toContain('title="Matching items stay expanded while filtering"');

    const issueAutoToggle =
      html.match(/<button[^>]*data-collapse-toggle="init:i-auto\/proj:p-auto\/ENG-1"[^>]*>/)?.[0] ?? '';
    expect(issueAutoToggle).toContain('disabled=""');
    expect(issueAutoToggle).toContain('title="Sub-issues stay expanded while filtering"');

    const collapsedToggle = html.match(/<button[^>]*data-collapse-toggle="proj:p-collapsed"[^>]*>/)?.[0] ?? '';
    expect(collapsedToggle).not.toContain('disabled=""');

    const userToggle = html.match(/<button[^>]*data-collapse-toggle="proj:p-user"[^>]*>/)?.[0] ?? '';
    expect(userToggle).not.toContain('disabled=""');
  });

  it('uses unfiltered externalTasksForViolations for external milestone classification and renders single external ungrouped milestones in both drawer modes', async () => {
    const primarySched = makeTask({
      id: 'ENG-1',
      uuid: 'u-1',
      title: 'Valve work',
      projectId: 'proj-1',
      projectName: 'Alpha',
    });
    const extDatedAssigned = makeTask({
      id: 'EXT-9',
      uuid: 'u-ext-9',
      title: 'Unrelated external dated work',
      projectId: 'proj-ext',
      projectName: 'Controls',
      milestoneId: 'ext-ms-dated',
      isExternal: true,
    });
    const baseRow = {
      rowKey: 'ENG-1',
      kind: 'issue' as const,
      id: 'ENG-1',
      uuid: 'u-1',
      title: 'Valve work',
      description: '',
      startDate: '2026-05-01',
      due: '2026-05-10',
      status: 'Todo',
      statusType: 'unstarted',
      priorityVal: 2,
      priority: 'High',
      assignee: 'Alice',
      assigneeId: 'user-1',
      url: '',
      depth: 0,
      childCount: 0,
      isExpandable: false,
      isExpanded: false,
      teamId: 'team-1',
      projectId: 'proj-1',
      projectName: 'Alpha',
      blocks: [],
      blockedBy: [],
      progress: 0,
      totalChildren: 0,
      completedChildren: 0,
    };

    // App-shaped props: milestoneTasks contains only primary `tasks`, while externalTasksForViolations holds
    // unfiltered `externalTasks`. Unfiltered AND filtered views must keep ext-ms-dated out of the Unscheduled drawer.
    for (const activeFilters of [
      undefined,
      { assignee: '', status: '', search: 'valve', dateFrom: '', dateTo: '', showCompleted: true },
    ]) {
      const html = renderToStaticMarkup(
        createElement(GanttChart, {
          tasks: activeFilters ? [primarySched] : [primarySched, extDatedAssigned],
          milestoneTasks: [primarySched],
          externalTasksForViolations: [extDatedAssigned],
          unscheduledTasks: [],
          externalUnscheduledTasks: [],
          externalProjects: [
            {
              id: 'proj-ext',
              name: 'Controls',
              startDate: null,
              targetDate: null,
              milestones: [{ id: 'ext-ms-dated', name: 'Controls Dated MS', targetDate: null }],
            },
          ],
          milestones: [],
          loading: false,
          error: '',
          dayWidth: 28,
          ...(activeFilters ? { filters: activeFilters } : {}),
          activeScope: { kind: 'project', id: 'proj-1' },
          rows: [baseRow],
          unscheduledRows: [],
        }),
      );

      if (!activeFilters) {
        expect(html).toContain('data-milestone-diamond="ext-ms-dated"');
      }
      expect(html).not.toContain('data-unscheduled-milestone="ext-ms-dated"');
      expect(html).not.toContain('data-testid="unscheduled-milestones-count"');
    }

    // Empty-chart branch: single external unscheduled milestone renders read-only when allowExternalEdits is false
    const emptyChartSingleExternalMsHtml = renderToStaticMarkup(
      createElement(GanttChart, {
        tasks: [],
        milestoneTasks: [],
        unscheduledTasks: [],
        externalUnscheduledTasks: [],
        externalProjects: [
          {
            id: 'proj-ext',
            name: 'Controls',
            startDate: null,
            targetDate: null,
            milestones: [{ id: 'ext-ms-empty', name: 'Empty External MS', targetDate: null }],
          },
        ],
        milestones: [],
        loading: false,
        error: '',
        dayWidth: 28,
        activeScope: { kind: 'project', id: 'proj-1' },
        allowExternalEdits: false,
        onUpdateMilestoneDate: vi.fn(),
        rows: [],
        unscheduledRows: [],
      }),
    );

    expect(emptyChartSingleExternalMsHtml).toContain('1 milestone has no target date yet.');
    expect(emptyChartSingleExternalMsHtml).toContain('Empty External MS');
    expect(emptyChartSingleExternalMsHtml).toContain('No target date');
    expect(emptyChartSingleExternalMsHtml).not.toContain('type="date"');

    // Collapsible-drawer branch (with scheduled content): expanding the drawer renders the external milestone
    // and enforces read-only gating on both the external milestone and external unscheduled tasks.
    const extUnschedTask = makeTask({
      id: 'EXT-U2',
      uuid: 'u-ext-u2',
      title: 'External undated task',
      due: '',
      startDate: null,
      projectId: 'proj-ext',
      projectName: 'Controls',
      isExternal: true,
    });
    vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
    const host = document.createElement('div');
    document.body.appendChild(host);
    const root = createRoot(host);
    try {
      await act(async () => {
        await Promise.resolve();
        root.render(
          createElement(GanttChart, {
            tasks: [primarySched],
            milestoneTasks: [primarySched],
            unscheduledTasks: [],
            externalUnscheduledTasks: [extUnschedTask],
            externalProjects: [
              {
                id: 'proj-ext',
                name: 'Controls',
                startDate: null,
                targetDate: null,
                milestones: [{ id: 'ext-ms-empty', name: 'Empty External MS', targetDate: null }],
              },
            ],
            milestones: [],
            loading: false,
            error: '',
            dayWidth: 28,
            activeScope: { kind: 'project', id: 'proj-1' },
            allowExternalEdits: false,
            onReschedule: vi.fn(),
            onUpdateMilestoneDate: vi.fn(),
            rows: [baseRow],
            unscheduledRows: [],
          }),
        );
      });
      // unscheduledVisible defaults to true, so the collapsible drawer renders immediately
      expect(host.innerHTML).toContain('Empty External MS');
      expect(host.innerHTML).toContain('External undated task');
      expect(host.querySelector('[data-unscheduled-milestone="ext-ms-empty"]')?.textContent).toContain(
        'No target date',
      );
      expect(host.querySelector('input[type="date"]')).toBeNull();
      const taskDateBtn = host.querySelector<HTMLButtonElement>('button[aria-label="Select due date for EXT-U2"]');
      expect(taskDateBtn?.disabled).toBe(true);
      const scheduleBtn = Array.from(host.querySelectorAll('button')).find((b) => b.textContent.trim() === 'Schedule');
      expect(scheduleBtn?.disabled).toBe(true);
    } finally {
      await act(async () => {
        await Promise.resolve();
        root.unmount();
      });
      host.remove();
      vi.unstubAllGlobals();
    }
  });

  it('disables external unscheduled Schedule button in non-project scope when allowExternalEdits is false', () => {
    const extUnsched = makeTask({
      id: 'EXT-INIT-U1',
      uuid: 'u-ext-init-u1',
      title: 'External initiative unscheduled task',
      due: '',
      startDate: null,
      isExternal: true,
      isUnscheduledExternal: true,
      projectId: 'proj-ext',
      projectName: 'Controls',
    });

    const html = renderToStaticMarkup(
      createElement(GanttChart, {
        tasks: [],
        unscheduledTasks: [],
        externalUnscheduledTasks: [extUnsched],
        milestones: [],
        loading: false,
        error: '',
        dayWidth: 2,
        timeScale: 'month',
        activeScope: { kind: 'initiative', id: 'init-1' },
        allowExternalEdits: false,
        onReschedule: vi.fn(),
        onRescheduleRow: vi.fn(),
        rows: [
          {
            rowKey: 'proj:p-1',
            kind: 'project',
            id: 'PROJ',
            uuid: 'p-1',
            title: 'Alpha Project',
            description: '',
            startDate: '2026-05-01',
            due: '2026-06-01',
            status: 'Active',
            statusType: 'started',
            priorityVal: 1,
            priority: 'Urgent',
            assignee: 'Alice',
            assigneeId: 'u-1',
            url: '',
            depth: 0,
            childCount: 0,
            isExpandable: false,
            isExpanded: false,
            teamId: '',
            projectId: 'p-1',
            projectName: 'Alpha Project',
            blocks: [],
            blockedBy: [],
            progress: 0,
            totalChildren: 0,
            completedChildren: 0,
          },
        ],
        unscheduledRows: [],
      }),
    );

    expect(html).toContain('EXT-INIT-U1');
    const scheduleBtnMatch = html.match(/<button[^>]*title="Set due date"[^>]*>/);
    expect(scheduleBtnMatch).not.toBeNull();
    expect(scheduleBtnMatch?.[0]).toContain('disabled=""');
  });
});

describe('GanttChart arrow deletion and connection-drag preview (IT-195)', () => {
  it('deletes selected arrow on Delete/Backspace (ignoring inputs) and snaps/tints connection-drag preview without clobbering ring-2 ring-accent', async () => {
    const prevElementFromPointDesc = Object.getOwnPropertyDescriptor(document, 'elementFromPoint');

    vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
    vi.stubGlobal('requestAnimationFrame', (cb: FrameRequestCallback) => {
      cb(0);
      return 0;
    });
    vi.stubGlobal('cancelAnimationFrame', vi.fn());
    vi.stubGlobal(
      'ResizeObserver',
      class {
        observe = vi.fn();
        unobserve = vi.fn();
        disconnect = vi.fn();
      },
    );

    const taskA = makeTask({
      id: 'ENG-1',
      uuid: 'u-1',
      title: 'Blocker A',
      startDate: '2026-05-01',
      due: '2026-05-04',
      blocks: ['ENG-2'],
      blockedBy: [],
    });
    const taskB = makeTask({
      id: 'ENG-2',
      uuid: 'u-2',
      title: 'Target B',
      startDate: '2026-05-06',
      due: '2026-05-09',
      blocks: [],
      blockedBy: ['ENG-1'],
    });
    const taskC = makeTask({
      id: 'ENG-3',
      uuid: 'u-3',
      title: 'Task C',
      startDate: '2026-05-11',
      due: '2026-05-14',
      blocks: [],
      blockedBy: [],
    });

    const onRemoveRelation = vi.fn().mockResolvedValue(undefined);
    const onCreateRelation = vi.fn().mockResolvedValue(undefined);

    const host = document.createElement('div');
    document.body.appendChild(host);
    const root = createRoot(host);

    const rectFor = (left: number, right: number, top: number, bottom: number) =>
      ({
        left,
        right,
        top,
        bottom,
        width: right - left,
        height: bottom - top,
        x: left,
        y: top,
        toJSON: () => {},
      }) as DOMRect;

    try {
      await act(async () => {
        await Promise.resolve();
        root.render(
          createElement(
            GanttChart,
            withRows({
              tasks: [taskA, taskB, taskC],
              allKnownTasks: [taskA, taskB, taskC],
              unscheduledTasks: [],
              milestones: [],
              loading: false,
              error: '',
              dayWidth: 20,
              onRemoveRelation,
              onCreateRelation,
            }),
          ),
        );
      });

      const body = host.querySelector<HTMLDivElement>('[data-testid="gantt-chart-body"]');
      const barA = host.querySelector<HTMLDivElement>('[data-task-bar="ENG-1"]');
      const barB = host.querySelector<HTMLDivElement>('[data-task-bar="ENG-2"]');
      const barC = host.querySelector<HTMLDivElement>('[data-task-bar="ENG-3"]');
      expect(body).not.toBeNull();
      expect(barA).not.toBeNull();
      expect(barB).not.toBeNull();
      expect(barC).not.toBeNull();
      if (!body || !barA || !barB || !barC) return;

      body.getBoundingClientRect = () => rectFor(0, 1200, 0, 400);
      barA.getBoundingClientRect = () => rectFor(300, 380, 100, 124);
      barB.getBoundingClientRect = () => rectFor(440, 520, 144, 168);
      barC.getBoundingClientRect = () => rectFor(600, 680, 188, 212);

      // Re-trigger arrow measurement after stubbing DOM rects
      await act(async () => {
        await Promise.resolve();
        window.dispatchEvent(new Event('resize'));
      });

      const hitTarget = host.querySelector<SVGPathElement>('path[data-arrow-hit-target="ENG-1->ENG-2"]');
      expect(hitTarget).not.toBeNull();

      // 1. Select ENG-1 -> ENG-2 arrow
      await act(async () => {
        await Promise.resolve();
        hitTarget?.dispatchEvent(new MouseEvent('click', { bubbles: true }));
      });
      expect(barA.className).toContain('ring-2');
      expect(barA.className).toContain('ring-accent');

      // 2. Drag connection dot from ENG-2 ("blocks") over ENG-1 (creates cycle ENG-2 -> ENG-1) and verify red tint + snapping,
      // then move to ENG-3 (valid) and empty space, verifying barA keeps its React-managed ring-2 ring-accent!
      const dotBBlocks = host.querySelector<HTMLElement>('[data-task-id="ENG-2"] [data-connect-dot="blocks"]');
      expect(dotBBlocks).not.toBeNull();
      if (!dotBBlocks) return;

      let hoveredEl: Element | null = null;
      document.elementFromPoint = () => hoveredEl;

      await act(async () => {
        await Promise.resolve();
        dotBBlocks.dispatchEvent(new MouseEvent('mousedown', { bubbles: true, clientX: 524, clientY: 156 }));
      });

      // Move over barA -> cycle (red) + snapped endpoint to barA.left (300)
      hoveredEl = barA;
      await act(async () => {
        await Promise.resolve();
        document.dispatchEvent(new MouseEvent('mousemove', { bubbles: true, clientX: 340, clientY: 112 }));
      });

      const previewPath = host.querySelector<SVGPathElement>('svg.z-\\[4\\] path:first-of-type');
      const previewHead = host.querySelector<SVGPathElement>('svg.z-\\[4\\] path:last-of-type');
      expect(previewPath).not.toBeNull();
      expect(previewHead).not.toBeNull();
      if (!previewPath || !previewHead) return;
      expect(previewPath.getAttribute('data-connect-cycle')).toBe('true');
      expect(previewPath.style.stroke).toBe('var(--color-urgent)');
      expect(previewHead.style.fill).toBe('var(--color-urgent)');
      expect(barA.getAttribute('data-connect-cycle')).toBe('true');
      expect(barA.className).toContain('ring-urgent');

      // Head tip snapped 3px short of barA left edge (300 - 3 = 297), centered at barA y (112)
      const headCoords = (previewHead.getAttribute('d')?.match(/-?[\d.]+/g) ?? []).map(Number);
      expect(headCoords[2]).toBe(297);
      expect(headCoords[3]).toBe(112);

      // Move over barC -> valid (accent) + snapped endpoint to barC.left (600) + barA keeps ring-2 ring-accent!
      hoveredEl = barC;
      await act(async () => {
        await Promise.resolve();
        document.dispatchEvent(new MouseEvent('mousemove', { bubbles: true, clientX: 640, clientY: 200 }));
      });
      expect(previewPath.getAttribute('data-connect-cycle')).toBeNull();
      expect(previewPath.style.stroke).toBe('var(--color-accent)');
      expect(barA.className).toContain('ring-2');
      expect(barA.className).toContain('ring-accent');
      expect(barC.className).toContain('ring-2');
      expect(barC.className).toContain('ring-accent');
      const headCoordsC = (previewHead.getAttribute('d')?.match(/-?[\d.]+/g) ?? []).map(Number);
      expect(headCoordsC[2]).toBe(597);
      expect(headCoordsC[3]).toBe(200);

      // Cancel drag with Escape -> capture listener stops propagation so selectedArrow and barA's ring-2 ring-accent stay intact!
      await act(async () => {
        await Promise.resolve();
        window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
      });
      expect(barA.className).toContain('ring-2');
      expect(barA.className).toContain('ring-accent');
      expect(host.querySelector('path[data-arrow-source="ENG-1"][data-selected="true"]')).not.toBeNull();

      // 3. Delete/Backspace inside an <input> does NOT remove the selected arrow
      const input = document.createElement('input');
      host.appendChild(input);
      await act(async () => {
        await Promise.resolve();
        input.dispatchEvent(new KeyboardEvent('keydown', { key: 'Backspace', bubbles: true }));
      });
      expect(onRemoveRelation).not.toHaveBeenCalled();

      // 4. Pressing Delete on window removes the selected arrow via onRemoveRelation
      await act(async () => {
        await Promise.resolve();
        window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Delete', bubbles: true }));
      });
      expect(onRemoveRelation).toHaveBeenCalledTimes(1);
      expect(onRemoveRelation).toHaveBeenCalledWith('ENG-1', 'ENG-2');
    } finally {
      if (prevElementFromPointDesc) {
        Object.defineProperty(document, 'elementFromPoint', prevElementFromPointDesc);
      }
      await act(async () => {
        await Promise.resolve();
        root.unmount();
      });
      host.remove();
      vi.unstubAllGlobals();
    }
  });
});

describe('GanttChart milestone right-edge bounds & empty-state scope switch (IT-205)', () => {
  it('excludes milestones at dayOffset === totalDays while keeping dayOffset === totalDays - 1', () => {
    const task = makeTask({ id: 'ENG-1', uuid: 'u-1', startDate: '2026-05-01', due: '2026-05-10' });
    // Explicit dateFrom..dateTo gives totalDays = 10 (May 1 .. May 10, dayOffsets 0..9)
    // Wait: dateTo = '2026-05-11' -> daysBetween(May 1, May 11) = 10 days (offsets 0..9).
    // A milestone on 2026-05-11 has dayOffset = 10 === totalDays (must be excluded!).
    // A milestone on 2026-05-10 has dayOffset = 9 === totalDays - 1 (must be rendered!).
    const inRangeMs: Milestone = {
      id: 'ms-in',
      name: 'In Bounds',
      targetDate: '2026-05-10',
    };
    const rightEdgeMs: Milestone = {
      id: 'ms-edge',
      name: 'At Right Edge',
      targetDate: '2026-05-11',
    };

    const html = renderToStaticMarkup(
      createElement(
        GanttChart,
        withRows({
          tasks: [task],
          unscheduledTasks: [],
          milestones: [inRangeMs, rightEdgeMs],
          dateFrom: '2026-05-01',
          dateTo: '2026-05-11',
          loading: false,
          error: '',
          dayWidth: 30,
          timeScale: 'day',
        }),
      ),
    );

    expect(html).toContain('data-milestone-diamond="ms-in"');
    expect(html).not.toContain('data-milestone-diamond="ms-edge"');

    // Also verify grouped project milestone rows obey dayOffset < totalDays
    const extTask = makeTask({
      id: 'EXT-1',
      uuid: 'u-ext-1',
      isExternal: true,
      projectId: 'proj-2',
      projectName: 'Controls',
      startDate: '2026-05-01',
      due: '2026-05-10',
    });
    const groupedHtml = renderToStaticMarkup(
      createElement(
        GanttChart,
        withRows({
          tasks: [task, extTask],
          unscheduledTasks: [],
          milestones: [inRangeMs, rightEdgeMs],
          projectId: 'proj-1',
          projectName: 'Primary',
          externalProjects: [
            {
              id: 'proj-2',
              name: 'Controls',
              startDate: '2026-05-01',
              targetDate: '2026-05-11',
              milestones: [
                { id: 'ms-ext-in', name: 'Ext In', targetDate: '2026-05-10' },
                { id: 'ms-ext-edge', name: 'Ext Edge', targetDate: '2026-05-11' },
              ],
            },
          ],
          dateFrom: '2026-05-01',
          dateTo: '2026-05-11',
          loading: false,
          error: '',
          dayWidth: 30,
          timeScale: 'day',
        }),
      ),
    );

    expect(groupedHtml).toContain('data-milestone-diamond="ms-in"');
    expect(groupedHtml).not.toContain('data-milestone-diamond="ms-edge"');
    expect(groupedHtml).toContain('data-milestone-diamond="ms-ext-in"');
    expect(groupedHtml).not.toContain('data-milestone-diamond="ms-ext-edge"');
  });

  it('renders Switch project/folder as an interactive button when onSwitchScope is provided and plain text otherwise', async () => {
    const onSwitchScope = vi.fn();

    // Without onSwitchScope -> plain text, no dead button-styled pill
    const plainHtml = renderToStaticMarkup(
      createElement(
        GanttChart,
        withRows({
          tasks: [],
          unscheduledTasks: [],
          milestones: [],
          loading: false,
          error: '',
          dayWidth: 30,
        }),
      ),
    );
    expect(plainHtml).toContain('or switch project above');
    expect(plainHtml).not.toContain('>Switch project<');

    // With onSwitchScope -> clickable button that invokes onSwitchScope
    vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
    const host = document.createElement('div');
    document.body.appendChild(host);
    const root = createRoot(host);
    try {
      await act(async () => {
        await Promise.resolve();
        root.render(
          createElement(
            GanttChart,
            withRows({
              tasks: [],
              unscheduledTasks: [],
              milestones: [],
              loading: false,
              error: '',
              dayWidth: 30,
              activeScope: { kind: 'initiative', id: 'init-1' },
              onSwitchScope,
            }),
          ),
        );
      });

      const switchBtn = Array.from(host.querySelectorAll('button')).find(
        (b) => b.textContent.trim() === 'Switch folder',
      );
      expect(switchBtn).toBeDefined();

      await act(async () => {
        await Promise.resolve();
        switchBtn?.click();
      });
      expect(onSwitchScope).toHaveBeenCalledTimes(1);
    } finally {
      await act(async () => {
        await Promise.resolve();
        root.unmount();
      });
      host.remove();
      vi.unstubAllGlobals();
    }
  });
});

describe('GanttChart drag/resize Escape & unmount cleanup and Escape defaultPrevented (IT-204)', () => {
  it('cancels milestone drag and column resize on Escape, cleans up on unmount, and ignores defaultPrevented Escape on selectedArrow', async () => {
    vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
    vi.stubGlobal(
      'ResizeObserver',
      class {
        observe = vi.fn();
        unobserve = vi.fn();
        disconnect = vi.fn();
      },
    );

    const taskA = makeTask({
      id: 'ENG-1',
      uuid: 'u-1',
      startDate: '2026-05-01',
      due: '2026-05-05',
      blocks: ['ENG-2'],
    });
    const taskB = makeTask({
      id: 'ENG-2',
      uuid: 'u-2',
      startDate: '2026-05-07',
      due: '2026-05-15',
      blockedBy: ['ENG-1'],
    });
    const onUpdateMilestoneDate = vi.fn().mockResolvedValue(true);

    localStorage.removeItem('gantt_col_widths');

    const host = document.createElement('div');
    document.body.appendChild(host);
    const root = createRoot(host);

    const rectFor = (left: number, right: number, top: number, bottom: number) =>
      ({
        left,
        right,
        top,
        bottom,
        width: right - left,
        height: bottom - top,
        x: left,
        y: top,
        toJSON: () => {},
      }) as DOMRect;

    try {
      await act(async () => {
        await Promise.resolve();
        root.render(
          createElement(
            GanttChart,
            withRows({
              tasks: [taskA, taskB],
              allKnownTasks: [taskA, taskB],
              unscheduledTasks: [],
              milestones: [baseMilestone],
              loading: false,
              error: '',
              dayWidth: 20,
              onUpdateMilestoneDate,
            }),
          ),
        );
      });

      // 1. Selected arrow stays selected when Escape is already defaultPrevented (e.g. popover dismissed)
      const body = host.querySelector<HTMLDivElement>('[data-testid="gantt-chart-body"]');
      const barA = host.querySelector<HTMLDivElement>('[data-task-bar="ENG-1"]');
      const barB = host.querySelector<HTMLDivElement>('[data-task-bar="ENG-2"]');
      expect(body).not.toBeNull();
      expect(barA).not.toBeNull();
      expect(barB).not.toBeNull();
      if (!body || !barA || !barB) return;
      body.getBoundingClientRect = () => rectFor(0, 1200, 0, 400);
      barA.getBoundingClientRect = () => rectFor(200, 300, 100, 124);
      barB.getBoundingClientRect = () => rectFor(340, 500, 144, 168);

      await act(async () => {
        await Promise.resolve();
        window.dispatchEvent(new Event('resize'));
      });
      const hitTarget = host.querySelector<SVGPathElement>('path[data-arrow-hit-target="ENG-1->ENG-2"]');
      expect(hitTarget).not.toBeNull();
      await act(async () => {
        await Promise.resolve();
        hitTarget?.dispatchEvent(new MouseEvent('click', { bubbles: true }));
      });
      expect(host.querySelector('path[data-arrow-source="ENG-1"][data-selected="true"]')).not.toBeNull();

      const preventedEsc = new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true });
      preventedEsc.preventDefault();
      await act(async () => {
        await Promise.resolve();
        window.dispatchEvent(preventedEsc);
      });
      expect(host.querySelector('path[data-arrow-source="ENG-1"][data-selected="true"]')).not.toBeNull();

      // Unprevented Escape deselects arrow
      await act(async () => {
        await Promise.resolve();
        window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }));
      });
      expect(host.querySelector('path[data-arrow-source="ENG-1"][data-selected="true"]')).toBeNull();

      // 2. Milestone drag -> Escape cancels without calling onUpdateMilestoneDate and restores cursor
      const diamond = host.querySelector<HTMLElement>('[data-milestone-diamond="ms-1"]');
      const diamondWrapper = diamond?.parentElement ?? null;
      expect(diamond).not.toBeNull();
      expect(diamondWrapper).not.toBeNull();
      if (!diamond || !diamondWrapper) return;
      const initialLeft = diamondWrapper.style.left;

      await act(async () => {
        await Promise.resolve();
        diamond.dispatchEvent(new MouseEvent('mousedown', { bubbles: true, button: 0, clientX: 200 }));
      });
      expect(document.body.style.cursor).toBe('col-resize');

      await act(async () => {
        await Promise.resolve();
        document.dispatchEvent(new MouseEvent('mousemove', { bubbles: true, clientX: 260 }));
      });
      expect(diamondWrapper.style.left).not.toBe(initialLeft);

      await act(async () => {
        await Promise.resolve();
        window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }));
      });
      expect(diamondWrapper.style.left).toBe(initialLeft);
      expect(document.body.style.cursor).toBe('');

      await act(async () => {
        await Promise.resolve();
        document.dispatchEvent(new MouseEvent('mouseup', { bubbles: true, clientX: 260 }));
      });
      expect(onUpdateMilestoneDate).not.toHaveBeenCalled();

      // 3. Column resize -> Escape reverts width without persisting and restores cursor
      const taskTh = host.querySelector<HTMLElement>('th[data-column-key="task"]');
      const resizeHandle = host.querySelector<HTMLElement>('[data-column-resize="task"]');
      expect(taskTh).not.toBeNull();
      expect(resizeHandle).not.toBeNull();
      if (!taskTh || !resizeHandle) return;
      const initialWidth = taskTh.style.width;

      await act(async () => {
        await Promise.resolve();
        resizeHandle.dispatchEvent(new MouseEvent('mousedown', { bubbles: true, clientX: 300 }));
      });
      expect(document.body.style.cursor).toBe('col-resize');

      await act(async () => {
        await Promise.resolve();
        document.dispatchEvent(new MouseEvent('mousemove', { bubbles: true, clientX: 360 }));
      });
      expect(taskTh.style.width).not.toBe(initialWidth);

      await act(async () => {
        await Promise.resolve();
        window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }));
      });
      expect(taskTh.style.width).toBe(initialWidth);
      expect(document.body.style.cursor).toBe('');
      expect(localStorage.getItem('gantt_col_widths')).toBeNull();

      // 4. Unmount mid-milestone-drag cleans up listeners and restores cursor
      await act(async () => {
        await Promise.resolve();
        diamond.dispatchEvent(new MouseEvent('mousedown', { bubbles: true, button: 0, clientX: 200 }));
      });
      expect(document.body.style.cursor).toBe('col-resize');

      await act(async () => {
        await Promise.resolve();
        root.unmount();
      });
      expect(document.body.style.cursor).toBe('');

      await act(async () => {
        await Promise.resolve();
        document.dispatchEvent(new MouseEvent('mouseup', { bubbles: true, clientX: 280 }));
      });
      expect(onUpdateMilestoneDate).not.toHaveBeenCalled();
    } finally {
      document.body.style.cursor = '';
      await act(async () => {
        await Promise.resolve();
        root.unmount();
      });
      host.remove();
      vi.unstubAllGlobals();
    }
  });

  it('cleans up column resize listeners and restores cursor when GanttChart unmounts mid-resize', async () => {
    vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
    vi.stubGlobal(
      'ResizeObserver',
      class {
        observe = vi.fn();
        unobserve = vi.fn();
        disconnect = vi.fn();
      },
    );

    localStorage.removeItem('gantt_col_widths');
    const host = document.createElement('div');
    document.body.appendChild(host);
    const root = createRoot(host);

    try {
      await act(async () => {
        await Promise.resolve();
        root.render(
          createElement(
            GanttChart,
            withRows({
              tasks: [makeTask()],
              unscheduledTasks: [],
              milestones: [],
              loading: false,
              error: '',
              dayWidth: 20,
            }),
          ),
        );
      });

      const resizeHandle = host.querySelector<HTMLElement>('[data-column-resize="task"]');
      expect(resizeHandle).not.toBeNull();
      await act(async () => {
        await Promise.resolve();
        resizeHandle?.dispatchEvent(new MouseEvent('mousedown', { bubbles: true, clientX: 300 }));
      });
      expect(document.body.style.cursor).toBe('col-resize');

      await act(async () => {
        await Promise.resolve();
        root.unmount();
      });
      expect(document.body.style.cursor).toBe('');

      // Mouseup after unmount must not persist column widths
      await act(async () => {
        await Promise.resolve();
        document.dispatchEvent(new MouseEvent('mouseup', { bubbles: true, clientX: 360 }));
      });
      expect(localStorage.getItem('gantt_col_widths')).toBeNull();
    } finally {
      document.body.style.cursor = '';
      host.remove();
      vi.unstubAllGlobals();
    }
  });
});

describe('GanttChart keyboard & accessibility parity (IT-202)', () => {
  it('renders clickable Retry button in error state and aria-expanded on Unscheduled toggle', async () => {
    const onRetry = vi.fn();
    vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
    const host = document.createElement('div');
    document.body.appendChild(host);
    const root = createRoot(host);

    try {
      await act(async () => {
        await Promise.resolve();
        root.render(
          createElement(GanttChart, {
            tasks: [],
            milestones: [],
            loading: false,
            error: 'Network timeout',
            onRetry,
            dayWidth: 20,
          }),
        );
      });

      const retryBtn = Array.from(host.querySelectorAll('button')).find((b) => b.textContent.trim() === 'Retry');
      expect(retryBtn).toBeDefined();
      await act(async () => {
        await Promise.resolve();
        retryBtn?.click();
      });
      expect(onRetry).toHaveBeenCalledTimes(1);

      await act(async () => {
        await Promise.resolve();
        root.render(
          createElement(
            GanttChart,
            withRows({
              tasks: [makeTask()],
              unscheduledTasks: [makeUnscheduledTask('ENG-99', 'u-99', 'Unsched item')],
              milestones: [],
              loading: false,
              error: '',
              dayWidth: 20,
              onReschedule: vi.fn().mockResolvedValue(undefined),
            }),
          ),
        );
      });

      const unscheduledToggle = host.querySelector<HTMLButtonElement>('[data-testid="unscheduled-section"] > button');
      expect(unscheduledToggle).not.toBeNull();
      expect(unscheduledToggle?.getAttribute('aria-expanded')).toBe('true');

      await act(async () => {
        await Promise.resolve();
        unscheduledToggle?.click();
      });
      expect(unscheduledToggle?.getAttribute('aria-expanded')).toBe('false');
    } finally {
      await act(async () => {
        await Promise.resolve();
        root.unmount();
      });
      host.remove();
      vi.unstubAllGlobals();
    }
  });

  it('replaces native date input in Unscheduled cards with SingleDatePicker, adds distinct Schedule labels, and opens DetailPanel on Enter/i', async () => {
    const openDetailSpy = vi.fn();
    registerDetailPanelHandlers(openDetailSpy, null);
    vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
    const host = document.createElement('div');
    document.body.appendChild(host);
    const root = createRoot(host);

    try {
      const u1 = makeUnscheduledTask('ENG-101', 'u-101', 'First unscheduled');
      const u2 = makeUnscheduledTask('ENG-102', 'u-102', 'Second unscheduled');
      await act(async () => {
        await Promise.resolve();
        root.render(
          createElement(
            GanttChart,
            withRows({
              tasks: [makeTask()],
              unscheduledTasks: [u1, u2],
              milestones: [],
              loading: false,
              error: '',
              dayWidth: 20,
              onReschedule: vi.fn().mockResolvedValue(undefined),
            }),
          ),
        );
      });

      // No native date inputs in Unscheduled issue cards
      expect(host.querySelectorAll('[data-testid="unscheduled-issues-group"] input[type="date"]').length).toBe(0);
      expect(host.querySelector('button[aria-label="Select due date for ENG-101"]')).not.toBeNull();
      expect(host.querySelector('button[aria-label="Schedule ENG-101"]')).not.toBeNull();
      expect(host.querySelector('button[aria-label="Schedule ENG-102"]')).not.toBeNull();

      const card = host.querySelector<HTMLElement>('[data-unscheduled-card="ENG-101"]');
      expect(card).not.toBeNull();

      await act(async () => {
        await Promise.resolve();
        card?.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));
      });
      expect(openDetailSpy).toHaveBeenCalledTimes(1);

      await act(async () => {
        await Promise.resolve();
        card?.dispatchEvent(new KeyboardEvent('keydown', { key: 'i', bubbles: true }));
      });
      expect(openDetailSpy).toHaveBeenCalledTimes(2);
    } finally {
      registerDetailPanelHandlers(null, null);
      await act(async () => {
        await Promise.resolve();
        root.unmount();
      });
      host.remove();
      vi.unstubAllGlobals();
    }
  });

  it('supports keyboard rescheduling with ArrowLeft/ArrowRight on milestone diamonds and separator resize handles with MAX_COLUMN_WIDTH', async () => {
    const onUpdateMilestoneDate = vi.fn().mockResolvedValue(true);
    vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
    const host = document.createElement('div');
    document.body.appendChild(host);
    const root = createRoot(host);

    try {
      await act(async () => {
        await Promise.resolve();
        root.render(
          createElement(
            GanttChart,
            withRows({
              tasks: [makeTask()],
              unscheduledTasks: [],
              milestones: [baseMilestone],
              loading: false,
              error: '',
              dayWidth: 20,
              onUpdateMilestoneDate,
            }),
          ),
        );
      });

      const diamond = host.querySelector<HTMLElement>('[data-milestone-diamond="ms-1"]');
      expect(diamond).not.toBeNull();

      await act(async () => {
        await Promise.resolve();
        diamond?.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowRight', bubbles: true }));
      });
      expect(onUpdateMilestoneDate).toHaveBeenCalledWith('ms-1', '2026-05-11');

      await act(async () => {
        await Promise.resolve();
        diamond?.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowLeft', bubbles: true }));
      });
      expect(onUpdateMilestoneDate).toHaveBeenCalledWith('ms-1', '2026-05-09');

      // Column resize separator attributes & keyboard resize
      const separator = host.querySelector<HTMLElement>('th[data-column-key="id"] [role="separator"]');
      expect(separator).not.toBeNull();
      if (!separator) return;
      expect(separator.getAttribute('tabindex')).toBe('0');
      expect(separator.getAttribute('aria-orientation')).toBe('vertical');
      expect(separator.getAttribute('aria-label')).toBe('Resize ID column');
      expect(separator.getAttribute('aria-valuemax')).toBe(String(MAX_COLUMN_WIDTH));

      const initialVal = Number(separator.getAttribute('aria-valuenow'));
      await act(async () => {
        await Promise.resolve();
        separator.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowRight', bubbles: true }));
      });
      expect(Number(separator.getAttribute('aria-valuenow'))).toBe(initialVal + 12);

      // Enforces MAX_COLUMN_WIDTH upper bound
      for (let i = 0; i < 60; i++) {
        await act(async () => {
          await Promise.resolve();
          separator.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowRight', shiftKey: true, bubbles: true }));
        });
      }
      expect(Number(separator.getAttribute('aria-valuenow'))).toBe(MAX_COLUMN_WIDTH);
    } finally {
      await act(async () => {
        await Promise.resolve();
        root.unmount();
      });
      host.remove();
      vi.unstubAllGlobals();
    }
  });

  it('adds onKeyDown, aria-label, and companyNonWorkSpans shading on unified-tree external group headers', async () => {
    const extTask = makeTask({
      id: 'EXT-1',
      uuid: 'u-ext-1',
      title: 'External work',
      isExternal: true,
      projectId: 'proj-ext',
      projectName: 'Controls',
      startDate: '2026-05-03',
      due: '2026-05-12',
    });

    vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
    const host = document.createElement('div');
    document.body.appendChild(host);
    const root = createRoot(host);

    try {
      await act(async () => {
        await Promise.resolve();
        root.render(
          createElement(GanttChart, {
            tasks: [extTask],
            unscheduledTasks: [],
            milestones: [],
            loading: false,
            error: '',
            dayWidth: 20,
            activeScope: { kind: 'initiative', id: 'init-1' },
            externalProjects: [{ id: 'proj-ext', name: 'Controls', startDate: null, targetDate: null, milestones: [] }],
            daysOff: [
              {
                id: 'hol-1',
                label: 'Company Holiday',
                startDate: '2026-05-05',
                endDate: '2026-05-05',
                assigneeName: null,
              },
            ],
            rows: [
              {
                rowKey: 'proj:p-1',
                kind: 'project',
                id: 'PROJ',
                uuid: 'p-1',
                title: 'Primary Project',
                description: '',
                startDate: '2026-05-01',
                due: '2026-05-20',
                status: 'Active',
                statusType: 'started',
                priorityVal: 1,
                priority: 'Urgent',
                assignee: 'Alice',
                assigneeId: 'u-1',
                url: '',
                depth: 0,
                childCount: 0,
                isExpandable: false,
                isExpanded: false,
                teamId: '',
                projectId: 'p-1',
                projectName: 'Primary Project',
                blocks: [],
                blockedBy: [],
                progress: 0,
                totalChildren: 0,
                completedChildren: 0,
              },
            ],
            unscheduledRows: [],
          }),
        );
      });

      const extGroupRow = host.querySelector<HTMLElement>('tr[data-project-group="proj-ext"]');
      expect(extGroupRow).not.toBeNull();
      expect(extGroupRow?.querySelector('[data-day-off="Company Holiday"]')).not.toBeNull();

      const toggleBtn = extGroupRow?.querySelector<HTMLButtonElement>('button[data-project-group-toggle="proj-ext"]');
      expect(toggleBtn).not.toBeNull();
      expect(toggleBtn?.getAttribute('aria-label')).toBe('Collapse Controls (1 issue)');
      expect(toggleBtn?.getAttribute('aria-expanded')).toBe('true');

      await act(async () => {
        await Promise.resolve();
        extGroupRow?.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));
      });
      expect(toggleBtn?.getAttribute('aria-expanded')).toBe('false');
      expect(toggleBtn?.getAttribute('aria-label')).toBe('Expand Controls (1 issue)');
    } finally {
      await act(async () => {
        await Promise.resolve();
        root.unmount();
      });
      host.remove();
      vi.unstubAllGlobals();
    }
  });
});
