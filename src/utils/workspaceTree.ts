import type { ActiveScope, Filters, GanttRowItem, InitiativeNode, ProjectNode, ProjectSummary, Task } from '@/types';
import { filterExternalTasks, mergeTasksWithExternalOrder } from './crossProject';
import { applyCustomOrder, buildTaskHierarchy, filterTasks, hasActiveRowFilters, isTaskDone } from './tasks';

export interface LoadedProjectTasks {
  tasks: Task[];
  unscheduledTasks: Task[];
  externalTasks: Task[];
  externalUnscheduledTasks: Task[];
  externalProjects?: ProjectSummary[];
  fetchedAt: number;
}

export interface BreadcrumbSegment {
  scope: ActiveScope;
  label: string;
  slugId?: string | null;
}

export interface DescendantDateSpan {
  minStart: string | null;
  maxEnd: string | null;
}

export interface WorkspaceTreeResult {
  rows: GanttRowItem[];
  unscheduledRows: GanttRowItem[];
  hiddenInto: Map<string, string>;
  memberProjectIds: Set<string>;
  unloadedProjectIds: string[];
  /** Loaded primary tasks within the active scope (for dependency resolution & stats) */
  loadedPrimaryTasks: Task[];
  /** Loaded external tasks whose dependencies point outside memberProjectIds */
  loadedExternalTasks: Task[];
  loadedExternalUnscheduledTasks: Task[];
}

export function initiativeBarId(rowKey: string): string {
  return rowKey;
}

export function projectRowBarId(rowKey: string): string {
  return rowKey;
}

/** Walk up `parentInitiativeId` to build an ordered ancestor chain `[root, ..., target]`. */
export function getInitiativeAncestorChain(
  initiativeId: string,
  initiativesById: ReadonlyMap<string, InitiativeNode>,
): InitiativeNode[] {
  const chain: InitiativeNode[] = [];
  const visited = new Set<string>();
  let currId: string | null = initiativeId;
  while (currId && !visited.has(currId)) {
    visited.add(currId);
    const node = initiativesById.get(currId);
    if (!node) break;
    chain.push(node);
    currId = node.parentInitiativeId;
  }
  return chain.reverse();
}

/** Build cascading breadcrumb segments starting at Initiative/None or the top-level Initiative. */
export function buildBreadcrumbSegments(
  activeScope: ActiveScope,
  initiativesById: ReadonlyMap<string, InitiativeNode>,
  projectsById: ReadonlyMap<string, ProjectNode>,
  preferredInitiativePath?: string[],
): BreadcrumbSegment[] {
  if (activeScope.kind === 'workspace') {
    return [{ scope: { kind: 'workspace', id: '' }, label: 'Initiative' }];
  }

  if (activeScope.kind === 'none') {
    return [{ scope: { kind: 'none', id: '' }, label: 'None' }];
  }

  if (activeScope.kind === 'initiative') {
    const chain = getInitiativeAncestorChain(activeScope.id, initiativesById);
    if (chain.length === 0) {
      return [{ scope: { kind: 'workspace', id: '' }, label: 'Initiative' }];
    }
    return chain.map((init) => ({
      scope: { kind: 'initiative', id: init.id },
      label: init.name,
      ...(init.slugId !== undefined ? { slugId: init.slugId } : {}),
    }));
  }

  const project = projectsById.get(activeScope.id);
  if (!project) return [{ scope: { kind: 'workspace', id: '' }, label: 'Initiative' }];

  let parentInitId: string | null = null;
  if (preferredInitiativePath && preferredInitiativePath.length > 0) {
    const lastId = preferredInitiativePath[preferredInitiativePath.length - 1];
    if (lastId && project.initiativeIds.includes(lastId) && initiativesById.has(lastId)) {
      parentInitId = lastId;
    }
  }
  if (!parentInitId) {
    parentInitId = project.initiativeIds.find((id) => initiativesById.has(id)) ?? null;
  }

  const segments: BreadcrumbSegment[] = [];
  if (parentInitId) {
    const chain = getInitiativeAncestorChain(parentInitId, initiativesById);
    for (const init of chain) {
      segments.push({
        scope: { kind: 'initiative', id: init.id },
        label: init.name,
        ...(init.slugId !== undefined ? { slugId: init.slugId } : {}),
      });
    }
  } else {
    segments.push({ scope: { kind: 'none', id: '' }, label: 'None' });
  }

  segments.push({
    scope: { kind: 'project', id: project.id },
    label: project.name,
  });

  return segments;
}

