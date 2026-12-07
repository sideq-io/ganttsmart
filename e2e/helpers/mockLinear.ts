import type { Page } from '@playwright/test';
import { isoOffsetDays, startTagOffsetDays } from './dates.js';
import { createScheduleMock, type ScheduleMock } from './scheduleMock.js';

export interface MockIssue {
  id: string;
  identifier: string;
  title: string;
  assignee: string;
  startOffset: number;
  dueOffset: number;
}

/** Mocks Linear for one project; returns the due-date and start-date updates the app sends, by issue id. */
export async function mockLinearIssues(
  page: Page,
  issues: MockIssue[],
  viewer: { id: string; name: string } | null = { id: 'usr-1', name: 'Demo User' },
) {
  const dueUpdates: Array<{ id: string; dueDate: string }> = [];
  const startUpdates: Array<{ id: string; body: string }> = [];
  const descriptionOf = (i: MockIssue) => `${startTagOffsetDays(i.startOffset)}\n${i.title}`;
  const currentStartById = new Map(issues.map((i) => [i.id, isoOffsetDays(i.startOffset)]));
  const currentDueById = new Map(issues.map((i) => [i.id, isoOffsetDays(i.dueOffset)]));
  const commentsByIssue = new Map<string, Array<{ id: string; body: string; createdAt: string; updatedAt: string }>>();

  await page.addInitScript(() => {
    localStorage.setItem('gantt_onboarding_done', '1');
    localStorage.setItem('gantt_theme', 'dark');
    localStorage.setItem('linear_selected_project', 'proj-1');
  });
  await page.route('**/api/me', async (route) => {
    await route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({ email: 'dev@bluecore.energy', linearConnected: true }),
    });
  });
  await page.route('**/api/linear/graphql', async (route) => {
    const payload = route.request().postDataJSON() as {
      query?: string;
      variables?: {
        id?: string;
        dueDate?: string;
        description?: string;
        issueId?: string;
        commentId?: string;
        body?: string;
      };
    } | null;
    const query = payload?.query ?? '';
    const reply = (data: unknown) =>
      route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ data }) });

    const recordScheduleBody = (issueId: string, body: string) => {
      const m = body.match(/start:\s*(\d{4}-\d{2}-\d{2})/i);
      const startDate = m?.[1];
      if (startDate && startDate !== currentStartById.get(issueId)) {
        currentStartById.set(issueId, startDate);
        startUpdates.push({ id: issueId, body });
      }
    };

    if (query.includes('InitiativesDirectory')) {
      return reply({ initiatives: { nodes: [], pageInfo: { hasNextPage: false, endCursor: null } } });
    }
    if (query.includes('projectStatuses(')) {
      return reply({
        projectStatuses: {
          nodes: [
            { id: 'ps-planned', name: 'Planned', type: 'planned', position: 0 },
            { id: 'ps-started', name: 'In Progress', type: 'started', position: 1 },
            { id: 'ps-completed', name: 'Completed', type: 'completed', position: 2 },
          ],
        },
      });
    }
    if (query.includes('ExternalProjectMilestones')) {
      return reply({ projects: { nodes: [] } });
    }
    if (query.includes('projects(')) return reply({ projects: { nodes: [{ id: 'proj-1', name: 'Demo Project' }] } });
    if (query.includes('viewer')) {
      if (viewer) return reply({ viewer });
      return reply({ viewer: null });
    }
    if (query.includes('externalLinks')) {
      return reply({
        project: { url: 'https://linear.app/bluecoreenergy/project/demo', externalLinks: { nodes: [] } },
      });
    }
    if (query.includes('project(id:')) {
      const last = Math.max(...issues.map((i) => i.dueOffset));
      return reply({
        project: {
          name: 'Demo Project',
          startDate: isoOffsetDays(Math.min(...issues.map((i) => i.startOffset)) - 2),
          targetDate: isoOffsetDays(last + 10),
          projectMilestones: { nodes: [] },
          issues: {
            nodes: issues.map((i) => ({
              id: i.id,
              identifier: i.identifier,
              title: i.title,
              description: descriptionOf(i),
              dueDate: isoOffsetDays(i.dueOffset),
              url: `https://linear.app/bluecoreenergy/issue/${i.identifier}`,
              priority: 3,
              state: { name: 'Todo', type: 'unstarted' },
              createdAt: '2026-01-01T00:00:00Z',
              completedAt: null,
              assignee: { name: i.assignee },
              team: { id: 'team-1' },
              projectMilestone: null,
            })),
          },
          doneIssues: { nodes: [] },
        },
      });
    }
    if (query.includes('relations')) return reply({ issues: { nodes: [] } });
    if (query.includes('ScheduleComments')) return reply({ issues: { nodes: [] } });
    if (query.includes('IssueSchedule')) {
      const issueId = payload?.variables?.id ?? '';
      const issue = issues.find((i) => i.id === issueId);
      return reply({
        issue: {
          description: issue ? descriptionOf(issue) : '',
          dueDate: currentDueById.get(issueId) ?? null,
          updatedAt: '2026-01-01T00:00:00Z',
          comments: { nodes: commentsByIssue.get(issueId) ?? [] },
        },
      });
    }
    if (query.includes('commentCreate')) {
      const issueId = payload?.variables?.issueId ?? '';
      const body = payload?.variables?.body ?? '';
      const now = new Date().toISOString();
      const list = commentsByIssue.get(issueId) ?? [];
      list.push({ id: `comment-${issueId}-${String(list.length + 1)}`, body, createdAt: now, updatedAt: now });
      commentsByIssue.set(issueId, list);
      recordScheduleBody(issueId, body);
      return reply({ commentCreate: { success: true } });
    }
    if (query.includes('commentUpdate')) {
      const commentId = payload?.variables?.commentId ?? '';
      const body = payload?.variables?.body ?? '';
      for (const [issueId, list] of commentsByIssue.entries()) {
        const hit = list.find((c) => c.id === commentId);
        if (hit) {
          hit.body = body;
          hit.updatedAt = new Date().toISOString();
          recordScheduleBody(issueId, body);
          break;
        }
      }
      return reply({ commentUpdate: { success: true } });
    }
    if (query.includes('workflowStates')) {
      return reply({ workflowStates: { nodes: [{ id: 'st-1', name: 'Todo', type: 'unstarted', position: 0 }] } });
    }
    if (query.includes('issue(id:')) {
      const issue = issues.find((i) => i.id === payload?.variables?.id);
      return reply({ issue: { description: issue ? descriptionOf(issue) : '' } });
    }
    if (query.includes('issueUpdate')) {
      const { id = '', dueDate, description } = payload?.variables ?? {};
      if (dueDate) {
        currentDueById.set(id, dueDate);
        dueUpdates.push({ id, dueDate });
      }
      if (description) startUpdates.push({ id, body: description });
      return reply({ issueUpdate: { success: true } });
    }
    return route.fulfill({ status: 400, body: JSON.stringify({ errors: [{ message: 'Unexpected query' }] }) });
  });

  return { dueUpdates, startUpdates };
}

