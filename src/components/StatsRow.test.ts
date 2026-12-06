import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { GanttRowItem, Milestone, Task } from '@/types';
import StatsRow from './StatsRow';

function makeRow(overrides: Partial<GanttRowItem> = {}): GanttRowItem {
  return {
    rowKey: 'issue:ENG-1',
    kind: 'issue',
    id: 'ENG-1',
    uuid: overrides.rowKey ?? 'uuid-1',
    title: 'Sample row',
    description: '',
    startDate: '2026-05-05',
    due: '2026-05-10',
    priorityVal: 2,
    priority: 'High',
    status: 'Todo',
    statusType: 'unstarted',
    assignee: 'Alice',
    assigneeId: null,
    url: 'https://linear.app/test/issue/ENG-1',
    depth: 0,
    childCount: 0,
    isExpandable: false,
    isExpanded: false,
    teamId: 'team-1',
    projectId: 'proj-1',
    projectName: 'Project 1',
    blocks: [],
    blockedBy: [],
    progress: 0,
    totalChildren: 0,
    completedChildren: 0,
    ...overrides,
  };
}

function renderCardsFromProps(props: React.ComponentProps<typeof StatsRow>): [string, string][] {
  const html = renderToStaticMarkup(createElement(StatsRow, props));
  const texts = [...html.matchAll(/>([^<]+)</g)].map((m) => m[1]);
  const cards: [string, string][] = [];
  for (let i = 0; i + 1 < texts.length; i += 2) cards.push([texts[i + 1], texts[i]]);
  return cards;
}