export function getInitiativeSearchSubtitle(
  initiativeId: string,
  initiativesById: ReadonlyMap<string, InitiativeNode>,
): string {
  const chain = getInitiativeAncestorChain(initiativeId, initiativesById);
  if (chain.length <= 1) return 'Workspace';
  return chain
    .slice(0, -1)
    .map((n) => n.name)
    .join(' / ');
}

export function getProjectSearchSubtitle(
  project: ProjectNode,
  initiativesById: ReadonlyMap<string, InitiativeNode>,
): string {
  const parentId = project.initiativeIds.find((id) => initiativesById.has(id));
  if (!parentId) return 'Workspace';
  return getInitiativeAncestorChain(parentId, initiativesById)
    .map((n) => n.name)
    .join(' / ');
}

/** Collect all descendant initiative IDs beneath `rootInitiativeId` (excluding `rootInitiativeId`). */
export function getDescendantInitiativeIds(
  rootInitiativeId: string,
  initiativesById: ReadonlyMap<string, InitiativeNode>,
): Set<string> {
  const childrenByParent = new Map<string, string[]>();
  for (const init of initiativesById.values()) {
    if (!init.parentInitiativeId) continue;
    let list = childrenByParent.get(init.parentInitiativeId);
    if (!list) {
      list = [];
      childrenByParent.set(init.parentInitiativeId, list);
    }
    list.push(init.id);
  }

  const result = new Set<string>();
  const stack = [...(childrenByParent.get(rootInitiativeId) ?? [])];
  while (stack.length > 0) {
    const id = stack.pop();
    if (!id || id === rootInitiativeId || result.has(id)) continue;
    result.add(id);
    for (const childId of childrenByParent.get(id) ?? []) {
      stack.push(childId);
    }
  }
  return result;
}

/** All Project UUIDs belonging to `activeScope` (direct or via descendant sub-initiatives). */
export function getMemberProjectIds(
  activeScope: ActiveScope,
  initiativesById: ReadonlyMap<string, InitiativeNode>,
  projectsById: ReadonlyMap<string, ProjectNode>,
): Set<string> {
  if (activeScope.kind === 'project') {
    return new Set(activeScope.id ? [activeScope.id] : []);
  }
  if (activeScope.kind === 'workspace') {
    return new Set(projectsById.keys());
  }
  if (activeScope.kind === 'none') {
    const standaloneIds = new Set<string>();
    for (const project of projectsById.values()) {
      if (!project.initiativeIds.some((id) => initiativesById.has(id))) {
        standaloneIds.add(project.id);
      }
    }
    return standaloneIds;
  }
  const initIds = getDescendantInitiativeIds(activeScope.id, initiativesById);
  initIds.add(activeScope.id);
  const memberIds = new Set<string>();
  for (const project of projectsById.values()) {
    if (project.initiativeIds.some((id) => initIds.has(id))) {
      memberIds.add(project.id);
    }
  }
  return memberIds;
}

/**
 * Compute `[minStart, maxEnd]` across all descendant Sub-initiatives and Projects of `initiativeId`.
 */
export function computeDescendantDateSpan(
  initiativeId: string,
  initiativesById: ReadonlyMap<string, InitiativeNode>,
  projectsById: ReadonlyMap<string, ProjectNode>,
  memo: Map<string, DescendantDateSpan> = new Map(),
  visiting: Set<string> = new Set(),
): DescendantDateSpan {
  const cached = memo.get(initiativeId);
  if (cached) return cached;
  if (visiting.has(initiativeId)) return { minStart: null, maxEnd: null };
  visiting.add(initiativeId);

  let minStart: string | null = null;
  let maxEnd: string | null = null;

  const absorb = (start: string | null | undefined, end: string | null | undefined) => {
    if (start && (minStart === null || start < minStart)) minStart = start;
    if (end && (maxEnd === null || end > maxEnd)) maxEnd = end;
  };

  for (const proj of projectsById.values()) {
    if (!proj.initiativeIds.includes(initiativeId)) continue;
    absorb(proj.startDate, proj.targetDate);
  }

  for (const child of initiativesById.values()) {
    if (child.parentInitiativeId !== initiativeId) continue;
    const childSpan = computeDescendantDateSpan(child.id, initiativesById, projectsById, memo, visiting);
    absorb(child.startDate ?? childSpan.minStart, child.targetDate ?? childSpan.maxEnd);
  }

  visiting.delete(initiativeId);
  const span = { minStart, maxEnd };
  memo.set(initiativeId, span);
  return span;
}