/**
 * Mock a project with a two-level hierarchy:
 * ENG-200 (parent) > ENG-201 > ENG-203, ENG-200 > ENG-202, plus standalone ENG-210 and ENG-220.
 * ENG-201 blocks ENG-210 and ENG-202; ENG-202 blocks ENG-210.
 * The API's priority/due sort lists ENG-201 before its parent, so grouping has to pull it under ENG-200.
 */
export async function mockSubtaskProject(page: Page, scheduleMock: ScheduleMock = createScheduleMock()) {
  await page.route('https://fonts.googleapis.com/**', (route) =>
    route.fulfill({ status: 200, contentType: 'text/css', body: '' }),
  );
  await page.route('https://fonts.gstatic.com/**', (route) => route.fulfill({ status: 200, body: '' }));
  await page.addInitScript(() => {
    localStorage.setItem('gantt_onboarding_done', '1');
    localStorage.setItem('gantt_theme', 'dark');
    localStorage.setItem('linear_selected_project', 'proj-1');
  });
  await page.route('**/api/me', (route) =>
    route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({ email: 'dev@bluecore.energy', linearConnected: true }),
    }),
  );

  const issue = (
    n: number,
    title: string,
    priority: number,
    dueInDays: number,
    assignee: string,
    parent: number | null,
    description = '',
  ) => ({
    id: `uuid-${String(n)}`,
    identifier: `ENG-${String(n)}`,
    title,
    description,
    dueDate: isoOffsetDays(dueInDays),
    url: `https://linear.app/bluecoreenergy/issue/ENG-${String(n)}`,
    priority,
    state: { name: 'Todo', type: 'unstarted' },
    createdAt: '2026-01-01T00:00:00Z',
    completedAt: null,
    canceledAt: null,
    assignee: { name: assignee },
    team: { id: 'team-1' },
    projectMilestone: null,
    parent: parent === null ? null : { id: `uuid-${String(parent)}`, identifier: `ENG-${String(parent)}` },
  });
  const relation = (n: number, blocks: number[], blockedBy: number[], children: number[]) => ({
    id: `uuid-${String(n)}`,
    identifier: `ENG-${String(n)}`,
    relations: {
      nodes: [
        ...blocks.map((b) => ({ type: 'blocks', relatedIssue: { identifier: `ENG-${String(b)}` } })),
        ...blockedBy.map((b) => ({ type: 'blocked_by', relatedIssue: { identifier: `ENG-${String(b)}` } })),
      ],
    },
    children: {
      nodes: children.map((c) => ({
        id: `uuid-${String(c)}`,
        completedAt: null,
        state: { name: 'Todo', type: 'unstarted' },
      })),
    },
  });

  await page.route('**/api/linear/graphql', async (route) => {
    const payload = route.request().postDataJSON() as {
      query?: string;
      variables?: Record<string, unknown>;
    } | null;
    if (await scheduleMock.handle(route, payload)) return;
    const query = payload?.query ?? '';
    const respond = (data: unknown) =>
      route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ data }) });

    if (query.includes('projects(')) {
      return respond({ projects: { nodes: [{ id: 'proj-1', name: 'Hierarchy Project' }] } });
    }
    if (query.includes('project(id:')) {
      return respond({
        project: {
          name: 'Hierarchy Project',
          startDate: isoOffsetDays(-5),
          targetDate: isoOffsetDays(30),
          projectMilestones: { nodes: [] },
          issues: {
            nodes: [
              issue(200, 'Valve program', 2, 12, 'Andrew Phillips', null, 'Valve program details'),
              issue(201, 'Valve seat design', 1, 4, 'Andrew Phillips', 200),
              issue(202, 'Valve needle test', 3, 8, 'Nate Jones', 200),
              issue(203, 'Needle calibration', 3, 9, 'Nate Jones', 201),
              issue(210, 'Commissioning plan', 2, 16, 'Nate Jones', null),
              issue(220, 'Urgent standalone', 1, 2, 'Andrew Phillips', null),
            ],
          },
          doneIssues: { nodes: [] },
        },
      });
    }
    if (query.includes('relations')) {
      return respond({
        issues: {
          nodes: [
            relation(200, [], [], [201, 202]),
            relation(201, [210, 202], [], [203]),
            relation(202, [210], [201], []),
            relation(203, [], [], []),
            relation(210, [], [201, 202], []),
            relation(220, [], [], []),
          ],
        },
      });
    }
    if (query.includes('workflowStates')) {
      return respond({
        workflowStates: { nodes: [{ id: 'st-1', name: 'Todo', type: 'unstarted', position: 0 }] },
      });
    }
    return route.fulfill({ status: 400, body: JSON.stringify({ errors: [{ message: 'Unexpected query' }] }) });
  });
}

