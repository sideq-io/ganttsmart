import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const { linearRequestMock } = vi.hoisted(() => ({
  linearRequestMock: vi.fn(),
}));

vi.mock('@/backend', () => ({
  backend: {
    linearRequest: linearRequestMock,
  },
}));

import {
  INITIATIVE_SCHEDULE_QUERY,
  PROJECT_SCHEDULE_QUERY,
  createEntityExternalLink,
  fetchEntityExternalLinks,
  fetchInitiatives,
  fetchProjectDirectory,
  fetchProjectMilestonesBatch,
  fetchProjectStatuses,
  parseInitiativeStartDate,
  stripScheduleBlockFromMarkdown,
  updateInitiativeOwner,
  updateInitiativePriority,
  updateInitiativeSchedule,
  updateInitiativeStatus,
  updateInitiativeTitle,
  updateProjectLead,
  updateProjectPriority,
  updateProjectSchedule,
  updateProjectStatus,
  updateProjectTitle,
  upsertScheduleBlockInMarkdown,
} from './linear';

function jsonResponse(data: unknown): Response {
  return new Response(JSON.stringify({ data }), {
    status: 200,
    headers: { 'content-type': 'application/json' },
  });
}

describe('Initiative & Project markdown schedule helpers', () => {
  it('parses start date from GanttSmart Schedule block or legacy fallback', () => {
    expect(parseInitiativeStartDate('Overview\n\n**GanttSmart Schedule**\nstart: 2026-04-01')).toBe('2026-04-01');
    expect(parseInitiativeStartDate('', 'Legacy description\nstart: 2026-05-10')).toBe('2026-05-10');
    expect(parseInitiativeStartDate('No dates here', '')).toBeNull();
  });

  it('strips and upserts schedule block cleanly including empty-content space workaround', () => {
    expect(stripScheduleBlockFromMarkdown('Intro\n\n**GanttSmart Schedule**\nstart: 2026-04-01')).toBe('Intro');
    expect(upsertScheduleBlockInMarkdown('Intro', '2026-06-01')).toBe(
      'Intro\n\n**GanttSmart Schedule**\nstart: 2026-06-01',
    );
    expect(upsertScheduleBlockInMarkdown('Intro\n\n**GanttSmart Schedule**\nstart: 2026-06-01', '2026-07-01')).toBe(
      'Intro\n\n**GanttSmart Schedule**\nstart: 2026-07-01',
    );
    // Clearing when only schedule block existed returns single space so Linear initiativeUpdate does not ignore it
    expect(upsertScheduleBlockInMarkdown('**GanttSmart Schedule**\nstart: 2026-06-01', null)).toBe(' ');
    expect(upsertScheduleBlockInMarkdown('', null)).toBeNull();
    // Escaped markdown from Linear editor should be stripped cleanly without leaving duplicate blocks
    expect(stripScheduleBlockFromMarkdown('Intro\n\n\\*\\*GanttSmart Schedule\\*\\*\nstart: 2026\\-04\\-01')).toBe(
      'Intro',
    );
    expect(
      upsertScheduleBlockInMarkdown('Intro\n\n\\*\\*GanttSmart Schedule\\*\\*\nstart: 2026\\-04\\-01', '2026-08-01'),
    ).toBe('Intro\n\n**GanttSmart Schedule**\nstart: 2026-08-01');
  });
});