function applyUuidCustomOrder<T extends { uuid: string }>(items: T[], customOrder: string[]): T[] {
  if (customOrder.length === 0) return items;
  const pos = new Map(customOrder.map((uuid, i) => [uuid, i]));
  return [...items].sort((a, b) => {
    const ai = pos.get(a.uuid);
    const bi = pos.get(b.uuid);
    if (ai === undefined && bi === undefined) return 0;
    if (ai === undefined) return 1;
    if (bi === undefined) return -1;
    return ai - bi;
  });
}

function matchesRowFilters(
  row: Pick<GanttRowItem, 'id' | 'title' | 'assignee' | 'status' | 'statusType' | 'completedAt' | 'projectName'>,
  filters: Filters,
): boolean {
  if (!filters.showCompleted && isTaskDone(row)) return false;
  if (filters.assignee && row.assignee !== filters.assignee) return false;
  if (filters.status && row.status !== filters.status) return false;
  const searchLower = filters.search.trim().toLowerCase();
  if (searchLower) {
    const hay = `${row.id} ${row.title} ${row.assignee} ${row.status} ${row.projectName || ''}`.toLowerCase();
    if (!hay.includes(searchLower)) return false;
  }
  return true;
}

export function taskToRow(
  task: Task,
  rowKey: string,
  depth: number,
  childCount: number,
  isExpanded: boolean,
  isUnscheduled = false,
  isAutoExpanded = false,
): GanttRowItem {
  return {
    rowKey,
    kind: 'issue',
    id: task.id,
    uuid: task.uuid,
    title: task.title,
    description: task.description,
    startDate: task.startDate,
    due: isUnscheduled ? '' : task.due,
    ...(task.isDueImplicit !== undefined ? { isDueImplicit: task.isDueImplicit } : {}),
    ...(isUnscheduled ? { isUnscheduled: true } : {}),
    status: task.status,
    statusType: task.statusType,
    priorityVal: task.priorityVal,
    priority: task.priority,
    assignee: task.assignee,
    assigneeId: task.assigneeId ?? null,
    url: task.url,
    depth,
    childCount,
    isExpandable: childCount > 0,
    isExpanded,
    isAutoExpanded,
    teamId: task.teamId,
    projectId: task.projectId ?? null,
    projectName: task.projectName ?? null,
    blocks: task.blocks,
    blockedBy: task.blockedBy,
    progress: task.progress,
    totalChildren: task.totalChildren,
    completedChildren: task.completedChildren,
    ...(task.completedAt !== undefined ? { completedAt: task.completedAt } : {}),
    ...(task.isExternal !== undefined ? { isExternal: task.isExternal } : {}),
    ...(task.isUnscheduledExternal !== undefined ? { isUnscheduledExternal: task.isUnscheduledExternal } : {}),
  };
}

function projectToRow(
  project: ProjectNode,
  rowKey: string,
  depth: number,
  isExpanded: boolean,
  isLoadingChildren: boolean,
  loaded?: LoadedProjectTasks,
): GanttRowItem {
  const allIssues = loaded ? [...loaded.tasks, ...loaded.unscheduledTasks] : [];
  const totalChildren = allIssues.length;
  const completedChildren = allIssues.filter((t) => isTaskDone(t)).length;
  const progress = totalChildren > 0 ? Math.round((completedChildren / totalChildren) * 100) : 0;

  let startDate = project.startDate;
  let due = project.targetDate ?? '';
  let isDueImplicit = false;
  let isDuePlaceholder = false;
  if (!due && startDate) {
    due = startDate;
    isDueImplicit = true;
    isDuePlaceholder = true;
  }
  if (startDate && due && startDate > due) {
    startDate = due;
  }

  return {
    rowKey,
    kind: 'project',
    id: project.slugId ? project.slugId.toUpperCase() : 'PROJ',
    uuid: project.id,
    title: project.name,
    description: project.description,
    startDate,
    due,
    ...(isDueImplicit ? { isDueImplicit: true } : {}),
    ...(isDuePlaceholder ? { isDuePlaceholder: true } : {}),
    ...(!due ? { isUnscheduled: true } : {}),
    status: project.status,
    statusType: project.statusType,
    statusId: project.statusId,
    priorityVal: project.priorityVal,
    priority: project.priority,
    assignee: project.leadName,
    assigneeId: project.leadId,
    url: project.url,
    depth,
    childCount: totalChildren,
    isExpandable: true,
    isExpanded,
    isAutoExpanded: false,
    isLoadingChildren,
    teamId: '',
    projectId: project.id,
    projectName: project.name,
    milestones: project.milestones,
    blocks: [],
    blockedBy: [],
    progress,
    totalChildren,
    completedChildren,
    ...(project.completedAt !== undefined ? { completedAt: project.completedAt } : {}),
  };
}

