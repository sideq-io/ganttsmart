import type { Milestone, ProjectSummary, Task } from '@/types';
import { classifyMilestones, type ClassifiedMilestone } from './milestones';

export interface ProjectGroup {
  id: string;
  name: string;
  isPrimary: boolean;
  startDate: string | null;
  targetDate: string | null;
  summaryStart: string | null;
  summaryEnd: string | null;
  tasks: Task[];
  unscheduledTasks: Task[];
  scheduledMilestones: ClassifiedMilestone[];
  unscheduledMilestones: Milestone[];
}

export interface PrimaryProjectInput {
  id: string;
  name: string;
  startDate?: string | null;
  targetDate?: string | null;
}

export interface BuildProjectGroupsOptions {
  primaryProject: PrimaryProjectInput;
  tasks: Task[];
  unscheduledTasks: Task[];
  scheduledMilestones: ClassifiedMilestone[];
  unscheduledMilestones: Milestone[];
  externalProjects?: ProjectSummary[];
  today?: Date;
}

export interface BuildUnscheduledProjectGroupsOptions {
  primaryProject: PrimaryProjectInput;
  unscheduledTasks: Task[];
  unscheduledMilestones: Milestone[];
  externalProjects?: ProjectSummary[];
  tasks?: Task[];
  today?: Date;
}

export function projectBarId(projectId: string): string {
  return `project-group:${projectId}`;
}

function projectKeyForTask(task: Task, primaryProjectId: string): string {
  if (!task.isExternal) return primaryProjectId;
  return task.projectId || task.projectName || '__external__';
}

function groupTasksByProject(tasks: Task[], primaryProjectId: string): Map<string, Task[]> {
  const map = new Map<string, Task[]>();
  for (const task of tasks) {
    const key = projectKeyForTask(task, primaryProjectId);
    let list = map.get(key);
    if (!list) {
      list = [];
      map.set(key, list);
    }
    list.push(task);
  }
  return map;
}

function computeSummarySpan(
  startDate: string | null,
  targetDate: string | null,
  groupTasks: Task[],
  scheduledMilestones: ClassifiedMilestone[],
): { summaryStart: string | null; summaryEnd: string | null } {
  let minStart: string | null = null;
  let maxDue: string | null = null;

  for (const task of groupTasks) {
    const start = task.startDate || task.due;
    if (start && (minStart === null || start < minStart)) minStart = start;
    if (task.due && (maxDue === null || task.due > maxDue)) maxDue = task.due;
  }

  if (minStart === null || maxDue === null) {
    for (const milestone of scheduledMilestones) {
      const target = milestone.effectiveTargetDate;
      if (!target) continue;
      if (minStart === null || target < minStart) minStart = target;
      if (maxDue === null || target > maxDue) maxDue = target;
    }
  }

  let summaryStart = startDate ?? minStart;
  const summaryEnd = targetDate ?? maxDue;

  if (summaryStart !== null && summaryEnd !== null && summaryStart > summaryEnd) {
    summaryStart = minStart !== null && minStart <= summaryEnd ? minStart : summaryEnd;
  }

  return { summaryStart, summaryEnd };
}

function resolveExternalName(
  extMeta: ProjectSummary | undefined,
  groupTasks: Task[],
  groupUnscheduledTasks: Task[],
): string {
  return (
    extMeta?.name ||
    groupTasks.find((t) => t.projectName)?.projectName ||
    groupUnscheduledTasks.find((t) => t.projectName)?.projectName ||
    'External'
  );
}

export function buildProjectGroups({
  primaryProject,
  tasks,
  unscheduledTasks,
  scheduledMilestones,
  unscheduledMilestones,
  externalProjects = [],
  today,
}: BuildProjectGroupsOptions): ProjectGroup[] {
  if (tasks.length === 0) return [];

  const tasksByProject = groupTasksByProject(tasks, primaryProject.id);
  const unscheduledByProject = groupTasksByProject(unscheduledTasks, primaryProject.id);
  const externalProjectsById = new Map(externalProjects.map((p) => [p.id, p]));

  const primaryGroupTasks = tasksByProject.get(primaryProject.id);
  const groups: ProjectGroup[] = [];

  if (primaryGroupTasks && primaryGroupTasks.length > 0) {
    const startDate = primaryProject.startDate ?? null;
    const targetDate = primaryProject.targetDate ?? null;
    const { summaryStart, summaryEnd } = computeSummarySpan(
      startDate,
      targetDate,
      primaryGroupTasks,
      scheduledMilestones,
    );
    groups.push({
      id: primaryProject.id,
      name: primaryProject.name,
      isPrimary: true,
      startDate,
      targetDate,
      summaryStart,
      summaryEnd,
      tasks: primaryGroupTasks,
      unscheduledTasks: unscheduledByProject.get(primaryProject.id) ?? [],
      scheduledMilestones,
      unscheduledMilestones,
    });
  }

  const externalGroups: ProjectGroup[] = [];
  for (const [id, groupTasks] of tasksByProject) {
    if (id === primaryProject.id) continue;
    const extMeta = externalProjectsById.get(id);
    const groupUnscheduledTasks = unscheduledByProject.get(id) ?? [];
    const startDate = extMeta?.startDate ?? null;
    const targetDate = extMeta?.targetDate ?? null;
    const classified = classifyMilestones({
      milestones: extMeta?.milestones ?? [],
      tasks: groupTasks,
      unscheduledTasks: groupUnscheduledTasks,
      projectTargetDate: targetDate,
      ...(today !== undefined ? { today } : {}),
    });
    const { summaryStart, summaryEnd } = computeSummarySpan(startDate, targetDate, groupTasks, classified.scheduled);
    externalGroups.push({
      id,
      name: resolveExternalName(extMeta, groupTasks, groupUnscheduledTasks),
      isPrimary: false,
      startDate,
      targetDate,
      summaryStart,
      summaryEnd,
      tasks: groupTasks,
      unscheduledTasks: groupUnscheduledTasks,
      scheduledMilestones: classified.scheduled,
      unscheduledMilestones: classified.unscheduled,
    });
  }

  externalGroups.sort((a, b) => a.name.localeCompare(b.name) || a.id.localeCompare(b.id));

  return [...groups, ...externalGroups];
}

