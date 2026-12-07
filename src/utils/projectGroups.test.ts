import { describe, expect, it } from 'vitest';
import type { Milestone, ProjectSummary, Task } from '@/types';
import type { ClassifiedMilestone } from './milestones';
import {
  buildCollapsedProjectHiddenInto,
  buildProjectGroups,
  buildUnscheduledProjectGroups,
  projectBarId,
} from './projectGroups';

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

function makeMilestone(overrides: Partial<Milestone> = {}): Milestone {
  return {
    id: 'ms-1',
    name: 'Beta Cut',
    targetDate: '2026-05-20',
    ...overrides,
  };
}

function makeClassifiedMilestone(overrides: Partial<ClassifiedMilestone> = {}): ClassifiedMilestone {
  return {
    id: 'ms-primary',
    name: 'Launch',
    targetDate: '2026-05-25',
    effectiveTargetDate: '2026-05-25',
    isTargetImplicit: false,
    derivedIssueCount: 1,
    ...overrides,
  };
}

const primaryProject = {
  id: 'proj-primary',
  name: 'Core Platform',
  startDate: null as string | null,
  targetDate: null as string | null,
};

describe('projectGroups', () => {
  describe('projectBarId', () => {
    it('prefixes project id with project-group:', () => {
      expect(projectBarId('proj-1')).toBe('project-group:proj-1');
    });
  });

  describe('buildProjectGroups', () => {
    it('returns empty array when no scheduled tasks exist', () => {
      const groups = buildProjectGroups({
        primaryProject,
        tasks: [],
        unscheduledTasks: [makeTask({ id: 'ENG-U1', uuid: 'u-1', due: '' })],
        scheduledMilestones: [makeClassifiedMilestone()],
        unscheduledMilestones: [],
      });
      expect(groups).toEqual([]);
    });

    it('returns a single group when only primary tasks are present', () => {
      const t1 = makeTask({ id: 'ENG-1', uuid: 'u1' });
      const t2 = makeTask({ id: 'ENG-2', uuid: 'u2' });
      const groups = buildProjectGroups({
        primaryProject,
        tasks: [t1, t2],
        unscheduledTasks: [],
        scheduledMilestones: [makeClassifiedMilestone()],
        unscheduledMilestones: [makeMilestone({ id: 'ms-u', targetDate: null })],
      });

      expect(groups).toHaveLength(1);
      expect(groups[0]?.id).toBe('proj-primary');
      expect(groups[0]?.name).toBe('Core Platform');
      expect(groups[0]?.isPrimary).toBe(true);
      expect(groups[0]?.tasks).toEqual([t1, t2]);
      expect(groups[0]?.scheduledMilestones).toHaveLength(1);
      expect(groups[0]?.unscheduledMilestones).toHaveLength(1);
    });

    it('returns a single group when only one external project has visible tasks', () => {
      const extTask = makeTask({
        id: 'EXT-1',
        uuid: 'u-ext-1',
        isExternal: true,
        projectId: 'proj-ext',
        projectName: 'Billing',
      });
      const groups = buildProjectGroups({
        primaryProject,
        tasks: [extTask],
        unscheduledTasks: [],
        scheduledMilestones: [],
        unscheduledMilestones: [],
      });

      expect(groups).toHaveLength(1);
      expect(groups[0]?.id).toBe('proj-ext');
      expect(groups[0]?.name).toBe('Billing');
      expect(groups[0]?.isPrimary).toBe(false);
    });

    it('groups multi-project tasks with primary first and external projects sorted alphabetically', () => {
      const localTask = makeTask({ id: 'ENG-1', uuid: 'u1' });
      const zuluTask = makeTask({
        id: 'ZUL-1',
        uuid: 'u-z',
        isExternal: true,
        projectId: 'proj-z',
        projectName: 'Zulu Service',
      });
      const alphaTask = makeTask({
        id: 'ALP-1',
        uuid: 'u-a',
        isExternal: true,
        projectId: 'proj-a',
        projectName: 'Alpha API',
      });
      const fallbackExtTask = makeTask({
        id: 'EXT-9',
        uuid: 'u-f',
        isExternal: true,
        projectId: null,
        projectName: null,
      });

      const externalProjects: ProjectSummary[] = [
        { id: 'proj-a', name: 'Alpha API (Canonical)', startDate: null, targetDate: null, milestones: [] },
        { id: 'proj-z', name: 'Zulu Service', startDate: null, targetDate: null, milestones: [] },
      ];

      const groups = buildProjectGroups({
        primaryProject,
        tasks: [zuluTask, localTask, fallbackExtTask, alphaTask],
        unscheduledTasks: [],
        scheduledMilestones: [],
        unscheduledMilestones: [],
        externalProjects,
      });

      expect(groups.length).toBe(4);
      expect(groups.map((g) => [g.id, g.name, g.isPrimary])).toEqual([
        ['proj-primary', 'Core Platform', true],
        ['proj-a', 'Alpha API (Canonical)', false],
        ['__external__', 'External', false],
        ['proj-z', 'Zulu Service', false],
      ]);
    });

    it('computes summaryStart and summaryEnd from explicit project dates or task min/max fallback', () => {
      const t1 = makeTask({ id: 'ENG-1', uuid: 'u1', startDate: '2026-05-05', due: '2026-05-12' });
      const t2 = makeTask({ id: 'ENG-2', uuid: 'u2', startDate: null, due: '2026-05-20' });
      const t3 = makeTask({ id: 'ENG-3', uuid: 'u3', startDate: '2026-05-02', due: '2026-05-10' });

      // Fallback to task min/max when project dates are null
      const fallbackGroups = buildProjectGroups({
        primaryProject: { ...primaryProject, startDate: null, targetDate: null },
        tasks: [t1, t2, t3],
        unscheduledTasks: [],
        scheduledMilestones: [],
        unscheduledMilestones: [],
      });
      expect(fallbackGroups[0]?.summaryStart).toBe('2026-05-02');
      expect(fallbackGroups[0]?.summaryEnd).toBe('2026-05-20');

      // Uses explicit project dates when provided
      const explicitGroups = buildProjectGroups({
        primaryProject: { ...primaryProject, startDate: '2026-05-01', targetDate: '2026-06-01' },
        tasks: [t1, t2],
        unscheduledTasks: [],
        scheduledMilestones: [],
        unscheduledMilestones: [],
      });
      expect(explicitGroups[0]?.summaryStart).toBe('2026-05-01');
      expect(explicitGroups[0]?.summaryEnd).toBe('2026-06-01');
    });

    it('clamps summaryStart <= summaryEnd when explicit startDate exceeds summaryEnd', () => {
      const t1 = makeTask({ id: 'ENG-1', uuid: 'u1', startDate: '2026-05-05', due: '2026-05-15' });

      // startDate > maxDue, minStart <= summaryEnd -> clamp to minStart
      const clampedToMin = buildProjectGroups({
        primaryProject: { ...primaryProject, startDate: '2026-05-25', targetDate: null },
        tasks: [t1],
        unscheduledTasks: [],
        scheduledMilestones: [],
        unscheduledMilestones: [],
      });
      expect(clampedToMin[0]?.summaryStart).toBe('2026-05-05');
      expect(clampedToMin[0]?.summaryEnd).toBe('2026-05-15');

      // startDate > targetDate and minStart > targetDate -> clamp to summaryEnd
      const clampedToEnd = buildProjectGroups({
        primaryProject: { ...primaryProject, startDate: '2026-05-25', targetDate: '2026-05-03' },
        tasks: [t1],
        unscheduledTasks: [],
        scheduledMilestones: [],
        unscheduledMilestones: [],
      });
      expect(clampedToEnd[0]?.summaryStart).toBe('2026-05-03');
      expect(clampedToEnd[0]?.summaryEnd).toBe('2026-05-03');
    });

    it('classifies external project milestones using externalProjects metadata and tasks', () => {
      const localTask = makeTask({ id: 'ENG-1', uuid: 'u1' });
      const extTask = makeTask({
        id: 'EXT-1',
        uuid: 'u-ext-1',
        isExternal: true,
        projectId: 'proj-ext',
        projectName: 'Payments',
        milestoneId: 'ms-implicit',
        startDate: '2026-06-01',
        due: '2026-06-14',
      });
      const extUnscheduled = makeTask({
        id: 'EXT-2',
        uuid: 'u-ext-2',
        isExternal: true,
        projectId: 'proj-ext',
        projectName: 'Payments',
        due: '',
        startDate: null,
      });

      const externalProjects: ProjectSummary[] = [
        {
          id: 'proj-ext',
          name: 'Payments',
          startDate: '2026-06-01',
          targetDate: '2026-06-30',
          milestones: [
            makeMilestone({ id: 'ms-explicit', name: 'Explicit Cut', targetDate: '2026-06-20' }),
            makeMilestone({ id: 'ms-implicit', name: 'Implicit Cut', targetDate: null }),
            makeMilestone({ id: 'ms-empty', name: 'Unused Cut', targetDate: null }),
          ],
        },
      ];

      const groups = buildProjectGroups({
        primaryProject,
        tasks: [localTask, extTask],
        unscheduledTasks: [extUnscheduled],
        scheduledMilestones: [],
        unscheduledMilestones: [],
        externalProjects,
        today: new Date('2026-06-05T00:00:00'),
      });

      const extGroup = groups.find((g) => g.id === 'proj-ext');
      expect(extGroup).toBeDefined();
      expect(extGroup?.scheduledMilestones.map((m) => [m.id, m.effectiveTargetDate, m.isTargetImplicit])).toEqual([
        ['ms-implicit', '2026-06-14', true],
        ['ms-explicit', '2026-06-20', false],
      ]);
      expect(extGroup?.unscheduledMilestones.map((m) => m.id)).toEqual(['ms-empty']);
      expect(extGroup?.unscheduledTasks).toEqual([extUnscheduled]);
    });
  });

  describe('buildCollapsedProjectHiddenInto', () => {
    it('maps every task id in collapsed project groups to project-group:<id>', () => {
      const local1 = makeTask({ id: 'ENG-1', uuid: 'u1' });
      const local2 = makeTask({ id: 'ENG-2', uuid: 'u2' });
      const ext1 = makeTask({
        id: 'EXT-1',
        uuid: 'u-ext-1',
        isExternal: true,
        projectId: 'proj-ext',
        projectName: 'Billing',
      });

      const groups = buildProjectGroups({
        primaryProject,
        tasks: [local1, local2, ext1],
        unscheduledTasks: [],
        scheduledMilestones: [],
        unscheduledMilestones: [],
      });

      const hiddenInto = buildCollapsedProjectHiddenInto(groups, new Set(['proj-ext']));
      expect([...hiddenInto.entries()]).toEqual([['EXT-1', 'project-group:proj-ext']]);

      const bothCollapsed = buildCollapsedProjectHiddenInto(groups, new Set(['proj-primary', 'proj-ext']));
      expect(bothCollapsed.get('ENG-1')).toBe('project-group:proj-primary');
      expect(bothCollapsed.get('ENG-2')).toBe('project-group:proj-primary');
      expect(bothCollapsed.get('EXT-1')).toBe('project-group:proj-ext');
    });
  });

  describe('buildUnscheduledProjectGroups', () => {
    it('includes projects with unscheduled tasks or unscheduled milestones, primary first then external alphabetical', () => {
      const localUnscheduled = makeTask({ id: 'ENG-U1', uuid: 'uu1', due: '', startDate: null });
      const betaUnscheduled = makeTask({
        id: 'BET-U1',
        uuid: 'ub1',
        isExternal: true,
        projectId: 'proj-beta',
        projectName: 'Beta',
        due: '',
        startDate: null,
      });

      const externalProjects: ProjectSummary[] = [
        {
          id: 'proj-alpha',
          name: 'Alpha',
          startDate: null,
          targetDate: null,
          milestones: [makeMilestone({ id: 'ms-alpha-u', name: 'Undated', targetDate: null })],
        },
        {
          id: 'proj-gamma',
          name: 'Gamma',
          startDate: null,
          targetDate: null,
          milestones: [makeMilestone({ id: 'ms-gamma-s', name: 'Dated', targetDate: '2026-07-01' })],
        },
      ];

      const groups = buildUnscheduledProjectGroups({
        primaryProject,
        unscheduledTasks: [betaUnscheduled, localUnscheduled],
        unscheduledMilestones: [],
        externalProjects,
        tasks: [],
      });

      expect(groups.map((g) => [g.id, g.name, g.isPrimary])).toEqual([
        ['proj-primary', 'Core Platform', true],
        ['proj-alpha', 'Alpha', false],
        ['proj-beta', 'Beta', false],
      ]);
      expect(groups[0]?.unscheduledTasks).toEqual([localUnscheduled]);
      expect(groups[1]?.unscheduledMilestones.map((m) => m.id)).toEqual(['ms-alpha-u']);
      expect(groups[2]?.unscheduledTasks).toEqual([betaUnscheduled]);
    });

    it('includes primary when it only has unscheduled milestones', () => {
      const groups = buildUnscheduledProjectGroups({
        primaryProject,
        unscheduledTasks: [],
        unscheduledMilestones: [makeMilestone({ id: 'ms-p-u', targetDate: null })],
      });

      expect(groups).toHaveLength(1);
      expect(groups[0]?.id).toBe('proj-primary');
      expect(groups[0]?.unscheduledMilestones).toHaveLength(1);
    });
  });
});
