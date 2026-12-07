import { describe, expect, it } from 'vitest';
import type { Filters, InitiativeNode, ProjectNode, Task } from '@/types';
import {
  buildBreadcrumbSegments,
  buildWorkspaceTreeRows,
  computeDescendantDateSpan,
  getInitiativeSearchSubtitle,
  getMemberProjectIds,
  getProjectSearchSubtitle,
  type LoadedProjectTasks,
} from './workspaceTree';

const defaultFilters: Filters = {
  assignee: '',
  status: '',
  search: '',
  dateFrom: '',
  dateTo: '',
  showCompleted: true,
};

function makeInit(overrides: Partial<InitiativeNode> & { id: string; name: string }): InitiativeNode {
  return {
    slugId: overrides.id,
    description: '',
    content: '',
    url: `https://linear.app/test/initiative/${overrides.id}`,
    status: 'Active',
    statusType: 'started',
    health: 'onTrack',
    priorityVal: 2,
    priority: 'High',
    ownerName: 'Alice',
    ownerId: 'user-1',
    startDate: null,
    targetDate: null,
    targetDateResolution: null,
    parentInitiativeId: null,
    ...overrides,
  };
}

function makeProject(overrides: Partial<ProjectNode> & { id: string; name: string }): ProjectNode {
  return {
    description: '',
    url: `https://linear.app/test/project/${overrides.id}`,
    startDate: null,
    startDateResolution: null,
    targetDate: null,
    targetDateResolution: null,
    status: 'In Progress',
    statusId: 'ps-1',
    statusType: 'started',
    priorityVal: 2,
    priority: 'High',
    leadName: 'Bob',
    leadId: 'user-2',
    initiativeIds: [],
    milestones: [],
    ...overrides,
  };
}

function makeTask(overrides: Partial<Task> & { id: string; uuid: string; title: string }): Task {
  return {
    description: '',
    due: '2026-06-15',
    startDate: '2026-06-01',
    priorityVal: 2,
    priority: 'High',
    status: 'In Progress',
    statusType: 'started',
    assignee: 'Alice',
    assigneeId: 'user-1',
    url: `https://linear.app/test/issue/${overrides.id}`,
    teamId: 'team-1',
    blocks: [],
    blockedBy: [],
    progress: 0,
    totalChildren: 0,
    completedChildren: 0,
    projectId: 'proj-1',
    projectName: 'Ops MVP',
    ...overrides,
  };
}

function makeLoaded(tasks: Task[], unscheduledTasks: Task[] = []): LoadedProjectTasks {
  return {
    tasks,
    unscheduledTasks,
    externalTasks: [],
    externalUnscheduledTasks: [],
    fetchedAt: 1000,
  };
}