function initiativeToRow(
  init: InitiativeNode,
  rowKey: string,
  depth: number,
  directChildCount: number,
  completedChildren: number,
  isExpanded: boolean,
  span: DescendantDateSpan,
): GanttRowItem {
  let startDate = init.startDate ?? span.minStart;
  let due = init.targetDate ?? span.maxEnd ?? '';
  const isStartImplicit = !init.startDate && Boolean(startDate);
  let isDueImplicit = !init.targetDate && Boolean(due);
  let isDuePlaceholder = false;

  if (!due && startDate) {
    due = startDate;
    isDueImplicit = true;
    isDuePlaceholder = true;
  }
  if (startDate && due && startDate > due) {
    startDate = due;
  }

  const progress = directChildCount > 0 ? Math.round((completedChildren / directChildCount) * 100) : 0;

  return {
    rowKey,
    kind: 'initiative',
    id: init.slugId ? init.slugId.toUpperCase() : 'INIT',
    uuid: init.id,
    title: init.name,
    description: init.description,
    startDate,
    due,
    ...(isStartImplicit ? { isStartImplicit: true } : {}),
    ...(isDueImplicit ? { isDueImplicit: true } : {}),
    ...(isDuePlaceholder ? { isDuePlaceholder: true } : {}),
    ...(!due ? { isUnscheduled: true } : {}),
    status: init.status,
    statusType: init.statusType,
    health: init.health,
    priorityVal: init.priorityVal,
    priority: init.priority,
    assignee: init.ownerName,
    assigneeId: init.ownerId,
    url: init.url,
    depth,
    childCount: directChildCount,
    isExpandable: directChildCount > 0,
    isExpanded,
    isAutoExpanded: false,
    teamId: '',
    projectId: null,
    projectName: null,
    blocks: [],
    blockedBy: [],
    progress,
    totalChildren: directChildCount,
    completedChildren,
    ...(init.completedAt !== undefined ? { completedAt: init.completedAt } : {}),
  };
}

/**
 * Build the flat visible `GanttRowItem[]` tree and unscheduled drawer list for any `ActiveScope`.
 * Implements the `selected level - 1` default collapse rule and multi-level `hiddenInto` arrow roll-ups.
 */