export function buildUnscheduledProjectGroups({
  primaryProject,
  unscheduledTasks,
  unscheduledMilestones,
  externalProjects = [],
  tasks = [],
  today,
}: BuildUnscheduledProjectGroupsOptions): ProjectGroup[] {
  const tasksByProject = groupTasksByProject(tasks, primaryProject.id);
  const unscheduledByProject = groupTasksByProject(unscheduledTasks, primaryProject.id);
  const externalProjectsById = new Map(externalProjects.map((p) => [p.id, p]));

  const groups: ProjectGroup[] = [];
  const primaryUnscheduled = unscheduledByProject.get(primaryProject.id) ?? [];
  if (primaryUnscheduled.length > 0 || unscheduledMilestones.length > 0) {
    const startDate = primaryProject.startDate ?? null;
    const targetDate = primaryProject.targetDate ?? null;
    const primaryTasks = tasksByProject.get(primaryProject.id) ?? [];
    const { summaryStart, summaryEnd } = computeSummarySpan(startDate, targetDate, primaryTasks, []);
    groups.push({
      id: primaryProject.id,
      name: primaryProject.name,
      isPrimary: true,
      startDate,
      targetDate,
      summaryStart,
      summaryEnd,
      tasks: primaryTasks,
      unscheduledTasks: primaryUnscheduled,
      scheduledMilestones: [],
      unscheduledMilestones,
    });
  }

  const candidateExternalIds = new Set<string>();
  for (const id of unscheduledByProject.keys()) {
    if (id !== primaryProject.id) candidateExternalIds.add(id);
  }
  for (const ext of externalProjects) {
    if (ext.id !== primaryProject.id) candidateExternalIds.add(ext.id);
  }

  const externalGroups: ProjectGroup[] = [];
  for (const id of candidateExternalIds) {
    const extMeta = externalProjectsById.get(id);
    const groupTasks = tasksByProject.get(id) ?? [];
    const groupUnscheduledTasks = unscheduledByProject.get(id) ?? [];
    const startDate = extMeta?.startDate ?? null;
    const targetDate = extMeta?.targetDate ?? null;
    const classified = classifyMilestones({
      milestones: extMeta?.milestones ?? [],
      tasks: groupTasks,
      unscheduledTasks: groupUnscheduledTasks,
      projectTargetDate: targetDate,
      ...(today !== undefined ? { today } : {}),
    });
    if (groupUnscheduledTasks.length === 0 && classified.unscheduled.length === 0) continue;

    const { summaryStart, summaryEnd } = computeSummarySpan(startDate, targetDate, groupTasks, classified.scheduled);
    externalGroups.push({
      id,
      name: resolveExternalName(extMeta, groupTasks, groupUnscheduledTasks),
      isPrimary: false,
      startDate,
      targetDate,
      summaryStart,
      summaryEnd,
      tasks: groupTasks,
      unscheduledTasks: groupUnscheduledTasks,
      scheduledMilestones: classified.scheduled,
      unscheduledMilestones: classified.unscheduled,
    });
  }

  externalGroups.sort((a, b) => a.name.localeCompare(b.name) || a.id.localeCompare(b.id));

  return [...groups, ...externalGroups];
}

export function buildCollapsedProjectHiddenInto(
  groups: ProjectGroup[],
  collapsedProjects: ReadonlySet<string>,
): Map<string, string> {
  const hiddenInto = new Map<string, string>();
  for (const group of groups) {
    if (!collapsedProjects.has(group.id)) continue;
    const barId = projectBarId(group.id);
    for (const task of group.tasks) {
      hiddenInto.set(task.id, barId);
    }
  }
  return hiddenInto;
}