describe('Directory & milestone batch queries', () => {
  beforeEach(() => {
    linearRequestMock.mockReset();
  });

  it('paginates fetchInitiatives, skips archived & Canceled, and normalizes fields', async () => {
    linearRequestMock
      .mockResolvedValueOnce(
        jsonResponse({
          initiatives: {
            nodes: [
              {
                id: 'init-1',
                slugId: 'I-7',
                name: 'BC15 Gen 1',
                description: 'Main program',
                content: '**GanttSmart Schedule**\nstart: 2026-01-15',
                url: 'https://linear.app/test/initiative/I-7',
                status: 'Active',
                health: 'onTrack',
                priority: 1,
                targetDate: '2028-12-31',
                targetDateResolution: 'year',
                parentInitiative: null,
                owner: { id: 'u-1', name: 'Andrew' },
              },
              {
                id: 'init-canceled',
                name: 'Dropped',
                status: 'Canceled',
              },
              {
                id: 'init-archived',
                name: 'Old',
                status: 'Completed',
                archivedAt: '2026-01-01T00:00:00Z',
              },
            ],
            pageInfo: { hasNextPage: true, endCursor: 'c1' },
          },
        }),
      )
      .mockResolvedValueOnce(
        jsonResponse({
          initiatives: {
            nodes: [
              {
                id: 'init-2',
                slugId: 'I-13',
                name: 'Alpha Ops',
                status: 'Planned',
                parentInitiative: { id: 'init-1' },
                owner: null,
              },
            ],
            pageInfo: { hasNextPage: false, endCursor: null },
          },
        }),
      );

    const res = await fetchInitiatives('token');
    expect(res).toHaveLength(2);
    expect(res.map((i) => i.name)).toEqual(['Alpha Ops', 'BC15 Gen 1']);
    const root = res.find((i) => i.id === 'init-1');
    expect(root).toBeDefined();
    expect(root?.startDate).toBe('2026-01-15');
    expect(root?.targetDateResolution).toBe('year');
    expect(root?.statusType).toBe('started');
    const sub = res.find((i) => i.id === 'init-2');
    expect(sub).toBeDefined();
    expect(sub?.parentInitiativeId).toBe('init-1');
    expect(sub?.statusType).toBe('unstarted');
    expect(sub?.ownerName).toBe('Unassigned');
  });

  it('paginates fetchProjectDirectory, skips canceled/archived, normalizes planned -> unstarted, and maps slugId', async () => {
    linearRequestMock.mockResolvedValueOnce(
      jsonResponse({
        projects: {
          nodes: [
            {
              id: 'p-1',
              slugId: '5114378da6de',
              name: 'Reactor Core',
              startDate: '2026-03-01',
              startDateResolution: 'month',
              targetDate: '2027-06-30',
              targetDateResolution: 'quarter',
              priority: 2,
              status: { id: 'ps-1', name: 'Planned', type: 'planned' },
              lead: { id: 'u-2', name: 'Bob' },
              initiatives: { nodes: [{ id: 'init-1' }, { id: 'init-2' }] },
            },
            {
              id: 'p-2',
              name: 'No Slug Project',
              status: { id: 'ps-2', name: 'In Progress', type: 'started' },
            },
            {
              id: 'p-canceled',
              name: 'Dead Project',
              status: { id: 'ps-c', name: 'Canceled', type: 'canceled' },
            },
          ],
          pageInfo: { hasNextPage: false, endCursor: null },
        },
      }),
    );

    const projects = await fetchProjectDirectory('token');
    expect((linearRequestMock.mock.calls[0]?.[1] as { query: string }).query).toContain('slugId');
    expect(projects).toHaveLength(2);
    const reactor = projects.find((p) => p.id === 'p-1');
    expect(reactor).toMatchObject({
      id: 'p-1',
      slugId: '5114378da6de',
      statusType: 'unstarted',
      startDateResolution: 'month',
      targetDateResolution: 'quarter',
      initiativeIds: ['init-1', 'init-2'],
      leadName: 'Bob',
    });
    const noSlug = projects.find((p) => p.id === 'p-2');
    expect(noSlug?.slugId).toBeNull();
  });

  it('sorts fetchProjectStatuses by position and batches fetchProjectMilestonesBatch', async () => {
    linearRequestMock
      .mockResolvedValueOnce(
        jsonResponse({
          projectStatuses: {
            nodes: [
              { id: 's2', name: 'In Progress', type: 'started', position: 2 },
              { id: 's1', name: 'Backlog', type: 'backlog', position: 1 },
            ],
          },
        }),
      )
      .mockResolvedValueOnce(
        jsonResponse({
          projects: {
            nodes: [
              {
                id: 'p-1',
                startDate: '2026-01-01',
                targetDate: '2026-12-31',
                projectMilestones: {
                  nodes: [{ id: 'm-1', name: 'PDR', targetDate: '2026-06-01' }],
                },
              },
            ],
          },
        }),
      );

    const statuses = await fetchProjectStatuses('token');
    expect(statuses.map((s) => s.id)).toEqual(['s1', 's2']);

    const milestones = await fetchProjectMilestonesBatch('token', ['p-1']);
    expect(milestones.get('p-1')?.milestones[0]?.name).toBe('PDR');

    linearRequestMock.mockRejectedValueOnce(new Error('503 Service Unavailable'));
    await expect(fetchProjectMilestonesBatch('token', ['p-1'])).rejects.toThrow('503 Service Unavailable');
  });
});

