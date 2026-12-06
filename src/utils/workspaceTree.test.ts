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
    it('builds Workspace -> Initiative -> Sub-initiative -> Project segments', () => {
      const segs = buildBreadcrumbSegments({ kind: 'project', id: 'proj-ops' }, initiativesById, projectsById);
      expect(segs.map((s) => s.label)).toEqual(['Workspace', 'BC15 Gen 1', 'Operations Software', 'Ops MVP']);
      expect(segs[0].scope).toEqual({ kind: 'workspace', id: '' });
      expect(segs[1].scope).toEqual({ kind: 'initiative', id: 'init-root' });
    });

    it('uses preferredInitiativePath when a project belongs to multiple initiatives', () => {
      const segs = buildBreadcrumbSegments({ kind: 'project', id: 'proj-shared' }, initiativesById, projectsById, [
        'init-root',
        'init-ops',
      ]);
      expect(segs.map((s) => s.label)).toEqual(['Workspace', 'BC15 Gen 1', 'Operations Software', 'Shared Core']);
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

    it('collects descendant member projects for an initiative', () => {
      const ids = getMemberProjectIds({ kind: 'initiative', id: 'init-root' }, initiativesById, projectsById);
      expect([...ids].sort()).toEqual(['proj-ops', 'proj-shared']);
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
      expect(collapsed.rows[0].isExpandable).toBe(true);
      expect(collapsed.rows[0].isExpanded).toBe(false);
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

    it('renders top-level initiatives and standalone projects at Workspace root', () => {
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
  });
});
