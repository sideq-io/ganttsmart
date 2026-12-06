import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';
import GanttChart from './GanttChart';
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
    const html = renderToStaticMarkup(createElement(GanttChart, { ...defaultProps, milestones: [] }));
    expect(html).toContain('data-milestone-row');
    expect(html).toContain('Milestones');
    expect(html).not.toContain('data-milestone-diamond');
  });

  it('omits the milestone row when tasks are empty', () => {
    const html = renderToStaticMarkup(
      createElement(GanttChart, { ...defaultProps, tasks: [], milestones: [baseMilestone] }),
    );
    expect(html).not.toContain('data-milestone-row');
  });

  it('renders pinned milestone row when milestones are present within chart range', () => {
    const html = renderToStaticMarkup(createElement(GanttChart, { ...defaultProps, milestones: [baseMilestone] }));
    expect(html).toContain('data-milestone-row');
    expect(html).toContain('data-milestone-diamond="ms-1"');
    expect(html).toContain('Milestones');
    expect(html).toContain('Beta Release');
  });

  it('renders read-only milestone diamonds without drag handles when onUpdateMilestoneDate is omitted', () => {
    const html = renderToStaticMarkup(createElement(GanttChart, { ...defaultProps, milestones: [baseMilestone] }));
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
      createElement(GanttChart, {
        ...defaultProps,
        milestones: [baseMilestone],
        onUpdateMilestoneDate: onUpdate,
      }),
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
      createElement(GanttChart, {
        ...baseProps,
        unscheduledTasks,
      }),
    );

    // Section container specifically has test id, data-export-hide, and print:hidden
    const sectionMatch = html.match(/<div[^>]*data-testid="unscheduled-section"[^>]*>/);
    expect(sectionMatch).not.toBeNull();
    expect(sectionMatch![0]).toContain('data-export-hide="true"');
    expect(sectionMatch![0]).toContain('print:hidden');

    // List container caps height and enables scrolling for long lists
    const listContainerMatch = html.match(/<div[^>]*data-testid="unscheduled-list-container"[^>]*>/);
    expect(listContainerMatch).not.toBeNull();
    expect(listContainerMatch![0]).toContain('max-h-[240px]');
    expect(listContainerMatch![0]).toContain('overflow-y-auto');

    // Shows count and tasks
    expect(html).toContain('data-testid="unscheduled-count"');
    expect(html).toContain('>2<');
    expect(html).toContain('data-testid="unscheduled-milestones-count"');
    expect(html).toContain('>0<');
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
      createElement(GanttChart, {
        ...baseProps,
        tasks: [taskLinked],
        unscheduledTasks: [],
        milestones: [derivedMilestone, emptyMilestone],
        onUpdateMilestoneDate: vi.fn().mockResolvedValue(undefined),
      }),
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
      createElement(GanttChart, {
        ...baseProps,
        tasks: [makeTask()],
        unscheduledTasks: [],
        milestones: [emptyMilestone],
      }),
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
      createElement(GanttChart, {
        ...baseProps,
        tasks: [],
        unscheduledTasks: [],
        milestones: [emptyMilestone],
      }),
    );

    expect(html).not.toContain('No tasks to display');
    expect(html).toContain('No issues with dates yet');
    expect(html).toContain('Solo Unscheduled MS');
    expect(html).toContain('data-testid="unscheduled-milestones-group"');
  });

  it('omits unscheduled section when there are no unscheduled tasks', () => {
    const html = renderToStaticMarkup(
      createElement(GanttChart, {
        ...baseProps,
        unscheduledTasks: [],
      }),
    );

    expect(html).not.toContain('data-testid="unscheduled-section"');
    expect(html).not.toContain('Unscheduled');
  });

  it('renders "No issues with dates yet" hint banner when only unscheduled tasks exist', () => {
    const unscheduledTasks = [makeUnscheduledTask('ENG-201', 'u-201', 'Task without schedule')];

    const html = renderToStaticMarkup(
      createElement(GanttChart, {
        ...baseProps,
        tasks: [],
        unscheduledTasks,
      }),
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
      createElement(GanttChart, {
        ...baseProps,
        tasks: [],
        unscheduledTasks: [],
      }),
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
      createElement(GanttChart, {
        ...defaultProps,
        filters: baseFilters,
        onFiltersChange: vi.fn(),
      }),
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
      createElement(GanttChart, {
        ...defaultProps,
        filters: { ...baseFilters, assignee: 'Alice' },
        onFiltersChange: vi.fn(),
      }),
    );
    const assigneeMatch = html.match(/<th[^>]*data-column-key="assignee"[^>]*>/);
    expect(assigneeMatch).not.toBeNull();
    expect(assigneeMatch![0]).toContain('data-filter-active="true"');

    const statusMatch = html.match(/<th[^>]*data-column-key="status"[^>]*>/);
    expect(statusMatch).not.toBeNull();
    expect(statusMatch![0]).not.toContain('data-filter-active="true"');
  });

  it('marks BOTH start and due columns active when date range filter is set', () => {
    const html = renderToStaticMarkup(
      createElement(GanttChart, {
        ...defaultProps,
        selectedColumns: ['task', 'start', 'due'],
        filters: { ...baseFilters, dateFrom: '2026-05-01', dateTo: '2026-05-15' },
        onFiltersChange: vi.fn(),
      }),
    );
    const startMatch = html.match(/<th[^>]*data-column-key="start"[^>]*>/);
    expect(startMatch).not.toBeNull();
    expect(startMatch![0]).toContain('data-filter-active="true"');

    const dueMatch = html.match(/<th[^>]*data-column-key="due"[^>]*>/);
    expect(dueMatch).not.toBeNull();
    expect(dueMatch![0]).toContain('data-filter-active="true"');
  });

  it('marks status column active when completed tasks are hidden', () => {
    const html = renderToStaticMarkup(
      createElement(GanttChart, {
        ...defaultProps,
        filters: { ...baseFilters, showCompleted: false },
        onFiltersChange: vi.fn(),
      }),
    );
    const statusMatch = html.match(/<th[^>]*data-column-key="status"[^>]*>/);
    expect(statusMatch).not.toBeNull();
    expect(statusMatch![0]).toContain('data-filter-active="true"');
  });

  it('renders interactive Clear filters button in empty state when filters are active', () => {
    const onFiltersChange = vi.fn();
    const html = renderToStaticMarkup(
      createElement(GanttChart, {
        ...defaultProps,
        tasks: [],
        unscheduledTasks: [],
        filters: { ...baseFilters, assignee: 'Alice' },
        onFiltersChange,
      }),
    );
    expect(html).toContain('Clear filters');
    expect(html).toContain('<button type="button" class="px-2 py-1 bg-bg-hover');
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
      createElement(GanttChart, {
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
      createElement(GanttChart, {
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
    );

    expect(html).toContain('data-unscheduled-project-group="proj-1"');
    expect(html).toContain('data-unscheduled-project-group="proj-2"');
    expect(html).toContain('Local Unsched MS');
    expect(html).toContain('Controls Unsched MS');
  });

  it('stays flat with the top milestone row when only 1 project is visible', () => {
    const html = renderToStaticMarkup(
      createElement(GanttChart, {
        tasks: [localTask],
        unscheduledTasks: [],
        milestones: [baseMilestone],
        projectId: 'proj-1',
        projectName: 'Commissioning',
        loading: false,
        error: '',
        dayWidth: 30,
      }),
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
      createElement(GanttChart, {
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
      createElement(GanttChart, {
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
    );

    const summaryBarMatch = html.match(/<div[^>]*data-project-summary-bar="proj-1"[^>]*>/);
    expect(summaryBarMatch).not.toBeNull();
    expect(summaryBarMatch![0]).toContain('data-task-bar="project-group:proj-1"');

    const projectGroupRowMatch = html.match(/<tr[^>]*data-project-group="proj-1"[\s\S]*?<\/tr>/);
    expect(projectGroupRowMatch).not.toBeNull();
    expect(projectGroupRowMatch![0]).toContain('data-project-summary-bar="proj-1"');
    expect(projectGroupRowMatch![0]).not.toContain('data-connect-dot');
  });

  it('renders both blockedBy and blocks connection dots on editable task bars and omits them in read-only mode', () => {
    const editableHtml = renderToStaticMarkup(
      createElement(GanttChart, {
        tasks: [makeTask({ id: 'ENG-1', uuid: 'uuid-1' })],
        unscheduledTasks: [],
        milestones: [],
        loading: false,
        error: '',
        dayWidth: 30,
        onCreateRelation: vi.fn().mockResolvedValue(undefined),
      }),
    );

    expect(editableHtml).toContain('data-connect-dot="blockedBy"');
    expect(editableHtml).toContain('data-connect-dot="blocks"');

    const readOnlyHtml = renderToStaticMarkup(
      createElement(GanttChart, {
        tasks: [makeTask({ id: 'ENG-1', uuid: 'uuid-1' })],
        unscheduledTasks: [],
        milestones: [],
        loading: false,
        error: '',
        dayWidth: 30,
      }),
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
    expect(toggleMatch![0]).not.toContain('disabled=""');
    expect(toggleMatch![0]).not.toContain('disabled ');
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

  it('does not leak unscheduled drawer filters into milestone issue grouping', () => {
    const msTaskSched = makeTask({
      id: 'ENG-1',
      uuid: 'u-1',
      title: 'Feature alpha',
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
    const html = renderToStaticMarkup(
      createElement(GanttChart, {
        tasks: [msTaskSched],
        unscheduledTasks: [msTaskUnsched],
        milestones: [{ id: 'ms-1', name: 'Release', targetDate: '2026-05-20' }],
        loading: false,
        error: '',
        dayWidth: 28,
        filters: { assignee: '', status: '', search: 'feature', dateFrom: '', dateTo: '', showCompleted: true },
        activeScope: { kind: 'project', id: 'proj-1' },
        rows: [
          {
            rowKey: 'ENG-1',
            kind: 'issue',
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
      }),
    );

    // Filtered out of the Unscheduled drawer, so section doesn't show ENG-2
    expect(html).not.toContain('ENG-2');
    // Milestone diamond still renders cleanly
    expect(html).toContain('data-milestone-diamond="ms-1"');
  });
});