describe('Project & Initiative mutations + external links', () => {
  beforeEach(() => {
    vi.useFakeTimers();
    linearRequestMock.mockReset();
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it('updates project schedule clearing resolutions by default and preserving explicit resolution on undo', async () => {
    linearRequestMock.mockImplementation((_token: string, body: { query: string }) => {
      if (body.query === PROJECT_SCHEDULE_QUERY) {
        return Promise.resolve(jsonResponse({ project: { startDate: '2026-04-01', targetDate: '2026-08-01' } }));
      }
      return Promise.resolve(jsonResponse({ projectUpdate: { success: true } }));
    });

    const p1 = updateProjectSchedule('token', 'p-1', { startDate: '2026-04-01', targetDate: '2026-08-01' });
    await vi.advanceTimersByTimeAsync(500);
    await p1;

    const firstBody = linearRequestMock.mock.calls[0]?.[1] as { variables: { input: Record<string, unknown> } };
    expect(firstBody.variables.input).toEqual({
      startDate: '2026-04-01',
      startDateResolution: null,
      targetDate: '2026-08-01',
      targetDateResolution: null,
    });

    const p2 = updateProjectSchedule('token', 'p-1', {
      targetDate: '2026-09-30',
      targetDateResolution: 'quarter',
    });
    await vi.advanceTimersByTimeAsync(500);
    await p2;

    const updateCalls = linearRequestMock.mock.calls.filter((c) =>
      (c[1] as { query: string }).query.includes('projectUpdate'),
    );
    const secondBody = updateCalls[1]?.[1] as { variables: { input: Record<string, unknown> } };
    expect(secondBody.variables.input).toEqual({
      targetDate: '2026-09-30',
      targetDateResolution: 'quarter',
    });
  });

  it('rejects project schedule where startDate > targetDate (full and partial patches)', async () => {
    linearRequestMock.mockImplementation((_token: string, body: { query: string }) => {
      if (body.query === PROJECT_SCHEDULE_QUERY) {
        return Promise.resolve(jsonResponse({ project: { startDate: '2026-04-01', targetDate: '2026-08-01' } }));
      }
      return Promise.resolve(jsonResponse({ projectUpdate: { success: true } }));
    });

    const p = updateProjectSchedule('token', 'p-1', { startDate: '2026-09-01', targetDate: '2026-08-01' });
    const caught = p.then(
      () => null,
      (e: unknown) => e,
    );
    await vi.advanceTimersByTimeAsync(500);
    const err = await caught;
    expect(err).toBeInstanceOf(Error);
    expect((err as Error).message).toContain('Start date cannot be after target date');

    const pPartial = updateProjectSchedule('token', 'p-1', { startDate: '2026-10-01' });
    const caughtPartial = pPartial.then(
      () => null,
      (e: unknown) => e,
    );
    await vi.advanceTimersByTimeAsync(500);
    const errPartial = await caughtPartial;
    expect(errPartial).toBeInstanceOf(Error);
    expect((errPartial as Error).message).toContain('Start date cannot be after target date');
  });

  it('updates project title, lead, status, and priority', async () => {
    linearRequestMock.mockImplementation(() => Promise.resolve(jsonResponse({ projectUpdate: { success: true } })));

    await updateProjectTitle('token', 'p-1', 'New Name');
    await updateProjectLead('token', 'p-1', 'u-9');
    await updateProjectStatus('token', 'p-1', 'ps-2');
    await updateProjectPriority('token', 'p-1', 1);

    expect(linearRequestMock).toHaveBeenCalledTimes(4);
  });

  it('updates initiative schedule via INITIATIVE_SCHEDULE_QUERY and initiativeUpdate', async () => {
    linearRequestMock.mockImplementation((_token: string, body: { query: string }) => {
      if (body.query === INITIATIVE_SCHEDULE_QUERY) {
        return Promise.resolve(
          jsonResponse({
            initiative: {
              content: 'Program overview',
              description: '',
              targetDate: '2027-06-30',
            },
          }),
        );
      }
      return Promise.resolve(jsonResponse({ initiativeUpdate: { success: true } }));
    });

    const p = updateInitiativeSchedule('token', 'init-1', {
      startDate: '2026-02-01',
      targetDate: '2027-09-30',
    });
    await vi.advanceTimersByTimeAsync(500);
    await p;

    const updateCall = linearRequestMock.mock.calls.find((c) =>
      (c[1] as { query: string }).query.includes('initiativeUpdate'),
    );
    expect(updateCall).toBeDefined();
    const vars = (updateCall?.[1] as { variables: { input: Record<string, unknown> } }).variables;
    expect(vars.input).toEqual({
      targetDate: '2027-09-30',
      targetDateResolution: null,
      content: 'Program overview\n\n**GanttSmart Schedule**\nstart: 2026-02-01',
    });
  });

  it('clears initiative start date with single space and strips legacy description tag', async () => {
    linearRequestMock.mockImplementation((_token: string, body: { query: string }) => {
      if (body.query === INITIATIVE_SCHEDULE_QUERY) {
        return Promise.resolve(
          jsonResponse({
            initiative: {
              content: '**GanttSmart Schedule**\nstart: 2026-02-01',
              description: 'start: 2026-02-01\nLegacy summary',
              targetDate: '2027-06-30',
            },
          }),
        );
      }
      return Promise.resolve(jsonResponse({ initiativeUpdate: { success: true } }));
    });

    const p = updateInitiativeSchedule('token', 'init-1', { startDate: null });
    await vi.advanceTimersByTimeAsync(500);
    await p;

    const updateCall = linearRequestMock.mock.calls.find((c) =>
      (c[1] as { query: string }).query.includes('initiativeUpdate'),
    );
    expect(updateCall).toBeDefined();
    const vars = (updateCall?.[1] as { variables: { input: Record<string, unknown> } }).variables;
    expect(vars.input).toEqual({
      content: ' ',
      description: 'Legacy summary',
    });
  });

  it('updates initiative title, owner, status, and priority', async () => {
    linearRequestMock.mockImplementation(() => Promise.resolve(jsonResponse({ initiativeUpdate: { success: true } })));

    await updateInitiativeTitle('token', 'init-1', 'Updated Init');
    await updateInitiativeOwner('token', 'init-1', 'u-3');
    await updateInitiativeStatus('token', 'init-1', 'Completed');
    await updateInitiativePriority('token', 'init-1', 3);

    expect(linearRequestMock).toHaveBeenCalledTimes(4);
  });

  it('fetches and creates entity external links for initiatives', async () => {
    linearRequestMock
      .mockResolvedValueOnce(
        jsonResponse({
          initiative: {
            url: 'https://linear.app/test/initiative/I-7',
            externalLinks: { nodes: [] },
          },
        }),
      )
      .mockResolvedValueOnce(
        jsonResponse({
          entityExternalLinkCreate: {
            success: true,
            entityExternalLink: {
              id: 'link-1',
              label: 'Open in GanttSmart',
              url: 'https://ganttsmart.example/app?initiative=init-1',
            },
          },
        }),
      );

    const meta = await fetchEntityExternalLinks('token', { kind: 'initiative', id: 'init-1' });
    expect(meta.url).toBe('https://linear.app/test/initiative/I-7');

    const created = await createEntityExternalLink(
      'token',
      { kind: 'initiative', id: 'init-1' },
      'https://ganttsmart.example',
      { existingLinks: meta.externalLinks, projectUrl: meta.url },
    );
    expect(created.created).toBe(true);
    expect(created.link.url).toBe('https://ganttsmart.example/app?initiative=init-1');

    const dedup = await createEntityExternalLink(
      'token',
      { kind: 'initiative', id: 'init-1' },
      'https://ganttsmart.example',
      { existingLinks: [created.link], projectUrl: meta.url },
    );
    expect(dedup.created).toBe(false);
  });
});