describe('workspaceTree', () => {
  const initRoot = makeInit({ id: 'init-root', slugId: 'I-7', name: 'BC15 Gen 1' });
  const initOps = makeInit({
    id: 'init-ops',
    slugId: 'I-13',
    name: 'Operations Software',
    parentInitiativeId: 'init-root',
  });
  const initNoDates = makeInit({
    id: 'init-empty',
    slugId: 'I-99',
    name: 'Undated Sub-init',
    parentInitiativeId: 'init-root',
  });

  const projOps = makeProject({
    id: 'proj-ops',
    name: 'Ops MVP',
    startDate: '2026-04-01',
    targetDate: '2026-09-30',
    initiativeIds: ['init-ops'],
  });
  const projShared = makeProject({
    id: 'proj-shared',
    name: 'Shared Core',
    startDate: '2026-03-01',
    targetDate: '2026-12-31',
    initiativeIds: ['init-root', 'init-ops'],
  });
  const projStandalone = makeProject({
    id: 'proj-solo',
    name: 'Standalone Tool',
    startDate: '2026-05-01',
    targetDate: '2026-05-30',
    initiativeIds: [],
  });

  const initiativesById = new Map([
    [initRoot.id, initRoot],
    [initOps.id, initOps],
    [initNoDates.id, initNoDates],
  ]);
  const projectsById = new Map([
    [projOps.id, projOps],
    [projShared.id, projShared],
    [projStandalone.id, projStandalone],
  ]);

  describe('buildBreadcrumbSegments & search subtitles', () => {
    it('builds Initiative root, None, Initiative -> Sub-initiative -> Project, and standalone None -> Project segments', () => {
      expect(buildBreadcrumbSegments({ kind: 'workspace', id: '' }, initiativesById, projectsById)).toEqual([
        { scope: { kind: 'workspace', id: '' }, label: 'Initiative' },
      ]);
      expect(buildBreadcrumbSegments({ kind: 'none', id: '' }, initiativesById, projectsById)).toEqual([
        { scope: { kind: 'none', id: '' }, label: 'None' },
      ]);

      const initSegs = buildBreadcrumbSegments({ kind: 'initiative', id: 'init-ops' }, initiativesById, projectsById);
      expect(initSegs.map((s) => s.label)).toEqual(['BC15 Gen 1', 'Operations Software']);
      expect(initSegs[0]?.scope).toEqual({ kind: 'initiative', id: 'init-root' });

      const projSegs = buildBreadcrumbSegments({ kind: 'project', id: 'proj-ops' }, initiativesById, projectsById);
      expect(projSegs.map((s) => s.label)).toEqual(['BC15 Gen 1', 'Operations Software', 'Ops MVP']);
      expect(projSegs[0]?.scope).toEqual({ kind: 'initiative', id: 'init-root' });

      const soloSegs = buildBreadcrumbSegments({ kind: 'project', id: 'proj-solo' }, initiativesById, projectsById);
      expect(soloSegs.map((s) => s.label)).toEqual(['None', 'Standalone Tool']);
      expect(soloSegs[0]?.scope).toEqual({ kind: 'none', id: '' });
    });

    it('uses preferredInitiativePath when a project belongs to multiple initiatives', () => {
      const segs = buildBreadcrumbSegments({ kind: 'project', id: 'proj-shared' }, initiativesById, projectsById, [
        'init-root',
        'init-ops',
      ]);
      expect(segs.map((s) => s.label)).toEqual(['BC15 Gen 1', 'Operations Software', 'Shared Core']);
    });

    it('formats search subtitles for nested initiatives and projects', () => {
      expect(getInitiativeSearchSubtitle('init-root', initiativesById)).toBe('Workspace');
      expect(getInitiativeSearchSubtitle('init-ops', initiativesById)).toBe('BC15 Gen 1');
      expect(getProjectSearchSubtitle(projOps, initiativesById)).toBe('BC15 Gen 1 / Operations Software');
      expect(getProjectSearchSubtitle(projStandalone, initiativesById)).toBe('Workspace');
    });
  });

  describe('computeDescendantDateSpan & getMemberProjectIds', () => {
    it('rolls up minStart and maxEnd across sub-initiatives and projects', () => {
      expect(computeDescendantDateSpan('init-root', initiativesById, projectsById)).toEqual({
        minStart: '2026-03-01',
        maxEnd: '2026-12-31',
      });
      expect(computeDescendantDateSpan('init-empty', initiativesById, projectsById)).toEqual({
        minStart: null,
        maxEnd: null,
      });
    });

    it('collects descendant member projects for an initiative and standalone projects for none scope', () => {
      const ids = getMemberProjectIds({ kind: 'initiative', id: 'init-root' }, initiativesById, projectsById);
      expect([...ids].sort()).toEqual(['proj-ops', 'proj-shared']);
      const noneIds = getMemberProjectIds({ kind: 'none', id: '' }, initiativesById, projectsById);
      expect([...noneIds]).toEqual(['proj-solo']);
    });
  });

  describe('buildWorkspaceTreeRows (selected level - 1 collapse)', () => {
    it('shows direct issues at depth 0 and collapses sub-issues by default in Project scope', () => {
      const parent = makeTask({
        id: 'ENG-1',
        uuid: 'u-1',
        title: 'Parent Issue',
        totalChildren: 1,
        projectId: 'proj-ops',
      });
      const child = makeTask({
        id: 'ENG-2',
        uuid: 'u-2',
        title: 'Child Sub-issue',
        parentId: 'ENG-1',
        projectId: 'proj-ops',
      });
      const tasksByProjectId = new Map([['proj-ops', makeLoaded([parent, child])]]);

      const collapsed = buildWorkspaceTreeRows({
        activeScope: { kind: 'project', id: 'proj-ops' },
        initiativesById,
        projectsById,
        tasksByProjectId,
        expandedRowKeys: new Set(),
        customOrder: [],
        filters: defaultFilters,
      });

      expect(collapsed.rows.map((r) => r.id)).toEqual(['ENG-1']);
      expect(collapsed.rows[0]?.isExpandable).toBe(true);
      expect(collapsed.rows[0]?.isExpanded).toBe(false);
      expect(collapsed.hiddenInto.get('ENG-2')).toBe('ENG-1');

      const expanded = buildWorkspaceTreeRows({
        activeScope: { kind: 'project', id: 'proj-ops' },
        initiativesById,
        projectsById,
        tasksByProjectId,
        expandedRowKeys: new Set(['ENG-1']),
        customOrder: [],
        filters: defaultFilters,
      });

      expect(expanded.rows.map((r) => [r.id, r.depth])).toEqual([
        ['ENG-1', 0],
        ['ENG-2', 1],
      ]);
      expect(expanded.hiddenInto.size).toBe(0);
    });

    it('shows direct sub-initiatives and projects collapsed by default in Initiative scope and classifies dateless leaves as unscheduled', () => {
      const t1 = makeTask({ id: 'OPS-1', uuid: 'o-1', title: 'Build telemetry', projectId: 'proj-ops' });
      const tasksByProjectId = new Map([['proj-ops', makeLoaded([t1])]]);

      const res = buildWorkspaceTreeRows({
        activeScope: { kind: 'initiative', id: 'init-root' },
        initiativesById,
        projectsById,
        tasksByProjectId,
        expandedRowKeys: new Set(),
        customOrder: [],
        filters: defaultFilters,
      });

      expect(res.rows.map((r) => [r.kind, r.title, r.startDate, r.due, r.isStartImplicit, r.isDueImplicit])).toEqual([
        ['initiative', 'Operations Software', '2026-03-01', '2026-12-31', true, true],
        ['project', 'Shared Core', '2026-03-01', '2026-12-31', undefined, undefined],
      ]);
      expect(res.unscheduledRows.map((r) => r.title)).toEqual(['Undated Sub-init']);
      // Loaded issue inside collapsed sub-initiative rolls up to the sub-initiative bar
      expect(res.hiddenInto.get('OPS-1')).toBe('init:init-ops');
      expect(res.unloadedProjectIds).toEqual(['proj-shared']);
    });

    it('expands sub-initiative -> project -> issues using distinct path-qualified rowKeys for shared projects', () => {
      const sharedTask = makeTask({ id: 'CORE-1', uuid: 'c-1', title: 'Core API', projectId: 'proj-shared' });
      const tasksByProjectId = new Map([['proj-shared', makeLoaded([sharedTask])]]);

      const expandedKeys = new Set(['init:init-ops', 'init:init-ops/proj:proj-shared', 'proj:proj-shared']);

      const res = buildWorkspaceTreeRows({
        activeScope: { kind: 'initiative', id: 'init-root' },
        initiativesById,
        projectsById,
        tasksByProjectId,
        expandedRowKeys: expandedKeys,
        customOrder: [],
        filters: defaultFilters,
      });

      expect(res.rows.map((r) => [r.rowKey, r.depth])).toEqual([
        ['init:init-ops', 0],
        ['init:init-ops/proj:proj-ops', 1],
        ['init:init-ops/proj:proj-shared', 1],
        ['init:init-ops/proj:proj-shared/CORE-1', 2],
        ['proj:proj-shared', 0],
        ['proj:proj-shared/CORE-1', 1],
      ]);
    });

    it('auto-reveals matching descendants when search filter is active', () => {
      const t1 = makeTask({ id: 'OPS-42', uuid: 'o-42', title: 'Turbine valve check', projectId: 'proj-ops' });
      const tasksByProjectId = new Map([['proj-ops', makeLoaded([t1])]]);

      const res = buildWorkspaceTreeRows({
        activeScope: { kind: 'initiative', id: 'init-root' },
        initiativesById,
        projectsById,
        tasksByProjectId,
        expandedRowKeys: new Set(),
        customOrder: [],
        filters: { ...defaultFilters, search: 'valve' },
      });

      expect(res.rows.map((r) => [r.kind, r.title])).toEqual([
        ['initiative', 'Operations Software'],
        ['project', 'Ops MVP'],
        ['issue', 'Turbine valve check'],
      ]);
    });

    it('maps project slugId uppercased to row id, falls back to PROJ when missing, and matches search by slugId', () => {
      const withSlug = makeProject({
        id: 'proj-with-slug',
        slugId: '5114378da6de',
        name: 'GanttSmart Core',
        startDate: '2026-04-01',
        targetDate: '2026-08-01',
        initiativeIds: ['init-root'],
      });
      const withoutSlug = makeProject({
        id: 'proj-no-slug',
        slugId: null,
        name: 'Legacy Project',
        startDate: '2026-04-01',
        targetDate: '2026-08-01',
        initiativeIds: ['init-root'],
      });
      const slugProjects = new Map(projectsById);
      slugProjects.set(withSlug.id, withSlug);
      slugProjects.set(withoutSlug.id, withoutSlug);

      const res = buildWorkspaceTreeRows({
        activeScope: { kind: 'initiative', id: 'init-root' },
        initiativesById,
        projectsById: slugProjects,
        tasksByProjectId: new Map(),
        expandedRowKeys: new Set(),
        customOrder: [],
        filters: defaultFilters,
      });

      expect(res.rows.find((r) => r.uuid === 'proj-with-slug')?.id).toBe('5114378DA6DE');
      expect(res.rows.find((r) => r.uuid === 'proj-no-slug')?.id).toBe('PROJ');

      // Search filter matches project row by its slugId (case-insensitive)
      const searchRes = buildWorkspaceTreeRows({
        activeScope: { kind: 'initiative', id: 'init-root' },
        initiativesById,
        projectsById: slugProjects,
        tasksByProjectId: new Map(),
        expandedRowKeys: new Set(),
        customOrder: [],
        filters: { ...defaultFilters, search: '5114378da6de' },
      });
      expect(searchRes.rows.map((r) => r.uuid)).toEqual(['proj-with-slug']);
    });

    it('renders top-level initiatives and standalone projects at Workspace root and only standalone projects in None scope', () => {
      const res = buildWorkspaceTreeRows({
        activeScope: { kind: 'workspace', id: '' },
        initiativesById,
        projectsById,
        tasksByProjectId: new Map(),
        expandedRowKeys: new Set(),
        customOrder: [],
        filters: defaultFilters,
      });

      expect(res.rows.map((r) => [r.kind, r.title])).toEqual([
        ['initiative', 'BC15 Gen 1'],
        ['project', 'Standalone Tool'],
      ]);

      const noneRes = buildWorkspaceTreeRows({
        activeScope: { kind: 'none', id: '' },
        initiativesById,
        projectsById,
        tasksByProjectId: new Map(),
        expandedRowKeys: new Set(),
        customOrder: [],
        filters: defaultFilters,
      });

      expect(noneRes.rows.map((r) => [r.kind, r.title])).toEqual([['project', 'Standalone Tool']]);
    });

    it('preserves hiddenInto roll-ups for collapsed sub-issues inside an expanded unscheduled project', () => {
      const undatedProj = makeProject({
        id: 'proj-undated',
        name: 'Undated Project',
        startDate: null,
        targetDate: null,
        initiativeIds: ['init-root'],
      });
      const parent = makeTask({
        id: 'UND-1',
        uuid: 'u-und-1',
        title: 'Parent Issue',
        totalChildren: 1,
        projectId: 'proj-undated',
      });
      const child = makeTask({
        id: 'UND-2',
        uuid: 'u-und-2',
        title: 'Child Issue',
        parentId: 'UND-1',
        projectId: 'proj-undated',
      });
      const projectsWithUndated = new Map(projectsById);
      projectsWithUndated.set(undatedProj.id, undatedProj);
      const tasksByProjectId = new Map([['proj-undated', makeLoaded([parent, child])]]);

      const res = buildWorkspaceTreeRows({
        activeScope: { kind: 'initiative', id: 'init-root' },
        initiativesById,
        projectsById: projectsWithUndated,
        tasksByProjectId,
        expandedRowKeys: new Set(['proj:proj-undated']),
        customOrder: [],
        filters: defaultFilters,
      });

      expect(res.unscheduledRows.map((r) => r.rowKey)).toContain('proj:proj-undated');
      expect(res.rows.map((r) => r.id)).toContain('UND-1');
      expect(res.rows.map((r) => r.id)).not.toContain('UND-2');
      expect(res.hiddenInto.get('UND-2')).toBe('proj:proj-undated/UND-1');
    });

    it('emits undated issues of loaded projects into unscheduledRows in initiative scope (deduplicated)', () => {
      const sched = makeTask({ id: 'OPS-1', uuid: 'u-ops-1', title: 'Scheduled', projectId: 'proj-ops' });
      const unsched = makeTask({
        id: 'OPS-2',
        uuid: 'u-ops-2',
        title: 'Undated Task',
        due: '',
        startDate: null,
        projectId: 'proj-ops',
      });
      const tasksByProjectId = new Map([['proj-ops', makeLoaded([sched], [unsched])]]);

      const res = buildWorkspaceTreeRows({
        activeScope: { kind: 'initiative', id: 'init-root' },
        initiativesById,
        projectsById,
        tasksByProjectId,
        expandedRowKeys: new Set(['init:init-ops', 'init:init-ops/proj:proj-ops']),
        customOrder: [],
        filters: defaultFilters,
      });

      expect(res.unscheduledRows.map((r) => r.id)).toContain('OPS-2');
      expect(res.unscheduledRows.filter((r) => r.uuid === 'u-ops-2')).toHaveLength(1);
    });

    it('sets isAutoExpanded under active filters for scheduled matches only, keeping collapsed/unloaded and unscheduled-only rows unlocked', () => {
      const parentIssue = makeTask({
        id: 'OPS-10',
        uuid: 'u-ops-10',
        title: 'Valve assembly',
        totalChildren: 1,
        projectId: 'proj-ops',
      });
      const subIssue = makeTask({
        id: 'OPS-11',
        uuid: 'u-ops-11',
        title: 'Valve seal test',
        parentId: 'OPS-10',
        projectId: 'proj-ops',
      });
      const unschedMatch = makeTask({
        id: 'CORE-99',
        uuid: 'u-core-99',
        title: 'Valve spare parts',
        due: '',
        startDate: null,
        projectId: 'proj-shared',
      });

      const initUnschedOnly = makeInit({
        id: 'init-unsched-only',
        slugId: 'I-55',
        name: 'Unscheduled Match Container',
        startDate: '2026-04-01',
        targetDate: '2026-08-01',
        parentInitiativeId: 'init-root',
      });
      const projUnschedOnly = makeProject({
        id: 'proj-unsched-only',
        name: 'Spares Project',
        startDate: null,
        targetDate: null,
        initiativeIds: ['init-unsched-only'],
      });
      const initSchedProjUnschedIssue = makeInit({
        id: 'init-sched-proj-unsched-issue',
        slugId: 'I-56',
        name: 'Parent With Dated Proj',
        startDate: '2026-04-01',
        targetDate: '2026-08-01',
        parentInitiativeId: 'init-root',
      });
      const projDatedUnschedIssue = makeProject({
        id: 'proj-dated-unsched-issue',
        name: 'Dated Project Unscheduled Hit',
        startDate: '2026-04-01',
        targetDate: '2026-08-01',
        initiativeIds: ['init-sched-proj-unsched-issue'],
      });
      const unschedMatchDatedProj = makeTask({
        id: 'DATED-U1',
        uuid: 'u-dated-u1',
        title: 'Valve gasket',
        due: '',
        startDate: null,
        projectId: 'proj-dated-unsched-issue',
      });

      const extInits = new Map(initiativesById);
      extInits.set(initUnschedOnly.id, initUnschedOnly);
      extInits.set(initSchedProjUnschedIssue.id, initSchedProjUnschedIssue);
      const extProjs = new Map(projectsById);
      extProjs.set(projUnschedOnly.id, projUnschedOnly);
      extProjs.set(projDatedUnschedIssue.id, projDatedUnschedIssue);

      const tasksByProjectId = new Map([
        ['proj-ops', makeLoaded([parentIssue, subIssue])],
        ['proj-unsched-only', makeLoaded([], [unschedMatch])],
        ['proj-dated-unsched-issue', makeLoaded([], [unschedMatchDatedProj])],
        // proj-shared intentionally unloaded
      ]);

      const projUnloadedMatch = makeProject({
        id: 'proj-unloaded-valve',
        name: 'Valve Unloaded',
        startDate: '2026-04-01',
        targetDate: '2026-08-01',
        initiativeIds: ['init-root'],
      });
      extProjs.set(projUnloadedMatch.id, projUnloadedMatch);

      const unexpandedRes = buildWorkspaceTreeRows({
        activeScope: { kind: 'initiative', id: 'init-root' },
        initiativesById: extInits,
        projectsById: extProjs,
        tasksByProjectId,
        expandedRowKeys: new Set(),
        customOrder: [],
        filters: { ...defaultFilters, search: 'valve' },
      });

      const byKey = new Map(unexpandedRes.rows.map((r) => [r.rowKey, r]));

      // Scheduled descendant match auto-expands init-ops, proj-ops, and parent issue OPS-10
      expect(byKey.get('init:init-ops')?.isExpanded).toBe(true);
      expect(byKey.get('init:init-ops')?.isAutoExpanded).toBe(true);
      expect(byKey.get('init:init-ops/proj:proj-ops')?.isExpanded).toBe(true);
      expect(byKey.get('init:init-ops/proj:proj-ops')?.isAutoExpanded).toBe(true);
      expect(byKey.get('init:init-ops/proj:proj-ops/OPS-10')?.isExpanded).toBe(true);
      expect(byKey.get('init:init-ops/proj:proj-ops/OPS-10')?.isAutoExpanded).toBe(true);
      expect(byKey.get('init:init-ops/proj:proj-ops/OPS-11')?.isAutoExpanded).toBe(false);

      // Collapsed/unloaded matching project stays collapsed and unlocked
      expect(byKey.get('proj:proj-unloaded-valve')?.isExpanded).toBe(false);
      expect(byKey.get('proj:proj-unloaded-valve')?.isAutoExpanded).toBe(false);

      // Scheduled project matching ONLY via an unscheduled issue stays collapsed and unlocked
      expect(byKey.get('init:init-sched-proj-unsched-issue/proj:proj-dated-unsched-issue')?.isExpanded).toBe(false);
      expect(byKey.get('init:init-sched-proj-unsched-issue/proj:proj-dated-unsched-issue')?.isAutoExpanded).toBe(false);
      expect(unexpandedRes.unscheduledRows.map((r) => r.id)).toContain('DATED-U1');

      // Unexpanded initiative matching ONLY via an unscheduled project/issue stays collapsed and unlocked,
      // yet still surfaces the matched unscheduled issue in unscheduledRows!
      expect(byKey.get('init:init-unsched-only')?.isExpanded).toBe(false);
      expect(byKey.get('init:init-unsched-only')?.isAutoExpanded).toBe(false);
      expect(unexpandedRes.unscheduledRows.map((r) => r.id)).toContain('CORE-99');

      // When user explicitly expands the unscheduled-only initiative & project (and dated-proj), all stay open and unlocked
      const userExpandedRes = buildWorkspaceTreeRows({
        activeScope: { kind: 'initiative', id: 'init-root' },
        initiativesById: extInits,
        projectsById: extProjs,
        tasksByProjectId,
        expandedRowKeys: new Set([
          'init:init-unsched-only',
          'init:init-unsched-only/proj:proj-unsched-only',
          'init:init-sched-proj-unsched-issue/proj:proj-dated-unsched-issue',
        ]),
        customOrder: [],
        filters: { ...defaultFilters, search: 'valve' },
      });
      const userByKey = new Map(userExpandedRes.rows.map((r) => [r.rowKey, r]));
      expect(userByKey.get('init:init-unsched-only')?.isExpanded).toBe(true);
      expect(userByKey.get('init:init-unsched-only')?.isAutoExpanded).toBe(false);
      expect(userByKey.get('init:init-sched-proj-unsched-issue/proj:proj-dated-unsched-issue')?.isExpanded).toBe(true);
      expect(userByKey.get('init:init-sched-proj-unsched-issue/proj:proj-dated-unsched-issue')?.isAutoExpanded).toBe(
        false,
      );
      expect(userExpandedRes.unscheduledRows.map((r) => r.id)).toContain('CORE-99');

      // Single-project scope also marks parent issue isAutoExpanded when filtering
      const singleProjRes = buildWorkspaceTreeRows({
        activeScope: { kind: 'project', id: 'proj-ops' },
        initiativesById: extInits,
        projectsById: extProjs,
        tasksByProjectId,
        expandedRowKeys: new Set(),
        customOrder: [],
        filters: { ...defaultFilters, search: 'valve' },
      });
      expect(singleProjRes.rows.find((r) => r.id === 'OPS-10')?.isAutoExpanded).toBe(true);
      expect(singleProjRes.rows.find((r) => r.id === 'OPS-11')?.isAutoExpanded).toBe(false);

      // Collapsed scheduled initiative matching only via an unscheduled child project maps loaded sibling tasks in hiddenInto
      const mixedInit = makeInit({ id: 'init-mixed', name: 'Mixed', targetDate: '2027-06-01' });
      const mixedInits = new Map(extInits);
      mixedInits.set('init-mixed', mixedInit);
      const mixedSchedProj = makeProject({
        id: 'proj-mixed-sched',
        name: 'Mixed Scheduled',
        startDate: '2026-03-01',
        targetDate: '2026-05-01',
        initiativeIds: ['init-mixed'],
      });
      const mixedUnschedProj = makeProject({
        id: 'proj-mixed-unsched',
        name: 'Mixed Unscheduled',
        initiativeIds: ['init-mixed'],
      });
      const mixedProjs = new Map(extProjs);
      mixedProjs.set('proj-mixed-sched', mixedSchedProj);
      mixedProjs.set('proj-mixed-unsched', mixedUnschedProj);
      const mixedTasks = new Map(tasksByProjectId);
      mixedTasks.set('proj-mixed-sched', {
        tasks: [makeTask({ id: 'MIX-1', uuid: 'u-mix-1', title: 'Hidden sibling', projectId: 'proj-mixed-sched' })],
        unscheduledTasks: [],
        externalTasks: [],
        externalUnscheduledTasks: [],
        externalProjects: [],
        fetchedAt: 1,
      });
      mixedTasks.set('proj-mixed-unsched', {
        tasks: [],
        unscheduledTasks: [
          makeTask({
            id: 'MIX-U1',
            uuid: 'u-mix-u1',
            title: 'Valve unscheduled',
            due: '',
            startDate: null,
            projectId: 'proj-mixed-unsched',
          }),
        ],
        externalTasks: [],
        externalUnscheduledTasks: [],
        externalProjects: [],
        fetchedAt: 1,
      });
      const mixedRes = buildWorkspaceTreeRows({
        activeScope: { kind: 'workspace', id: '' },
        initiativesById: mixedInits,
        projectsById: mixedProjs,
        tasksByProjectId: mixedTasks,
        expandedRowKeys: new Set(),
        customOrder: [],
        filters: { ...defaultFilters, search: 'valve' },
      });
      expect(mixedRes.rows.find((r) => r.rowKey === 'init:init-mixed')?.isExpanded).toBe(false);
      expect(mixedRes.hiddenInto.get('MIX-1')).toBe('init:init-mixed');
    });

    it('clears hiddenInto for visible issues in multi-parent hierarchies and keeps collapsed parent issue stand-in using rowKey/pId', () => {
      const parentIssue = makeTask({
        id: 'CORE-1',
        uuid: 'u-core-1',
        title: 'Shared Parent',
        totalChildren: 1,
        projectId: 'proj-shared',
      });
      const childIssue = makeTask({
        id: 'CORE-2',
        uuid: 'u-core-2',
        title: 'Shared Child',
        parentId: 'CORE-1',
        projectId: 'proj-shared',
      });
      const tasksByProjectId = new Map([['proj-shared', makeLoaded([parentIssue, childIssue])]]);

      // proj-shared belongs to both init-ops (collapsed) and init-root (direct child).
      // When direct proj:proj-shared is expanded (CORE-1 visible, CORE-2 collapsed under CORE-1):
      const res = buildWorkspaceTreeRows({
        activeScope: { kind: 'initiative', id: 'init-root' },
        initiativesById,
        projectsById,
        tasksByProjectId,
        expandedRowKeys: new Set(['proj:proj-shared']),
        customOrder: [],
        filters: defaultFilters,
      });

      // CORE-1 is visible in rows, so hiddenInto must NOT reroute it to collapsed init:init-ops
      expect(res.rows.map((r) => r.rowKey)).toContain('proj:proj-shared/CORE-1');
      expect(res.hiddenInto.has('CORE-1')).toBe(false);
      // When direct proj:proj-shared/CORE-1 is also expanded, CORE-2 is visible too and cleared from hiddenInto
      const expandedChild = buildWorkspaceTreeRows({
        activeScope: { kind: 'initiative', id: 'init-root' },
        initiativesById,
        projectsById,
        tasksByProjectId,
        expandedRowKeys: new Set(['proj:proj-shared', 'proj:proj-shared/CORE-1']),
        customOrder: [],
        filters: defaultFilters,
      });
      expect(expandedChild.rows.map((r) => r.rowKey)).toContain('proj:proj-shared/CORE-2');
      expect(expandedChild.hiddenInto.has('CORE-1')).toBe(false);
      expect(expandedChild.hiddenInto.has('CORE-2')).toBe(false);

      // When init-ops IS expanded and init:init-ops/proj:proj-shared is expanded with CORE-1 collapsed,
      // and direct proj:proj-shared is collapsed, CORE-2 rolls up to ${rowKey}/${pId} if not already mapped
      const expandedInSubInit = buildWorkspaceTreeRows({
        activeScope: { kind: 'initiative', id: 'init-root' },
        initiativesById,
        projectsById,
        tasksByProjectId,
        expandedRowKeys: new Set(['init:init-ops', 'init:init-ops/proj:proj-shared']),
        customOrder: [],
        filters: defaultFilters,
      });
      expect(expandedInSubInit.rows.map((r) => r.rowKey)).toContain('init:init-ops/proj:proj-shared/CORE-1');
      expect(expandedInSubInit.hiddenInto.has('CORE-1')).toBe(false);
      expect(expandedInSubInit.hiddenInto.get('CORE-2')).toBe('init:init-ops/proj:proj-shared/CORE-1');
    });

    it('marks ongoing projects and initiatives with past startDate and targetDate === null as isDuePlaceholder', () => {
      const ongoingProj = makeProject({
        id: 'proj-ongoing',
        name: 'Ongoing Project',
        startDate: '2025-01-01',
        targetDate: null,
        statusType: 'started',
        initiativeIds: [],
      });
      const ongoingInit = makeInit({
        id: 'init-ongoing',
        name: 'Ongoing Initiative',
        startDate: '2025-01-01',
        targetDate: null,
        statusType: 'started',
      });
      const initWithChildTarget = makeInit({
        id: 'init-child-target',
        name: 'Initiative With Child Target',
        startDate: '2025-01-01',
        targetDate: null,
        statusType: 'started',
      });
      const childWithTarget = makeProject({
        id: 'proj-child-target',
        name: 'Child Target Project',
        startDate: '2025-02-01',
        targetDate: '2025-06-01',
        initiativeIds: ['init-child-target'],
      });

      const res = buildWorkspaceTreeRows({
        activeScope: { kind: 'workspace', id: '' },
        initiativesById: new Map([
          [ongoingInit.id, ongoingInit],
          [initWithChildTarget.id, initWithChildTarget],
        ]),
        projectsById: new Map([
          [ongoingProj.id, ongoingProj],
          [childWithTarget.id, childWithTarget],
        ]),
        tasksByProjectId: new Map(),
        expandedRowKeys: new Set(),
        customOrder: [],
        filters: defaultFilters,
      });

      const projRow = res.rows.find((r) => r.uuid === 'proj-ongoing');
      expect(projRow?.isDuePlaceholder).toBe(true);
      expect(projRow?.isDueImplicit).toBe(true);
      expect(projRow?.due).toBe('2025-01-01');

      const initRow = res.rows.find((r) => r.uuid === 'init-ongoing');
      expect(initRow?.isDuePlaceholder).toBe(true);
      expect(initRow?.isDueImplicit).toBe(true);
      expect(initRow?.due).toBe('2025-01-01');

      const childTargetInitRow = res.rows.find((r) => r.uuid === 'init-child-target');
      expect(childTargetInitRow?.isDuePlaceholder).toBeUndefined();
      expect(childTargetInitRow?.isDueImplicit).toBe(true);
      expect(childTargetInitRow?.due).toBe('2025-06-01');
    });
  });
});
