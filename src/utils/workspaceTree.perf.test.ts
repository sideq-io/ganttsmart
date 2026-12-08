import { describe, expect, it } from 'vitest';
import type { ActiveScope, Filters, InitiativeNode, ProjectNode, Task } from '@/types';
import { buildTimeCells } from '@/utils/date';
import { assignMilestoneLanes, classifyMilestones } from '@/utils/milestones';
import { computeDepViolations } from '@/utils/tasks';
import { buildWorkspaceTreeRows, type LoadedProjectTasks } from '@/utils/workspaceTree';

const EMPTY_FILTERS: Filters = {
  assignee: '',
  status: '',
  search: '',
  dateFrom: '',
  dateTo: '',
  showCompleted: true,
};

function buildWorkspaceFixture(projectCount: number, tasksPerProject: number) {
  const rootInitId = 'init-root';
  const initiativesById = new Map<string, InitiativeNode>([
    [
      rootInitId,
      {
        id: rootInitId,
        name: 'Root Program',
        slugId: 'ROOT',
        description: '',
        content: '',
        status: 'Active',
        statusType: 'started',
        health: null,
        priorityVal: 2,
        priority: 'High',
        startDate: '2026-04-01',
        targetDate: null,
        targetDateResolution: null,
        url: 'https://linear.app/test/initiative/ROOT',
        ownerId: 'u-1',
        ownerName: 'Alice',
        parentInitiativeId: null,
      },
    ],
  ]);

  const projectsById = new Map<string, ProjectNode>();
  const tasksByProjectId = new Map<string, LoadedProjectTasks>();
  const expandedRowKeys = new Set<string>([`init:${rootInitId}`]);
  const allTasks: Task[] = [];

  const subInitCount = Math.max(1, Math.floor(projectCount / 4));
  for (let s = 0; s < subInitCount; s++) {
    const subId = `sub-${String(s)}`;
    initiativesById.set(subId, {
      id: subId,
      name: `Sub-Initiative ${String(s)}`,
      slugId: `SUB-${String(s)}`,
      description: '',
      content: '',
      status: 'Active',
      statusType: 'started',
      health: null,
      priorityVal: 2,
      priority: 'High',
      startDate: '2026-04-01',
      targetDate: null,
      targetDateResolution: null,
      url: `https://linear.app/test/initiative/${subId}`,
      ownerId: 'u-1',
      ownerName: 'Alice',
      parentInitiativeId: rootInitId,
    });
    expandedRowKeys.add(`init:${subId}`);
  }

  for (let p = 0; p < projectCount; p++) {
    const pid = `proj-${String(p)}`;
    const parentSubId = `sub-${String(p % subInitCount)}`;
    projectsById.set(pid, {
      id: pid,
      name: `Project ${String(p)}`,
      slugId: `P-${String(p)}`,
      description: '',
      status: 'In Progress',
      statusType: 'started',
      statusId: 'ps-1',
      priorityVal: 2,
      priority: 'High',
      startDate: '2026-04-01',
      startDateResolution: null,
      targetDate: '2026-08-31',
      targetDateResolution: null,
      url: `https://linear.app/test/project/${pid}`,
      leadId: 'u-1',
      leadName: 'Alice',
      initiativeIds: [parentSubId],
      milestones: [
        {
          id: `ms-${String(p)}`,
          name: `Milestone ${String(p)}`,
          description: '',
          targetDate: '2026-06-15',
          sortOrder: p,
          createdAt: '2026-01-01T00:00:00Z',
          updatedAt: '2026-01-01T00:00:00Z',
        },
      ],
    });
    expandedRowKeys.add(`init:${parentSubId}/proj:${pid}`);

    const tasks: Task[] = [];
    for (let t = 0; t < tasksPerProject; t++) {
      const idx = p * tasksPerProject + t;
      const id = `ENG-${String(idx)}`;
      const nextId = t + 1 < tasksPerProject ? `ENG-${String(idx + 1)}` : null;
      const prevId = t > 0 ? `ENG-${String(idx - 1)}` : null;
      const task: Task = {
        id,
        uuid: `uuid-${String(idx)}`,
        title: `Task ${String(idx)}`,
        description: '',
        startDate: '2026-05-01',
        due: '2026-05-20',
        priorityVal: (idx % 4) + 1,
        priority: 'High',
        status: 'In Progress',
        statusType: 'started',
        assignee: idx % 2 === 0 ? 'Alice' : 'Bob',
        url: `https://linear.app/test/issue/${id}`,
        teamId: 'team-1',
        projectId: pid,
        projectName: `Project ${String(p)}`,
        milestoneId: `ms-${String(p)}`,
        blocks: nextId ? [nextId] : [],
        blockedBy: prevId ? [prevId] : [],
        progress: 0,
        totalChildren: 0,
        completedChildren: 0,
      };
      tasks.push(task);
      allTasks.push(task);
    }

    tasksByProjectId.set(pid, {
      tasks,
      unscheduledTasks: [],
      externalTasks: [],
      externalUnscheduledTasks: [],
      externalProjects: [],
      fetchedAt: 1,
    });
  }

  const activeScope: ActiveScope = { kind: 'initiative', id: rootInitId };
  return { activeScope, initiativesById, projectsById, tasksByProjectId, expandedRowKeys, allTasks };
}