export interface MockInitiativeWorkspaceOptions {
  extraProjectCount?: number;
  initialQuery?: string;
}

/**
 * Mocks a multi-level Initiative / Sub-initiative / Project workspace for E2E tests.
 * Supports flat InitiativesDirectory, ProjectDirectory, ProjectStatuses, ExternalProjectMilestones,
 * lazy project(id:) issue loading, projectUpdate, initiativeUpdate, and entityExternalLinkCreate.
 */
export async function mockInitiativeWorkspace(page: Page, options: MockInitiativeWorkspaceOptions = {}) {
  const extraCount = options.extraProjectCount ?? 0;
  await page.route('https://fonts.googleapis.com/**', (route) =>
    route.fulfill({ status: 200, contentType: 'text/css', body: '' }),
  );
  await page.route('https://fonts.gstatic.com/**', (route) => route.fulfill({ status: 200, body: '' }));
  await page.addInitScript(() => {
    localStorage.setItem('gantt_onboarding_done', '1');
    localStorage.setItem('gantt_theme', 'dark');
    localStorage.removeItem('linear_selected_project');
    localStorage.removeItem('linear_selected_scope');
  });
  await page.route('**/api/me', (route) =>
    route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({ email: 'dev@bluecore.energy', linearConnected: true }),
    }),
  );

  const projectIssueFetches: string[] = [];
  const projectUpdates: Array<{ id: string; input: Record<string, unknown> }> = [];
  const initiativeUpdates: Array<{ id: string; input: Record<string, unknown> }> = [];
  const externalLinkCreates: Array<Record<string, unknown>> = [];

  const initiativesState: Array<{
    id: string;
    slugId: string;
    name: string;
    description: string;
    content: string;
    url: string;
    status: string;
    health: string | null;
    priority: number;
    targetDate: string | null;
    targetDateResolution: string | null;
    completedAt: string | null;
    archivedAt: string | null;
    parentInitiative: { id: string } | null;
    owner: { id: string; name: string } | null;
  }> = [
    {
      id: 'init-root',
      slugId: 'I-7',
      name: 'BC15 Gen 1',
      description: 'Multi-year nuclear program',
      content: 'Program charter\n\n**GanttSmart Schedule**\nstart: 2026-01-15',
      url: 'https://linear.app/bluecoreenergy/initiative/I-7',
      status: 'Active',
      health: 'onTrack',
      priority: 1,
      targetDate: '2028-12-31',
      targetDateResolution: 'year',
      completedAt: null,
      archivedAt: null,
      parentInitiative: null,
      owner: { id: 'usr-1', name: 'Demo User' },
    },
    {
      id: 'init-ops',
      slugId: 'I-13',
      name: 'Operations Software',
      description: 'Control & plant software',
      content: '',
      url: 'https://linear.app/bluecoreenergy/initiative/I-13',
      status: 'Planned',
      health: 'atRisk',
      priority: 2,
      targetDate: null,
      targetDateResolution: null,
      completedAt: null,
      archivedAt: null,
      parentInitiative: { id: 'init-root' },
      owner: { id: 'usr-2', name: 'Nate Jones' },
    },
  ];

  const projectsState: Array<{
    id: string;
    slugId: string | null;
    name: string;
    description: string;
    url: string;
    startDate: string | null;
    startDateResolution: string | null;
    targetDate: string | null;
    targetDateResolution: string | null;
    priority: number;
    completedAt: string | null;
    canceledAt: string | null;
    archivedAt: string | null;
    status: { id: string; name: string; type: string };
    lead: { id: string; name: string } | null;
    initiatives: { nodes: Array<{ id: string }> };
    milestones: Array<{ id: string; name: string; targetDate: string | null }>;
  }> = [
    {
      id: 'proj-ops-mvp',
      slugId: 'a1b2c3d4e5f6',
      name: 'Ops MVP',
      description: 'First operations release',
      url: 'https://linear.app/bluecoreenergy/project/ops-mvp',
      startDate: '2026-03-01',
      startDateResolution: null,
      targetDate: '2026-09-30',
      targetDateResolution: null,
      priority: 2,
      completedAt: null,
      canceledAt: null,
      archivedAt: null,
      status: { id: 'ps-started', name: 'In Progress', type: 'started' },
      lead: { id: 'usr-1', name: 'Demo User' },
      initiatives: { nodes: [{ id: 'init-ops' }] },
      milestones: [{ id: 'ms-ops-1', name: 'Ops Beta', targetDate: '2026-07-15' }],
    },
    {
      id: 'proj-core',
      slugId: '9f8e7d6c5b4a',
      name: 'Shared Core',
      description: 'Core platform services',
      url: 'https://linear.app/bluecoreenergy/project/shared-core',
      startDate: '2026-02-01',
      startDateResolution: null,
      targetDate: '2027-06-30',
      targetDateResolution: 'quarter',
      priority: 1,
      completedAt: null,
      canceledAt: null,
      archivedAt: null,
      status: { id: 'ps-planned', name: 'Planned', type: 'planned' },
      lead: { id: 'usr-2', name: 'Nate Jones' },
      initiatives: { nodes: [{ id: 'init-root' }] },
      milestones: [{ id: 'ms-core-1', name: 'Core GA', targetDate: '2027-03-01' }],
    },
    ...Array.from({ length: extraCount }, (_, i) => ({
      id: `proj-extra-${String(i + 1)}`,
      slugId: `ext${String(i + 1).padStart(9, '0')}`,
      name: `Workstream ${String(i + 1).padStart(2, '0')}`,
      description: '',
      url: `https://linear.app/bluecoreenergy/project/ws-${String(i + 1)}`,
      startDate: '2026-04-01',
      startDateResolution: null,
      targetDate: '2027-11-30',
      targetDateResolution: null,
      priority: 3,
      completedAt: null,
      canceledAt: null,
      archivedAt: null,
      status: { id: 'ps-planned', name: 'Planned', type: 'planned' },
      lead: { id: 'usr-1', name: 'Demo User' },
      initiatives: { nodes: [{ id: 'init-root' }] },
      milestones: [],
    })),
  ];

  const issuesByProject: Record<string, unknown[]> = {
    'proj-ops-mvp': [
      {
        id: 'uuid-ops-1',
        identifier: 'OPS-1',
        title: 'Telemetry ingestion',
        description: 'start: 2026-03-05',
        dueDate: '2026-05-15',
        url: 'https://linear.app/bluecoreenergy/issue/OPS-1',
        priority: 2,
        state: { name: 'In Progress', type: 'started' },
        createdAt: '2026-01-01T00:00:00Z',
        completedAt: null,
        canceledAt: null,
        assignee: { id: 'usr-1', name: 'Demo User' },
        team: { id: 'team-1' },
        projectMilestone: null,
        parent: null,
      },
      {
        id: 'uuid-ops-2',
        identifier: 'OPS-2',
        title: 'Parser sub-task',
        description: 'start: 2026-03-10',
        dueDate: '2026-04-20',
        url: 'https://linear.app/bluecoreenergy/issue/OPS-2',
        priority: 3,
        state: { name: 'Todo', type: 'unstarted' },
        createdAt: '2026-01-01T00:00:00Z',
        completedAt: null,
        canceledAt: null,
        assignee: { id: 'usr-2', name: 'Nate Jones' },
        team: { id: 'team-1' },
        projectMilestone: null,
        parent: { id: 'uuid-ops-1', identifier: 'OPS-1' },
      },
    ],
    'proj-core': [
      {
        id: 'uuid-core-1',
        identifier: 'CORE-1',
        title: 'Core gateway',
        description: 'start: 2026-06-01',
        dueDate: '2026-09-01',
        url: 'https://linear.app/bluecoreenergy/issue/CORE-1',
        priority: 1,
        state: { name: 'Todo', type: 'unstarted' },
        createdAt: '2026-01-01T00:00:00Z',
        completedAt: null,
        canceledAt: null,
        assignee: { id: 'usr-2', name: 'Nate Jones' },
        team: { id: 'team-1' },
        projectMilestone: null,
        parent: null,
      },
    ],
  };

  const relationsByIssueId: Record<string, unknown> = {
    'uuid-ops-1': {
      id: 'uuid-ops-1',
      identifier: 'OPS-1',
      relations: { nodes: [{ type: 'blocks', relatedIssue: { identifier: 'CORE-1' } }] },
      children: { nodes: [{ id: 'uuid-ops-2', completedAt: null, state: { name: 'Todo', type: 'unstarted' } }] },
    },
    'uuid-ops-2': {
      id: 'uuid-ops-2',
      identifier: 'OPS-2',
      relations: { nodes: [] },
      children: { nodes: [] },
    },
    'uuid-core-1': {
      id: 'uuid-core-1',
      identifier: 'CORE-1',
      relations: { nodes: [{ type: 'blocked_by', relatedIssue: { identifier: 'OPS-1' } }] },
      children: { nodes: [] },
    },
  };

  await page.route('**/api/linear/graphql', async (route) => {
    const payload = route.request().postDataJSON() as {
      query?: string;
      variables?: Record<string, unknown>;
    } | null;
    const query = payload?.query ?? '';
    const variables = payload?.variables ?? {};
    const respond = (data: unknown) =>
      route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ data }) });

    if (query.includes('viewer')) {
      return respond({ viewer: { id: 'usr-1', name: 'Demo User' } });
    }
    if (query.includes('InitiativesDirectory')) {
      return respond({
        initiatives: { nodes: initiativesState, pageInfo: { hasNextPage: false, endCursor: null } },
      });
    }
    if (
      query.includes('ProjectDirectory') ||
      (query.includes('projects(') && !query.includes('ExternalProjectMilestones'))
    ) {
      return respond({
        projects: { nodes: projectsState, pageInfo: { hasNextPage: false, endCursor: null } },
      });
    }
    if (query.includes('projectStatuses(')) {
      return respond({
        projectStatuses: {
          nodes: [
            { id: 'ps-planned', name: 'Planned', type: 'planned', position: 0 },
            { id: 'ps-started', name: 'In Progress', type: 'started', position: 1 },
            { id: 'ps-completed', name: 'Completed', type: 'completed', position: 2 },
          ],
        },
      });
    }
    if (query.includes('ExternalProjectMilestones')) {
      const ids = (variables['ids'] as string[] | undefined) ?? [];
      return respond({
        projects: {
          nodes: projectsState
            .filter((p) => ids.includes(p.id))
            .map((p) => ({
              id: p.id,
              startDate: p.startDate,
              targetDate: p.targetDate,
              projectMilestones: { nodes: p.milestones },
            })),
        },
      });
    }
    if (query.includes('InitiativeExternalLinks')) {
      const init = initiativesState.find((i) => i.id === variables['id']);
      return respond({ initiative: { url: init?.url ?? null, externalLinks: { nodes: [] } } });
    }
    if (query.includes('ProjectExternalLinks')) {
      const proj = projectsState.find((p) => p.id === variables['id']);
      return respond({ project: { url: proj?.url ?? null, externalLinks: { nodes: [] } } });
    }
    if (query.includes('entityExternalLinkCreate')) {
      const input = (variables['input'] as Record<string, unknown> | undefined) ?? {};
      externalLinkCreates.push(input);
      return respond({
        entityExternalLinkCreate: {
          success: true,
          entityExternalLink: {
            id: 'ext-1',
            label: typeof input['label'] === 'string' ? input['label'] : '',
            url: typeof input['url'] === 'string' ? input['url'] : '',
          },
        },
      });
    }
    if (query.includes('ProjectSchedule')) {
      const pid = typeof variables['id'] === 'string' ? variables['id'] : '';
      const proj = projectsState.find((p) => p.id === pid);
      return respond({
        project: proj ? { startDate: proj.startDate, targetDate: proj.targetDate } : null,
      });
    }
    if (query.includes('project(id:')) {
      const pid = typeof variables['id'] === 'string' ? variables['id'] : '';
      projectIssueFetches.push(pid);
      const proj = projectsState.find((p) => p.id === pid);
      return respond({
        project: {
          name: proj?.name ?? 'Project',
          startDate: proj?.startDate ?? null,
          targetDate: proj?.targetDate ?? null,
          projectMilestones: { nodes: proj?.milestones ?? [] },
          issues: { nodes: issuesByProject[pid] ?? [] },
          doneIssues: { nodes: [] },
        },
      });
    }
    if (query.includes('relations')) {
      const ids = (variables['ids'] as string[] | undefined) ?? [];
      return respond({
        issues: {
          nodes: ids.map((id) => relationsByIssueId[id]).filter(Boolean),
        },
      });
    }
    if (query.includes('ScheduleComments')) {
      return respond({ issues: { nodes: [] } });
    }
    if (query.includes('workflowStates')) {
      return respond({
        workflowStates: {
          nodes: [
            { id: 'st-todo', name: 'Todo', type: 'unstarted', position: 0 },
            { id: 'st-started', name: 'In Progress', type: 'started', position: 1 },
            { id: 'st-done', name: 'Done', type: 'completed', position: 2 },
          ],
        },
      });
    }
    if (query.includes('users(')) {
      return respond({
        users: {
          nodes: [
            { id: 'usr-1', name: 'Demo User', displayName: 'Demo User', active: true },
            { id: 'usr-2', name: 'Nate Jones', displayName: 'Nate Jones', active: true },
          ],
        },
      });
    }
    if (query.includes('InitiativeSchedule')) {
      const init = initiativesState.find((i) => i.id === variables['id']);
      return respond({
        initiative: init ? { content: init.content, description: init.description, targetDate: init.targetDate } : null,
      });
    }
    if (query.includes('initiativeUpdate')) {
      const id = typeof variables['id'] === 'string' ? variables['id'] : '';
      const rawInput = (variables['input'] as Record<string, unknown> | undefined) ?? {
        ...(variables['name'] !== undefined ? { name: variables['name'] } : {}),
        ...(variables['status'] !== undefined ? { status: variables['status'] } : {}),
        ...(variables['ownerId'] !== undefined ? { ownerId: variables['ownerId'] } : {}),
        ...(variables['priority'] !== undefined ? { priority: variables['priority'] } : {}),
      };
      initiativeUpdates.push({ id, input: rawInput });
      const init = initiativesState.find((i) => i.id === id);
      if (init) {
        if (typeof rawInput['name'] === 'string') init.name = rawInput['name'];
        if (typeof rawInput['content'] === 'string') init.content = rawInput['content'];
        if (rawInput['targetDate'] !== undefined) init.targetDate = (rawInput['targetDate'] as string | null) ?? null;
        if (rawInput['targetDateResolution'] !== undefined) {
          init.targetDateResolution = (rawInput['targetDateResolution'] as string | null) ?? null;
        }
        if (typeof rawInput['status'] === 'string') init.status = rawInput['status'];
        if ('ownerId' in rawInput) {
          const ownerId = (rawInput['ownerId'] as string | null) ?? null;
          const user = ownerId
            ? [
                { id: 'usr-1', name: 'Demo User' },
                { id: 'usr-2', name: 'Nate Jones' },
              ].find((u) => u.id === ownerId)
            : null;
          init.owner = user ? { id: user.id, name: user.name } : null;
        }
      }
      return respond({ initiativeUpdate: { success: true } });
    }
    if (query.includes('projectUpdate')) {
      const id = typeof variables['id'] === 'string' ? variables['id'] : '';
      const rawInput = (variables['input'] as Record<string, unknown> | undefined) ?? {
        ...(variables['name'] !== undefined ? { name: variables['name'] } : {}),
        ...(variables['statusId'] !== undefined ? { statusId: variables['statusId'] } : {}),
        ...(variables['leadId'] !== undefined ? { leadId: variables['leadId'] } : {}),
        ...(variables['priority'] !== undefined ? { priority: variables['priority'] } : {}),
      };
      projectUpdates.push({ id, input: rawInput });
      const proj = projectsState.find((p) => p.id === id);
      if (proj) {
        if (typeof rawInput['name'] === 'string') proj.name = rawInput['name'];
        if (rawInput['startDate'] !== undefined) proj.startDate = (rawInput['startDate'] as string | null) ?? null;
        if (rawInput['startDateResolution'] !== undefined) {
          proj.startDateResolution = (rawInput['startDateResolution'] as string | null) ?? null;
        }
        if (rawInput['targetDate'] !== undefined) proj.targetDate = (rawInput['targetDate'] as string | null) ?? null;
        if (rawInput['targetDateResolution'] !== undefined) {
          proj.targetDateResolution = (rawInput['targetDateResolution'] as string | null) ?? null;
        }
        if (typeof rawInput['statusId'] === 'string') {
          const st = [
            { id: 'ps-planned', name: 'Planned', type: 'planned' },
            { id: 'ps-started', name: 'In Progress', type: 'started' },
            { id: 'ps-completed', name: 'Completed', type: 'completed' },
          ].find((s) => s.id === rawInput['statusId']);
          if (st) proj.status = st;
        }
        if ('leadId' in rawInput) {
          const leadId = (rawInput['leadId'] as string | null) ?? null;
          const user = leadId
            ? [
                { id: 'usr-1', name: 'Demo User' },
                { id: 'usr-2', name: 'Nate Jones' },
              ].find((u) => u.id === leadId)
            : null;
          proj.lead = user ? { id: user.id, name: user.name } : null;
        }
      }
      return respond({ projectUpdate: { success: true } });
    }

    return route.fulfill({
      status: 400,
      body: JSON.stringify({ errors: [{ message: `Unexpected query: ${query.slice(0, 60)}` }] }),
    });
  });

  return { projectIssueFetches, projectUpdates, initiativeUpdates, externalLinkCreates };
}