function makeTask(overrides: Partial<Task> = {}): Task {
  return {
    id: 'ENG-1',
    uuid: 'uuid-1',
    title: 'Sample task',
    description: '',
    due: '2026-05-10',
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

/** Renders StatsRow and returns each card as label -> displayed value, in render order. */
function renderCards(tasks: Task[], unscheduledTasks?: Task[]): [string, string][] {
  const html = renderToStaticMarkup(createElement(StatsRow, { tasks, unscheduledTasks }));
  const texts = [...html.matchAll(/>([^<]+)</g)].map((m) => m[1]);
  const cards: [string, string][] = [];
  for (let i = 0; i + 1 < texts.length; i += 2) cards.push([texts[i + 1], texts[i]]);
  return cards;
}

const unscheduled = (id: string, overrides: Partial<Task> = {}) =>
  makeTask({ id, uuid: `u-${id}`, startDate: null, isDueImplicit: true, ...overrides });

describe('StatsRow', () => {
  const scheduled = [
    makeTask({ id: 'ENG-1', uuid: 'u-1', statusType: 'completed', status: 'Done', due: '2026-05-04' }),
    makeTask({ id: 'ENG-2', uuid: 'u-2', statusType: 'started', status: 'In Progress', due: '2026-05-10' }),
    makeTask({ id: 'ENG-3', uuid: 'u-3', statusType: 'unstarted', due: '2026-05-15' }),
  ];

  it('renders only the Unscheduled card when there are no scheduled issues', () => {
    const cards = renderCards([], [unscheduled('ENG-10'), unscheduled('ENG-11')]);
    expect(cards).toEqual([['Unscheduled', '2']]);
  });

  it('renders every scheduled card plus the unscheduled count when both exist', () => {
    const cards = renderCards(scheduled, [unscheduled('ENG-10'), unscheduled('ENG-11'), unscheduled('ENG-12')]);
    expect(cards).toEqual([
      ['Active', '2'],
      ['In Progress', '1'],
      ['Completed', '1'],
      ['Total Span', '11d'],
      ['Unscheduled', '3'],
    ]);
  });

  it('omits the Unscheduled card when there are no unscheduled issues', () => {
    const labels = renderCards(scheduled, []).map(([label]) => label);
    expect(labels).toEqual(['Active', 'In Progress', 'Completed', 'Total Span']);
    expect(renderCards(scheduled).map(([label]) => label)).not.toContain('Unscheduled');
  });

  it('does not count ignored canceled or duplicate unscheduled issues', () => {
    const cards = renderCards(
      [],
      [
        unscheduled('ENG-10'),
        unscheduled('ENG-11', { status: 'Duplicate', statusType: 'duplicate' }),
        unscheduled('ENG-12', { status: 'Rejected', statusType: 'canceled' }),
      ],
    );
    expect(cards).toEqual([['Unscheduled', '1']]);
  });

  it('omits the Unscheduled card when every unscheduled issue is ignored', () => {
    const cards = renderCards(scheduled, [unscheduled('ENG-10', { status: 'Duplicate', statusType: 'duplicate' })]);
    expect(cards.map(([label]) => label)).not.toContain('Unscheduled');
  });

  it('renders nothing when there are no scheduled and no unscheduled issues', () => {
    expect(renderToStaticMarkup(createElement(StatsRow, { tasks: [], unscheduledTasks: [] }))).toBe('');
    expect(renderToStaticMarkup(createElement(StatsRow, { tasks: [] }))).toBe('');
  });

  it('renders nothing when all issues are ignored', () => {
    const ignored = [makeTask({ status: 'Rejected', statusType: 'canceled' })];
    expect(renderToStaticMarkup(createElement(StatsRow, { tasks: ignored, unscheduledTasks: ignored }))).toBe('');
  });

  it('renders Unscheduled Milestones card only when unscheduled milestones > 0', () => {
    const milestones: Milestone[] = [
      { id: 'ms-dated', name: 'Dated', targetDate: '2026-05-12' },
      { id: 'ms-derived', name: 'Derived', targetDate: null },
      { id: 'ms-unsched', name: 'Unscheduled MS', targetDate: null },
    ];
    const tasksWithDerived = [makeTask({ id: 'ENG-5', uuid: 'u-5', milestoneId: 'ms-derived' })];
    const html = renderToStaticMarkup(
      createElement(StatsRow, { tasks: tasksWithDerived, unscheduledTasks: [], milestones }),
    );
    expect(html).toContain('Unscheduled Milestones');
    expect(html).not.toContain('>Unscheduled<');

    // Only unscheduled milestones (0 tasks) still renders the Unscheduled Milestones card
    const msOnlyHtml = renderToStaticMarkup(
      createElement(StatsRow, {
        tasks: [],
        unscheduledTasks: [],
        milestones: [{ id: 'ms-unsched', name: 'Unscheduled MS', targetDate: null }],
      }),
    );
    expect(msOnlyHtml).toContain('Unscheduled Milestones');

    // Hidden when 0 unscheduled milestones
    const zeroHtml = renderToStaticMarkup(
      createElement(StatsRow, {
        tasks: tasksWithDerived,
        unscheduledTasks: [],
        milestones: [milestones[0], milestones[1]],
      }),
    );
    expect(zeroHtml).not.toContain('Unscheduled Milestones');
  });
});

describe('StatsRow collapsing', () => {
  const scheduled = [makeTask({ id: 'ENG-1', uuid: 'u-1' })];
  const render = (tasks: Task[] = scheduled, unscheduledTasks: Task[] = []) =>
    renderToStaticMarkup(createElement(StatsRow, { tasks, unscheduledTasks }));
  const stubCollapsed = (value: string | null) =>
    vi.stubGlobal('localStorage', { getItem: () => value, setItem: () => {} });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('is expanded by default, with an unobtrusive hide control on the left', () => {
    stubCollapsed(null);
    const html = render();
    expect(html).toContain('Active');
    expect(html).toContain('aria-label="Hide summary"');
    expect(html).toContain('aria-expanded="true"');
    expect(html.indexOf('aria-label="Hide summary"')).toBeLessThan(html.indexOf('Active'));
    expect(html).not.toContain('Show summary');
  });

  it('is expanded when storage is unavailable', () => {
    vi.stubGlobal('localStorage', {
      getItem: () => {
        throw new Error('denied');
      },
    });
    expect(render()).toContain('Hide summary');
  });

  it('renders only a visible, labelled expand button when collapsed', () => {
    stubCollapsed('1');
    const html = render(scheduled, [makeTask({ id: 'ENG-9', uuid: 'u-9', startDate: null, isDueImplicit: true })]);
    expect(html).toMatch(/^<button[^>]*aria-expanded="false"/);
    expect(html).toContain('>Show summary<');
    expect(html).not.toContain('Active');
    expect(html).not.toContain('Unscheduled');
    expect(html).toContain('print:hidden');
  });

  it('still renders nothing when collapsed and there is nothing to summarise', () => {
    stubCollapsed('1');
    expect(render([], [])).toBe('');
  });
});

describe('StatsRow with rows (Initiative/Workspace view)', () => {
  it('computes Active, In Progress, Completed, Total Span, and Unscheduled across non-external rows', () => {
    const rows: GanttRowItem[] = [
      makeRow({
        rowKey: 'initiative:init-1',
        kind: 'initiative',
        id: 'INIT-1',
        status: 'Active',
        statusType: 'started',
        startDate: '2026-05-01',
        due: '2026-05-20',
      }),
      makeRow({
        rowKey: 'project:proj-1',
        kind: 'project',
        id: 'PROJ-1',
        status: 'Planned',
        statusType: 'unstarted',
        startDate: null,
        due: '2026-05-12',
      }),
      makeRow({
        rowKey: 'issue:ENG-1',
        kind: 'issue',
        id: 'ENG-1',
        status: 'Done',
        statusType: 'completed',
        startDate: '2026-05-02',
        due: '2026-05-08',
      }),
      makeRow({
        rowKey: 'issue:ENG-2',
        kind: 'issue',
        id: 'ENG-2',
        status: 'Canceled',
        statusType: 'canceled',
        startDate: '2026-04-01',
        due: '2026-06-30',
      }),
      makeRow({
        rowKey: 'issue:EXT-1',
        kind: 'issue',
        id: 'EXT-1',
        status: 'In Progress',
        statusType: 'started',
        startDate: '2026-03-01',
        due: '2026-07-01',
        isExternal: true,
      }),
    ];

    const unscheduledRows: GanttRowItem[] = [
      makeRow({ rowKey: 'issue:ENG-10', id: 'ENG-10', isUnscheduled: true }),
      makeRow({
        rowKey: 'issue:ENG-11',
        id: 'ENG-11',
        isUnscheduled: true,
        statusType: 'canceled',
        status: 'Canceled',
      }),
      makeRow({ rowKey: 'issue:EXT-2', id: 'EXT-2', isUnscheduled: true, isExternal: true }),
    ];

    const cards = renderCardsFromProps({ tasks: [], rows, unscheduledRows });
    expect(cards).toEqual([
      ['Active', '2'],
      ['In Progress', '1'],
      ['Completed', '1'],
      ['Total Span', '19d'],
      ['Unscheduled', '1'],
    ]);
  });

  it('uses due when startDate is null for Total Span and falls back to unscheduledTasks when unscheduledRows is omitted', () => {
    const rows: GanttRowItem[] = [
      makeRow({ rowKey: 'project:p1', kind: 'project', startDate: null, due: '2026-05-05' }),
      makeRow({ rowKey: 'project:p2', kind: 'project', startDate: null, due: '2026-05-15' }),
    ];
    const cards = renderCardsFromProps({
      tasks: [],
      rows,
      unscheduledTasks: [unscheduled('ENG-20'), unscheduled('ENG-21')],
    });
    expect(cards).toEqual([
      ['Active', '2'],
      ['In Progress', '0'],
      ['Completed', '0'],
      ['Total Span', '10d'],
      ['Unscheduled', '2'],
    ]);
  });

  it('renders nothing when rows only contains external or canceled rows and no unscheduled items', () => {
    const rows: GanttRowItem[] = [
      makeRow({ rowKey: 'issue:EXT-1', isExternal: true }),
      makeRow({ rowKey: 'issue:ENG-2', statusType: 'canceled', status: 'Canceled' }),
    ];
    expect(renderToStaticMarkup(createElement(StatsRow, { tasks: [], rows, unscheduledRows: [] }))).toBe('');
  });

  it('deduplicates multi-parent projects sharing the same uuid and kind', () => {
    const rows: GanttRowItem[] = [
      makeRow({ rowKey: 'init:a/proj:p1', kind: 'project', uuid: 'p1', due: '2026-05-10' }),
      makeRow({ rowKey: 'init:b/proj:p1', kind: 'project', uuid: 'p1', due: '2026-05-10' }),
    ];
    const cards = renderCardsFromProps({ tasks: [], rows, unscheduledRows: [] });
    expect(cards[0]).toEqual(['Active', '1']);
  });
});