describe('workspaceTree and chart-body complexity ratchets', () => {
  it('buildWorkspaceTreeRows scales sub-quadratically from 10x20 (200 tasks) to 100x20 (2,000 tasks)', () => {
    const small = buildWorkspaceFixture(10, 20);
    const large = buildWorkspaceFixture(100, 20);

    // Warm up JIT
    buildWorkspaceTreeRows({
      activeScope: small.activeScope,
      initiativesById: small.initiativesById,
      projectsById: small.projectsById,
      tasksByProjectId: small.tasksByProjectId,
      expandedRowKeys: small.expandedRowKeys,
      customOrder: [],
      filters: EMPTY_FILTERS,
    });

    const t0 = performance.now();
    const resSmall = buildWorkspaceTreeRows({
      activeScope: small.activeScope,
      initiativesById: small.initiativesById,
      projectsById: small.projectsById,
      tasksByProjectId: small.tasksByProjectId,
      expandedRowKeys: small.expandedRowKeys,
      customOrder: [],
      filters: EMPTY_FILTERS,
    });
    const elapsedSmall = performance.now() - t0;

    const t1 = performance.now();
    const resLarge = buildWorkspaceTreeRows({
      activeScope: large.activeScope,
      initiativesById: large.initiativesById,
      projectsById: large.projectsById,
      tasksByProjectId: large.tasksByProjectId,
      expandedRowKeys: large.expandedRowKeys,
      customOrder: [],
      filters: EMPTY_FILTERS,
    });
    const elapsedLarge = performance.now() - t1;

    expect(resSmall.rows.length).toBeGreaterThan(200);
    expect(resLarge.rows.length).toBeGreaterThan(2000);
    // 10x input: O(n^2) would approach ~100x slower; linearithmic stays well under 30x
    const ratio = elapsedLarge / Math.max(elapsedSmall, 2);
    expect(ratio).toBeLessThan(30);
    expect(elapsedLarge).toBeLessThan(1500);
  });

  it('non-memoized GanttChart body helpers (violations, milestones, time cells) scale sub-quadratically 10x', () => {
    const small = buildWorkspaceFixture(10, 20);
    const large = buildWorkspaceFixture(100, 20);
    const today = new Date(2026, 4, 10);
    const chartStart = new Date(2026, 3, 1);

    const runChartBody = (tasks: Task[], projectsById: ReadonlyMap<string, ProjectNode>, totalDays: number) => {
      const violations = computeDepViolations(tasks, today);
      const milestones = Array.from(projectsById.values()).flatMap((p) => p.milestones);
      const classified = classifyMilestones({ milestones, tasks, projectTargetDate: '2026-08-31', today });
      const lanes = assignMilestoneLanes(
        classified.scheduled.map((m, idx) => ({ id: m.id, name: m.name, dayOffset: idx % 90 })),
        28,
        totalDays * 28,
      );
      const cells = buildTimeCells(chartStart, totalDays, 'day');
      return { violations, lanes, cells };
    };

    // Warm up JIT
    runChartBody(small.allTasks, small.projectsById, 120);

    const t0 = performance.now();
    runChartBody(small.allTasks, small.projectsById, 120);
    const elapsedSmall = performance.now() - t0;

    const t1 = performance.now();
    const resLarge = runChartBody(large.allTasks, large.projectsById, 1200);
    const elapsedLarge = performance.now() - t1;

    expect(resLarge.cells).toHaveLength(1200);
    expect(resLarge.lanes.size).toBe(100);
    const ratio = elapsedLarge / Math.max(elapsedSmall, 2);
    expect(ratio).toBeLessThan(30);
    expect(elapsedLarge).toBeLessThan(1000);
  });
});