export function buildWorkspaceTreeRows({
  activeScope,
  initiativesById,
  projectsById,
  tasksByProjectId,
  loadingProjectIds,
  expandedRowKeys,
  customOrder,
  filters,
  showExternal = true,
}: {
  activeScope: ActiveScope;
  initiativesById: ReadonlyMap<string, InitiativeNode>;
  projectsById: ReadonlyMap<string, ProjectNode>;
  tasksByProjectId: ReadonlyMap<string, LoadedProjectTasks>;
  loadingProjectIds?: ReadonlySet<string>;
  expandedRowKeys: ReadonlySet<string>;
  customOrder: string[];
  filters: Filters;
  showExternal?: boolean;
}): WorkspaceTreeResult {
  const hiddenInto = new Map<string, string>();
  const memberProjectIds = getMemberProjectIds(activeScope, initiativesById, projectsById);
  const unloadedProjectIds: string[] = [];
  const loadedPrimaryTasks: Task[] = [];
  const loadedExternalTasks: Task[] = [];
  const loadedExternalUnscheduledTasks: Task[] = [];

  for (const projectId of memberProjectIds) {
    const loaded = tasksByProjectId.get(projectId);
    if (!loaded) {
      unloadedProjectIds.push(projectId);
    } else {
      loadedPrimaryTasks.push(...loaded.tasks);
    }
  }

  // Deduplicate external tasks that aren't already in memberProjectIds
  const seenExternalUuids = new Set<string>();
  for (const projectId of memberProjectIds) {
    const loaded = tasksByProjectId.get(projectId);
    if (!loaded) continue;
    for (const ext of loaded.externalTasks) {
      if (ext.projectId && memberProjectIds.has(ext.projectId)) continue;
      if (seenExternalUuids.has(ext.uuid)) continue;
      seenExternalUuids.add(ext.uuid);
      loadedExternalTasks.push(ext);
    }
    for (const ext of loaded.externalUnscheduledTasks) {
      if (ext.projectId && memberProjectIds.has(ext.projectId)) continue;
      if (seenExternalUuids.has(ext.uuid)) continue;
      seenExternalUuids.add(ext.uuid);
      loadedExternalUnscheduledTasks.push(ext);
    }
  }

  const filtersActive = hasActiveRowFilters(filters);

  // ---- Single Project Scope ----
  if (activeScope.kind === 'project') {
    const loaded = tasksByProjectId.get(activeScope.id);
    if (!loaded) {
      return {
        rows: [],
        unscheduledRows: [],
        hiddenInto,
        memberProjectIds,
        unloadedProjectIds,
        loadedPrimaryTasks,
        loadedExternalTasks,
        loadedExternalUnscheduledTasks,
      };
    }

    const ordered = applyCustomOrder(loaded.tasks, customOrder);
    const filtered = filterTasks(ordered, filters);
    const hierarchy = buildTaskHierarchy(filtered);

    const rows: GanttRowItem[] = [];
    const collapsedParents = new Set<string>();
    for (const t of hierarchy.tasks) {
      const childCount = (hierarchy.childIdsById.get(t.id) ?? []).length;
      if (childCount > 0 && !filtersActive && !expandedRowKeys.has(t.id)) {
        collapsedParents.add(t.id);
      }
    }

    for (const t of hierarchy.tasks) {
      const parentId = hierarchy.parentById.get(t.id);
      if (parentId) {
        const standIn = hiddenInto.get(parentId) ?? (collapsedParents.has(parentId) ? parentId : undefined);
        if (standIn) {
          hiddenInto.set(t.id, standIn);
          continue;
        }
      }
      const depth = hierarchy.depthById.get(t.id) ?? 0;
      const childCount = (hierarchy.childIdsById.get(t.id) ?? []).length;
      const isExpanded = childCount > 0 && !collapsedParents.has(t.id);
      rows.push(taskToRow(t, t.id, depth, childCount, isExpanded, false, filtersActive && childCount > 0));
    }

    const unscheduledRows = filterTasks(loaded.unscheduledTasks, filters).map((t) =>
      taskToRow(t, t.id, 0, 0, false, true),
    );

    const visibleExt = filterExternalTasks(loaded.externalTasks, filtered, filters, showExternal);
    const orderedExt = mergeTasksWithExternalOrder([], visibleExt, customOrder);
    for (const ext of orderedExt) {
      rows.push(taskToRow(ext, ext.id, 0, 0, false, false));
    }

    return {
      rows,
      unscheduledRows,
      hiddenInto,
      memberProjectIds,
      unloadedProjectIds,
      loadedPrimaryTasks,
      loadedExternalTasks,
      loadedExternalUnscheduledTasks,
    };
  }

  // ---- Initiative / Workspace Scope ----
  const spanMemo = new Map<string, DescendantDateSpan>();
  const childInitsByParent = new Map<string, InitiativeNode[]>();
  const topLevelInits: InitiativeNode[] = [];
  for (const init of initiativesById.values()) {
    if (!init.parentInitiativeId || !initiativesById.has(init.parentInitiativeId)) {
      topLevelInits.push(init);
    } else {
      let list = childInitsByParent.get(init.parentInitiativeId);
      if (!list) {
        list = [];
        childInitsByParent.set(init.parentInitiativeId, list);
      }
      list.push(init);
    }
  }
  topLevelInits.sort((a, b) => a.name.localeCompare(b.name));
  for (const list of childInitsByParent.values()) {
    list.sort((a, b) => a.name.localeCompare(b.name));
  }

  const childProjectsByInit = new Map<string, ProjectNode[]>();
  const standaloneProjects: ProjectNode[] = [];
  for (const proj of projectsById.values()) {
    const linkedInits = proj.initiativeIds.filter((id) => initiativesById.has(id));
    if (linkedInits.length === 0) {
      standaloneProjects.push(proj);
    } else {
      for (const initId of linkedInits) {
        let list = childProjectsByInit.get(initId);
        if (!list) {
          list = [];
          childProjectsByInit.set(initId, list);
        }
        list.push(proj);
      }
    }
  }
  standaloneProjects.sort((a, b) => a.name.localeCompare(b.name));
  for (const list of childProjectsByInit.values()) {
    list.sort((a, b) => a.name.localeCompare(b.name));
  }

  const mapDescendantsToAnchor = (initiativeId: string, anchorBarId: string, visited: Set<string> = new Set()) => {
    if (visited.has(initiativeId)) return;
    visited.add(initiativeId);
    for (const proj of childProjectsByInit.get(initiativeId) ?? []) {
      const loaded = tasksByProjectId.get(proj.id);
      if (loaded) {
        for (const t of loaded.tasks) {
          if (!hiddenInto.has(t.id)) hiddenInto.set(t.id, anchorBarId);
        }
      }
    }
    for (const sub of childInitsByParent.get(initiativeId) ?? []) {
      mapDescendantsToAnchor(sub.id, anchorBarId, visited);
    }
  };

  const rows: GanttRowItem[] = [];
  const unscheduledRows: GanttRowItem[] = [];
  const emittedUnscheduledTaskUuids = new Set<string>();

  const emitProjectSubtree = (proj: ProjectNode, parentRowKey: string, depth: number): { matched: boolean } => {
    const rowKey = parentRowKey ? `${parentRowKey}/proj:${proj.id}` : `proj:${proj.id}`;
    const loaded = tasksByProjectId.get(proj.id);
    const isLoadingChildren = loadingProjectIds?.has(proj.id) ?? false;
    const baseRow = projectToRow(proj, rowKey, depth, false, isLoadingChildren, loaded);

    // Filter loaded issues if loaded
    const issueRows: GanttRowItem[] = [];
    const issueHiddenInto: Array<[string, string]> = [];
    const matchingUnscheduledIssues: Task[] = loaded ? filterTasks(loaded.unscheduledTasks, filters) : [];
    if (loaded) {
      const ordered = applyCustomOrder(loaded.tasks, customOrder);
      const filteredIssues = filterTasks(ordered, filters);
      const hierarchy = buildTaskHierarchy(filteredIssues);
      const collapsedIssues = new Set<string>();
      for (const t of hierarchy.tasks) {
        const childCount = (hierarchy.childIdsById.get(t.id) ?? []).length;
        const issueKey = `${rowKey}/${t.id}`;
        if (childCount > 0 && !filtersActive && !expandedRowKeys.has(issueKey)) {
          collapsedIssues.add(t.id);
        }
      }
      const localHidden = new Map<string, string>();
      for (const t of hierarchy.tasks) {
        const pId = hierarchy.parentById.get(t.id);
        if (pId) {
          const standIn = localHidden.get(pId) ?? (collapsedIssues.has(pId) ? `${rowKey}/${pId}` : undefined);
          if (standIn) {
            localHidden.set(t.id, standIn);
            issueHiddenInto.push([t.id, standIn]);
            continue;
          }
        }
        const iDepth = depth + 1 + (hierarchy.depthById.get(t.id) ?? 0);
        const childCount = (hierarchy.childIdsById.get(t.id) ?? []).length;
        const issueKey = `${rowKey}/${t.id}`;
        const isIssueExpanded = childCount > 0 && !collapsedIssues.has(t.id);
        issueRows.push(
          taskToRow(t, issueKey, iDepth, childCount, isIssueExpanded, false, filtersActive && childCount > 0),
        );
      }
    }

    const projectMatches = matchesRowFilters(baseRow, filters);
    const hasMatchingIssues = issueRows.length > 0 || matchingUnscheduledIssues.length > 0;
    if (filtersActive && !projectMatches && !hasMatchingIssues) {
      return { matched: false };
    }

    const hasMatchingScheduledIssues = issueRows.length > 0;
    const effectiveExpanded = filtersActive
      ? hasMatchingScheduledIssues || expandedRowKeys.has(rowKey)
      : expandedRowKeys.has(rowKey);
    const isAutoExpanded = filtersActive && hasMatchingScheduledIssues;
    const row: GanttRowItem = { ...baseRow, isExpanded: effectiveExpanded, isAutoExpanded };

    for (const ut of matchingUnscheduledIssues) {
      if (!emittedUnscheduledTaskUuids.has(ut.uuid)) {
        emittedUnscheduledTaskUuids.add(ut.uuid);
        unscheduledRows.push(taskToRow(ut, `${rowKey}/${ut.id}`, 0, 0, false, true));
      }
    }

    if (row.isUnscheduled) {
      unscheduledRows.push(row);
      if (effectiveExpanded) {
        for (const [taskId, standIn] of issueHiddenInto) {
          if (!hiddenInto.has(taskId)) hiddenInto.set(taskId, standIn);
        }
        for (const ir of issueRows) rows.push(ir);
      } else if (loaded) {
        for (const t of loaded.tasks) {
          if (!hiddenInto.has(t.id)) hiddenInto.set(t.id, rowKey);
        }
      }
      return { matched: true };
    }

    rows.push(row);
    if (effectiveExpanded) {
      for (const [taskId, standIn] of issueHiddenInto) {
        if (!hiddenInto.has(taskId)) hiddenInto.set(taskId, standIn);
      }
      for (const ir of issueRows) rows.push(ir);
    } else if (loaded) {
      for (const t of loaded.tasks) {
        if (!hiddenInto.has(t.id)) hiddenInto.set(t.id, rowKey);
      }
    }

    return { matched: true };
  };

  const emitInitiativeSubtree = (
    init: InitiativeNode,
    parentRowKey: string,
    depth: number,
    visited: Set<string>,
  ): { matched: boolean; scheduledRows: GanttRowItem[]; unscheduledLocal: GanttRowItem[] } => {
    if (visited.has(init.id)) {
      return { matched: false, scheduledRows: [], unscheduledLocal: [] };
    }
    const nextVisited = new Set(visited);
    nextVisited.add(init.id);

    const rowKey = parentRowKey ? `${parentRowKey}/init:${init.id}` : `init:${init.id}`;
    const childInits = childInitsByParent.get(init.id) ?? [];
    const childProjs = childProjectsByInit.get(init.id) ?? [];
    const directChildCount = childInits.length + childProjs.length;
    const completedChildren =
      childInits.filter((c) => c.statusType === 'completed').length +
      childProjs.filter((p) => p.statusType === 'completed').length;
    const span = computeDescendantDateSpan(init.id, initiativesById, projectsById, spanMemo);
    const baseRow = initiativeToRow(init, rowKey, depth, directChildCount, completedChildren, false, span);

    const selfMatches = matchesRowFilters(baseRow, filters);
    const userExpanded = expandedRowKeys.has(rowKey);
    const shouldInspectChildren = directChildCount > 0 && (userExpanded || filtersActive);

    if (!shouldInspectChildren) {
      if (filtersActive && !selfMatches) {
        return { matched: false, scheduledRows: [], unscheduledLocal: [] };
      }
      if (!baseRow.isUnscheduled) {
        mapDescendantsToAnchor(init.id, rowKey);
        return { matched: true, scheduledRows: [baseRow], unscheduledLocal: [] };
      }
      return { matched: true, scheduledRows: [], unscheduledLocal: [baseRow] };
    }

    // Order mixed children using customOrder
    type ChildEntry =
      | { kind: 'initiative'; uuid: string; init: InitiativeNode }
      | { kind: 'project'; uuid: string; proj: ProjectNode };

    const mixedChildren: ChildEntry[] = [
      ...childInits.map((c) => ({ kind: 'initiative' as const, uuid: c.id, init: c })),
      ...childProjs.map((p) => ({ kind: 'project' as const, uuid: p.id, proj: p })),
    ];
    const orderedChildren = applyUuidCustomOrder(mixedChildren, customOrder);

    const childScheduled: GanttRowItem[] = [];
    const childUnscheduled: GanttRowItem[] = [];
    let anyChildMatched = false;

    for (const child of orderedChildren) {
      if (child.kind === 'initiative') {
        const res = emitInitiativeSubtree(child.init, rowKey, depth + 1, nextVisited);
        if (res.matched) {
          anyChildMatched = true;
          childScheduled.push(...res.scheduledRows);
          childUnscheduled.push(...res.unscheduledLocal);
        }
      } else {
        const beforeSchedLen = rows.length;
        const beforeUnschedLen = unscheduledRows.length;
        const res = emitProjectSubtree(child.proj, rowKey, depth + 1);
        if (res.matched) {
          anyChildMatched = true;
          childScheduled.push(...rows.splice(beforeSchedLen));
          childUnscheduled.push(...unscheduledRows.splice(beforeUnschedLen));
        }
      }
    }

    if (filtersActive && !selfMatches && !anyChildMatched) {
      return { matched: false, scheduledRows: [], unscheduledLocal: [] };
    }

    const shouldDescend = filtersActive ? anyChildMatched || userExpanded : userExpanded;
    const effectiveExpanded = filtersActive ? childScheduled.length > 0 || userExpanded : userExpanded;
    const isAutoExpanded = filtersActive && childScheduled.length > 0;
    const finalRow: GanttRowItem = { ...baseRow, isExpanded: effectiveExpanded, isAutoExpanded };

    if (!shouldDescend) {
      if (!finalRow.isUnscheduled) {
        mapDescendantsToAnchor(init.id, rowKey);
        return { matched: true, scheduledRows: [finalRow], unscheduledLocal: [] };
      }
      return { matched: true, scheduledRows: [], unscheduledLocal: [finalRow] };
    }

    if (!effectiveExpanded && !finalRow.isUnscheduled) {
      mapDescendantsToAnchor(init.id, rowKey);
    }

    if (finalRow.isUnscheduled) {
      return {
        matched: true,
        scheduledRows: childScheduled,
        unscheduledLocal: [finalRow, ...childUnscheduled],
      };
    }

    return {
      matched: true,
      scheduledRows: [finalRow, ...childScheduled],
      unscheduledLocal: childUnscheduled,
    };
  };

  type RootEntry =
    | { kind: 'initiative'; uuid: string; init: InitiativeNode }
    | { kind: 'project'; uuid: string; proj: ProjectNode };

  const rootChildren: RootEntry[] =
    activeScope.kind === 'workspace'
      ? [
          ...topLevelInits.map((c) => ({ kind: 'initiative' as const, uuid: c.id, init: c })),
          ...standaloneProjects.map((p) => ({ kind: 'project' as const, uuid: p.id, proj: p })),
        ]
      : activeScope.kind === 'none'
        ? standaloneProjects.map((p) => ({ kind: 'project' as const, uuid: p.id, proj: p }))
        : [
            ...(childInitsByParent.get(activeScope.id) ?? []).map((c) => ({
              kind: 'initiative' as const,
              uuid: c.id,
              init: c,
            })),
            ...(childProjectsByInit.get(activeScope.id) ?? []).map((p) => ({
              kind: 'project' as const,
              uuid: p.id,
              proj: p,
            })),
          ];

  const orderedRoots = applyUuidCustomOrder(rootChildren, customOrder);
  const visitedRoots = new Set<string>(activeScope.kind === 'initiative' ? [activeScope.id] : []);

  for (const entry of orderedRoots) {
    if (entry.kind === 'initiative') {
      const res = emitInitiativeSubtree(entry.init, '', 0, visitedRoots);
      if (res.matched) {
        rows.push(...res.scheduledRows);
        unscheduledRows.push(...res.unscheduledLocal);
      }
    } else {
      emitProjectSubtree(entry.proj, '', 0);
    }
  }

  // In multi-parent hierarchies (e.g. a shared project under a collapsed initiative and an expanded one),
  // any issue that is actually visible in `rows` must never be rerouted to a collapsed sibling anchor.
  const visibleTaskIds = new Set<string>();
  for (const r of rows) {
    if (r.kind === 'issue') visibleTaskIds.add(r.id);
  }
  for (const id of visibleTaskIds) {
    hiddenInto.delete(id);
  }

  return {
    rows,
    unscheduledRows,
    hiddenInto,
    memberProjectIds,
    unloadedProjectIds,
    loadedPrimaryTasks,
    loadedExternalTasks,
    loadedExternalUnscheduledTasks,
  };
}
