import { useCallback, useDeferredValue, useEffect, useMemo, useRef, useState } from 'react';
import {
  DebounceCancelled,
  type ProjectExternalLink,
  createEntityExternalLink,
  createIssueRelation,
  fetchAssignableUsers,
  fetchEntityExternalLinks,
  fetchInitiatives,
  fetchIssueByIdentifier,
  fetchIssues,
  fetchProjectDirectory,
  fetchProjectMilestonesBatch,
  fetchProjectStatuses,
  fetchProjects,
  fetchWorkflowStates,
  findActiveExternalLink,
  removeIssueRelation,
  updateInitiativeOwner,
  updateInitiativePriority,
  updateInitiativeSchedule,
  updateInitiativeStatus,
  updateInitiativeTitle,
  updateIssueAssignee,
  updateIssueDueDate,
  updateIssuePriority,
  updateIssueSchedule,
  updateIssueStartDate,
  updateIssueState,
  updateIssueTitle,
  updateMilestoneTargetDate,
  updateProjectLead,
  updateProjectPriority,
  updateProjectSchedule,
  updateProjectStatus,
  updateProjectTitle,
} from '@/api/linear';
import { toast, toastError, toastSuccess } from '@/components/toastStore';
import {
  PRIORITY_MAP,
  type ActiveScope,
  type AssignableUser,
  type DayOff,
  type Filters,
  type GanttRowItem,
  type InitiativeNode,
  type InitiativeStatus,
  type Milestone,
  type Project,
  type ProjectNode,
  type ProjectStatus,
  type ProjectSummary,
  type ScopeKind,
  type Task,
  type WorkflowState,
} from '@/types';
import { buildEntityDeepLink, resolveActiveScope } from '@/utils/projectDeepLink';
import {
  clampDayWidth,
  defaultDayWidthForScope,
  deriveTimeScale,
  loadDayWidthForScope,
  saveDayWidthForScope,
  ZOOM_STEP,
  zoomDayWidth,
} from '@/utils/timelineZoom';
import { filterExternalTasks, mergeTasksWithExternalOrder, pruneUnlinkedExternalTasks } from '@/utils/crossProject';
import { planDayOffSnap, saveScheduleSnap, type ScheduleSnap } from '@/utils/daysOff';
import { wouldCreateDependencyCycle } from '@/utils/dependencies';
import { isIgnoredTask } from '@/utils/issues';
import { normalizeInitiativeStatusType, normalizeProjectStatusType } from '@/utils/scheduleState';
import { applyCustomOrder, filterTasks, hasActiveRowFilters, isTaskDone, reorderWithinHierarchy } from '@/utils/tasks';
import { buildWorkspaceTreeRows, type LoadedProjectTasks } from '@/utils/workspaceTree';
import { applyWorkflowStateToTask, findWorkflowStateForTask } from '@/utils/workflowStates';

const POLL_INTERVAL_MS = 30_000; // 30 seconds
const SELECTED_SCOPE_STORAGE_KEY = 'linear_selected_scope';
const SELECTED_PROJECT_STORAGE_KEY = 'linear_selected_project';
const BATCH_LOAD_CONCURRENCY = 4;

const customOrderKey = (scopeKey: string) => `linear_custom_order_${scopeKey}`;

function scopeOrderKey(scope: ActiveScope): string {
  if (scope.kind === 'project') return scope.id;
  if (scope.kind === 'initiative') return scope.id ? `init_${scope.id}` : '';
  if (scope.kind === 'none') return 'none';
  return 'workspace';
}

function scopeKeyString(scope: ActiveScope): string {
  return `${scope.kind}:${scope.id}`;
}

function isUnresolvedInitialScope(
  scope: ActiveScope,
  initiativesById: Map<string, InitiativeNode>,
  projectsById: Map<string, ProjectNode>,
): boolean {
  return scope.kind === 'project' && !scope.id && initiativesById.size === 0 && projectsById.size === 0;
}

function loadSavedScope(): ActiveScope | null {
  try {
    const raw = localStorage.getItem(SELECTED_SCOPE_STORAGE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Partial<ActiveScope>;
    if (
      parsed.kind === 'workspace' ||
      parsed.kind === 'none' ||
      parsed.kind === 'initiative' ||
      parsed.kind === 'project'
    ) {
      return { kind: parsed.kind, id: typeof parsed.id === 'string' ? parsed.id : '' };
    }
  } catch {
    // Ignore invalid storage
  }
  return null;
}

function saveSelectedScope(scope: ActiveScope): void {
  try {
    localStorage.setItem(SELECTED_SCOPE_STORAGE_KEY, JSON.stringify(scope));
    if (scope.kind === 'project' && scope.id) {
      localStorage.setItem(SELECTED_PROJECT_STORAGE_KEY, scope.id);
    }
  } catch {
    // Ignore storage errors
  }
}

/** Read the persisted custom display order for a scope (uuids). */
function loadCustomOrder(scopeKey: string): string[] {
  if (!scopeKey) return [];
  try {
    const parsed: unknown = JSON.parse(localStorage.getItem(customOrderKey(scopeKey)) || '[]');
    return Array.isArray(parsed) ? parsed.filter((v): v is string => typeof v === 'string') : [];
  } catch {
    return [];
  }
}

export type RequestedScopeInput = string | { kind: ScopeKind; value: string } | null | undefined;

function buildInitialSearchString(requested?: RequestedScopeInput): string {
  if (!requested) return '';
  if (typeof requested === 'string') {
    const trimmed = requested.trim();
    return trimmed ? `?${new URLSearchParams({ project: trimmed }).toString()}` : '';
  }
  if (requested.kind === 'workspace') return '?scope=workspace';
  if (requested.kind === 'none') return '?scope=none';
  const val = requested.value.trim();
  if (!val) return '';
  return `?${new URLSearchParams({ [requested.kind === 'initiative' ? 'initiative' : 'project']: val }).toString()}`;
}

interface UndoCommand {
  id: string;
  targetKey: string;
  label: string;
  revertLocal: () => void;
  revertPersist?: (() => Promise<void>) | null;
  rollbackRevert?: () => void;
}

type FieldPatch<T> = { [K in keyof T]?: T[K] | undefined };

function mergePatch<T extends object>(base: T, patch: FieldPatch<T>): T {
  const out = { ...base } as Record<string, unknown>;
  for (const [k, v] of Object.entries(patch)) {
    if (v === undefined) Reflect.deleteProperty(out, k);
    else out[k] = v;
  }
  return out as T;
}

interface MutateTaskFieldParams {
  taskUuid: string;
  debounceGroupKey?: string;
  apply: (task: Task) => Task;
  /** Reads the fields touched by `apply`, so they can be restored without touching other edits */
  fields: (task: Task) => FieldPatch<Task>;
  validate?: (task: Task) => string | null;
  persist: () => Promise<void>;
  undoPersist?: ((task: Task) => Promise<void>) | null;
  successMessage: string;
  undoLabel: string;
  failureMessage: string;
  promoteUnscheduled?: boolean;
  onRetry?: () => Promise<boolean>;
}

let undoIdCounter = 0;
function nextUndoId(): string {
  undoIdCounter = (undoIdCounter + 1) % 1_000_000;
  return `undo-${String(Date.now())}-${String(undoIdCounter)}`;
}

function projectIdFromRowKey(rowKey: string): string | null {
  const match = rowKey.match(/(?:^|\/)proj:([^/]+)$/);
  return match?.[1] ?? null;
}

function initiativeIdFromRowKey(rowKey: string): string | null {
  const match = rowKey.match(/(?:^|\/)init:([^/]+)$/);
  return match?.[1] ?? null;
}

function parentRowPrefix(rowKey: string): string {
  const idx = rowKey.lastIndexOf('/');
  return idx === -1 ? '' : rowKey.slice(0, idx);
}

function directScopeProjectIds(
  scope: ActiveScope,
  projects: Iterable<ProjectNode>,
  initiativesById: ReadonlyMap<string, InitiativeNode>,
): string[] {
  if (scope.kind === 'project') return scope.id ? [scope.id] : [];
  const ids: string[] = [];
  for (const p of projects) {
    if (scope.kind === 'workspace' || scope.kind === 'none') {
      const hasKnownInit = p.initiativeIds.some((id) => initiativesById.has(id));
      if (!hasKnownInit) ids.push(p.id);
    } else if (p.initiativeIds.includes(scope.id)) {
      ids.push(p.id);
    }
  }
  return ids;
}

function spliceSiblingsIntoCustomOrder(
  currentOrder: string[],
  reorderedSiblings: string[],
  siblingSet: ReadonlySet<string>,
): string[] {
  const result: string[] = [];
  let idx = 0;
  for (const u of currentOrder) {
    if (siblingSet.has(u)) {
      const next = reorderedSiblings[idx++];
      if (next !== undefined) result.push(next);
    } else {
      result.push(u);
    }
  }
  while (idx < reorderedSiblings.length) {
    const next = reorderedSiblings[idx++];
    if (next !== undefined) result.push(next);
  }
  return result;
}

type FetchIssuesResult = Awaited<ReturnType<typeof fetchIssues>>;

export function useLinearData(
  linearToken: string,
  onAuthError?: () => void,
  requestedScopeOrProjectId?: RequestedScopeInput,
) {
  const linearTokenRef = useRef(linearToken);
  linearTokenRef.current = linearToken;
  const requestedScopeRef = useRef(requestedScopeOrProjectId);
  requestedScopeRef.current = requestedScopeOrProjectId;
  const onAuthErrorRef = useRef(onAuthError);
  onAuthErrorRef.current = onAuthError;
  const undoQueueRef = useRef<Promise<unknown>>(Promise.resolve());

  const [initiativesById, setInitiativesById] = useState<Map<string, InitiativeNode>>(() => new Map());
  const [projectsById, setProjectsById] = useState<Map<string, ProjectNode>>(() => new Map());
  const [projectStatuses, setProjectStatuses] = useState<ProjectStatus[]>([]);
  const [tasksByProjectId, setTasksByProjectId] = useState<Map<string, LoadedProjectTasks>>(() => new Map());
  const [loadingProjectIds, setLoadingProjectIds] = useState<Set<string>>(() => new Set());
  const [loadingAllProjects, setLoadingAllProjects] = useState(false);

  const [activeScope, setActiveScope] = useState<ActiveScope>({ kind: 'project', id: '' });
  const [preferredInitiativePath, setPreferredInitiativePath] = useState<string[]>([]);
  const [expandedRowKeys, setExpandedRowKeys] = useState<Set<string>>(() => new Set());

  const [linearProjectUrl, setLinearProjectUrl] = useState<string | null>(null);
  const [projectExternalLinks, setProjectExternalLinks] = useState<ProjectExternalLink[]>([]);
  const [linkingToLinear, setLinkingToLinear] = useState(false);

  const [showExternal, setShowExternalState] = useState<boolean>(() => {
    try {
      return localStorage.getItem('gantt_show_external') !== '0';
    } catch {
      return true;
    }
  });
  const [allowExternalEdits, setAllowExternalEdits] = useState(false);

  const [workflowStatesByTeam, setWorkflowStatesByTeam] = useState<Record<string, WorkflowState[]>>({});
  const workflowStatesByTeamRef = useRef(workflowStatesByTeam);
  workflowStatesByTeamRef.current = workflowStatesByTeam;
  const workflowStates = useMemo(() => Object.values(workflowStatesByTeam).flat(), [workflowStatesByTeam]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const [lastSynced, setLastSynced] = useState('');
  const [dayWidth, setDayWidthState] = useState<number>(() => loadDayWidthForScope('project'));
  const dayWidthRef = useRef(dayWidth);
  dayWidthRef.current = dayWidth;
  const [filters, setFilters] = useState<Filters>({
    assignee: '',
    status: '',
    search: '',
    dateFrom: '',
    dateTo: '',
    showCompleted: true,
  });

  const initialLoadAttemptedTokenRef = useRef<string | null>(null);
  const initialLoadTokenRetriesRef = useRef(0);
  const initialDirectoryInFlightRef = useRef(false);
  const directoryLoadSeqRef = useRef(0);
  const hasResolvedInitialScopeRef = useRef(false);
  const pollRef = useRef<ReturnType<typeof setInterval> | null>(null);
  const pendingMutations = useRef(0);
  const mutationEpochRef = useRef(0);
  const spinnerCountRef = useRef(0);
  const activeScopeRef = useRef<ActiveScope>(activeScope);
  activeScopeRef.current = activeScope;

  const pendingTaskBasesRef = useRef<
    Map<
      string,
      {
        snapshot: FieldPatch<Task>;
        promotedLocalPids: Set<string>;
        promotedExternalPids: Set<string>;
        originalTasksByPid: Map<string, Task>;
        token: symbol;
      }
    >
  >(new Map());
  const pendingProjectBasesRef = useRef<Map<string, { snapshot: FieldPatch<ProjectNode>; token: symbol }>>(new Map());
  const pendingInitiativeBasesRef = useRef<Map<string, { snapshot: FieldPatch<InitiativeNode>; token: symbol }>>(
    new Map(),
  );
  const pendingMilestoneBasesRef = useRef<Map<string, { prevTargetDate: string | null; token: symbol }>>(new Map());

  const initiativesByIdRef = useRef(initiativesById);
  initiativesByIdRef.current = initiativesById;
  const projectsByIdRef = useRef(projectsById);
  projectsByIdRef.current = projectsById;
  const tasksByProjectIdRef = useRef(tasksByProjectId);
  tasksByProjectIdRef.current = tasksByProjectId;
  const loadingProjectIdsRef = useRef(loadingProjectIds);
  loadingProjectIdsRef.current = loadingProjectIds;
  const loadingAllScopeKeyRef = useRef<string | null>(null);
  const inFlightProjectFetchesRef = useRef<
    Map<string, { promise: Promise<FetchIssuesResult>; seq: number; startEpoch: number; startedWithPending: boolean }>
  >(new Map());
  const projectLoadSeqRef = useRef<Map<string, number>>(new Map());
  const expandedRowKeysRef = useRef(expandedRowKeys);
  expandedRowKeysRef.current = expandedRowKeys;
  const loadedMilestoneProjectIdsRef = useRef<Set<string>>(new Set());

  const undoStackRef = useRef<UndoCommand[]>([]);

  const initiatives = useMemo(
    () => [...initiativesById.values()].sort((a, b) => a.name.localeCompare(b.name)),
    [initiativesById],
  );
  const projectNodes = useMemo(
    () => [...projectsById.values()].sort((a, b) => a.name.localeCompare(b.name)),
    [projectsById],
  );
  const projects: Project[] = useMemo(() => projectNodes.map((p) => ({ id: p.id, name: p.name })), [projectNodes]);

  const selectedProjectId = activeScope.kind === 'project' ? activeScope.id : '';
  const activeProjectNode = selectedProjectId ? projectsById.get(selectedProjectId) : undefined;
  const activeInitiativeNode =
    activeScope.kind === 'initiative' && activeScope.id ? initiativesById.get(activeScope.id) : undefined;

  const projectName =
    activeScope.kind === 'project'
      ? activeProjectNode?.name || ''
      : activeScope.kind === 'initiative'
        ? activeInitiativeNode?.name || ''
        : activeScope.kind === 'none'
          ? 'None'
          : 'Initiative';
  const projectStartDate = activeScope.kind === 'project' ? (activeProjectNode?.startDate ?? null) : null;
  const projectTargetDate = activeScope.kind === 'project' ? (activeProjectNode?.targetDate ?? null) : null;
  const milestones = useMemo(
    () => (activeScope.kind === 'project' ? (activeProjectNode?.milestones ?? []) : []),
    [activeScope.kind, activeProjectNode],
  );

  const orderKey = scopeOrderKey(activeScope);
  const [customOrder, setCustomOrder] = useState<string[]>(() => loadCustomOrder(orderKey));

  useEffect(() => {
    setCustomOrder(loadCustomOrder(orderKey));
  }, [orderKey]);

  const setShowExternal = useCallback((show: boolean) => {
    setShowExternalState(show);
    try {
      localStorage.setItem('gantt_show_external', show ? '1' : '0');
    } catch {
      // localStorage unavailable
    }
  }, []);

  const deferredSearch = useDeferredValue(filters.search);
  const deferredFilters = useMemo(
    () => (deferredSearch === filters.search ? filters : { ...filters, search: deferredSearch }),
    [filters, deferredSearch],
  );

  // Build unified tree rows + compatibility task lists
  const treeResult = useMemo(
    () =>
      buildWorkspaceTreeRows({
        activeScope,
        initiativesById,
        projectsById,
        tasksByProjectId,
        loadingProjectIds,
        expandedRowKeys,
        customOrder,
        filters: deferredFilters,
        showExternal,
      }),
    [
      activeScope,
      initiativesById,
      projectsById,
      tasksByProjectId,
      loadingProjectIds,
      expandedRowKeys,
      customOrder,
      deferredFilters,
      showExternal,
    ],
  );

  const activeLoaded = selectedProjectId ? tasksByProjectId.get(selectedProjectId) : undefined;
  const memberProjectIdsRef = useRef(treeResult.memberProjectIds);
  memberProjectIdsRef.current = treeResult.memberProjectIds;

  const externalProjects = useMemo(() => {
    if (activeScope.kind === 'project') {
      return activeLoaded?.externalProjects ?? [];
    }
    const byId = new Map<string, ProjectSummary>();
    for (const pid of treeResult.memberProjectIds) {
      for (const ep of tasksByProjectId.get(pid)?.externalProjects ?? []) {
        if (!treeResult.memberProjectIds.has(ep.id) && !byId.has(ep.id)) byId.set(ep.id, ep);
      }
    }
    return [...byId.values()].sort((a, b) => a.name.localeCompare(b.name) || a.id.localeCompare(b.id));
  }, [activeScope.kind, activeLoaded, treeResult.memberProjectIds, tasksByProjectId]);

  const tasks = useMemo(
    () => (activeScope.kind === 'project' ? (activeLoaded?.tasks ?? []) : treeResult.loadedPrimaryTasks),
    [activeScope.kind, activeLoaded, treeResult.loadedPrimaryTasks],
  );

  const unscheduledTasks = useMemo(() => {
    if (activeScope.kind === 'project') return activeLoaded?.unscheduledTasks ?? [];
    const list: Task[] = [];
    for (const pid of treeResult.memberProjectIds) {
      const loaded = tasksByProjectId.get(pid);
      if (loaded) list.push(...loaded.unscheduledTasks);
    }
    return list;
  }, [activeScope.kind, activeLoaded, treeResult.memberProjectIds, tasksByProjectId]);

  const externalTasks = useMemo(
    () => (activeScope.kind === 'project' ? (activeLoaded?.externalTasks ?? []) : treeResult.loadedExternalTasks),
    [activeScope.kind, activeLoaded, treeResult.loadedExternalTasks],
  );

  const externalUnscheduledTasks = useMemo(
    () =>
      activeScope.kind === 'project'
        ? (activeLoaded?.externalUnscheduledTasks ?? [])
        : treeResult.loadedExternalUnscheduledTasks,
    [activeScope.kind, activeLoaded, treeResult.loadedExternalUnscheduledTasks],
  );

  const orderedTasks = useMemo(() => applyCustomOrder(tasks, customOrder), [tasks, customOrder]);
  const filteredTasks = useMemo(() => filterTasks(orderedTasks, deferredFilters), [orderedTasks, deferredFilters]);
  const orderedAllTasks = useMemo(
    () => mergeTasksWithExternalOrder(tasks, externalTasks, customOrder),
    [tasks, externalTasks, customOrder],
  );
  const visibleExternalTasks = useMemo(
    () => filterExternalTasks(externalTasks, filteredTasks, deferredFilters, showExternal),
    [externalTasks, filteredTasks, deferredFilters, showExternal],
  );
  const displayTasks = useMemo(() => {
    const visibleLocalIds = new Set(filteredTasks.map((t) => t.uuid));
    const visibleExtIds = new Set(visibleExternalTasks.map((t) => t.uuid));
    return orderedAllTasks.filter((t) => (t.isExternal ? visibleExtIds.has(t.uuid) : visibleLocalIds.has(t.uuid)));
  }, [orderedAllTasks, filteredTasks, visibleExternalTasks]);

  const visibleUuids = useMemo(() => new Set(displayTasks.map((t) => t.uuid)), [displayTasks]);

  const allKnownTasks = useMemo(() => {
    const seen = new Set<string>();
    const list: Task[] = [];
    const pushAll = (items: Task[]) => {
      for (const t of items) {
        if (!seen.has(t.uuid)) {
          seen.add(t.uuid);
          list.push(t);
        }
      }
    };
    pushAll(tasks);
    pushAll(unscheduledTasks);
    pushAll(externalTasks);
    pushAll(externalUnscheduledTasks);
    for (const loaded of tasksByProjectId.values()) {
      pushAll(loaded.tasks);
      pushAll(loaded.unscheduledTasks);
    }
    return list;
  }, [tasks, unscheduledTasks, externalTasks, externalUnscheduledTasks, tasksByProjectId]);

  const unfilteredTreeRows = useMemo(() => {
    const hasAnyFilter =
      hasActiveRowFilters(deferredFilters) ||
      !deferredFilters.showCompleted ||
      Boolean(deferredFilters.dateFrom) ||
      Boolean(deferredFilters.dateTo);
    if (!hasAnyFilter) return treeResult.rows;
    return buildWorkspaceTreeRows({
      activeScope,
      initiativesById,
      projectsById,
      tasksByProjectId,
      loadingProjectIds,
      expandedRowKeys,
      customOrder,
      filters: {
        assignee: '',
        status: '',
        search: '',
        dateFrom: '',
        dateTo: '',
        showCompleted: true,
      },
      showExternal,
    }).rows;
  }, [
    deferredFilters,
    treeResult.rows,
    activeScope,
    initiativesById,
    projectsById,
    tasksByProjectId,
    loadingProjectIds,
    expandedRowKeys,
    customOrder,
    showExternal,
  ]);

  const assignees = useMemo(() => {
    const set = new Set<string>();
    for (const r of unfilteredTreeRows) {
      if (r.assignee) set.add(r.assignee);
    }
    for (const t of tasks) {
      if (t.assignee) set.add(t.assignee);
    }
    return [...set].sort();
  }, [unfilteredTreeRows, tasks]);

  const statuses = useMemo(() => {
    const set = new Set<string>();
    for (const r of unfilteredTreeRows) {
      if ((filters.showCompleted || !isTaskDone(r)) && r.status) set.add(r.status);
    }
    for (const t of tasks) {
      if ((filters.showCompleted || !isTaskDone(t)) && t.status) set.add(t.status);
    }
    return [...set].sort();
  }, [unfilteredTreeRows, tasks, filters.showCompleted]);

  const tasksRef = useRef(tasks);
  tasksRef.current = tasks;
  const unscheduledTasksRef = useRef(unscheduledTasks);
  unscheduledTasksRef.current = unscheduledTasks;
  const externalTasksRef = useRef(externalTasks);
  externalTasksRef.current = externalTasks;
  const externalUnscheduledTasksRef = useRef(externalUnscheduledTasks);
  externalUnscheduledTasksRef.current = externalUnscheduledTasks;
  const allKnownTasksRef = useRef(allKnownTasks);
  allKnownTasksRef.current = allKnownTasks;
  const showExternalRef = useRef(showExternal);
  showExternalRef.current = showExternal;

  const updateProjectTasksInCache = useCallback(
    (projectId: string, updater: (prev: LoadedProjectTasks) => LoadedProjectTasks) => {
      setTasksByProjectId((prev) => {
        const current = prev.get(projectId);
        if (!current) return prev;
        const next = new Map(prev);
        next.set(projectId, updater(current));
        return next;
      });
    },
    [],
  );

  const updateAllCachedTasks = useCallback(
    (updater: (prev: LoadedProjectTasks, projectId: string) => LoadedProjectTasks) => {
      setTasksByProjectId((prev) => {
        let changed = false;
        const next = new Map<string, LoadedProjectTasks>();
        for (const [pid, loaded] of prev.entries()) {
          const updated = updater(loaded, pid);
          if (updated !== loaded) changed = true;
          next.set(pid, updated);
        }
        return changed ? next : prev;
      });
    },
    [],
  );

  const orderedAllTasksRef = useRef(orderedAllTasks);
  orderedAllTasksRef.current = orderedAllTasks;
  const visibleUuidsRef = useRef(visibleUuids);
  visibleUuidsRef.current = visibleUuids;
  const treeRowsRef = useRef(treeResult.rows);
  treeRowsRef.current = treeResult.rows;
  const customOrderRef = useRef(customOrder);
  customOrderRef.current = customOrder;

  // Reorder rows (supports issue hierarchy reorder AND sibling initiative/project reorder)
  const reorderTask = useCallback((draggedIdOrRowKey: string, targetIdOrRowKey: string, placeAfter: boolean) => {
    if (draggedIdOrRowKey === targetIdOrRowKey) return;

    const visibleRows = treeRowsRef.current;
    const currentOrderedAll = orderedAllTasksRef.current;
    const currentVisibleUuids = visibleUuidsRef.current;
    const currentCustomOrder = customOrderRef.current;

    if (activeScopeRef.current.kind === 'project') {
      const draggedRow = visibleRows.find((r) => r.rowKey === draggedIdOrRowKey || r.uuid === draggedIdOrRowKey);
      const targetRow = visibleRows.find((r) => r.rowKey === targetIdOrRowKey || r.uuid === targetIdOrRowKey);
      const draggedUuid = draggedRow?.uuid ?? draggedIdOrRowKey;
      const targetUuid = targetRow?.uuid ?? targetIdOrRowKey;
      if (draggedUuid === targetUuid) return;

      const draggedIssue = currentOrderedAll.find((t) => t.uuid === draggedUuid);
      const targetIssue = currentOrderedAll.find((t) => t.uuid === targetUuid);
      if (!draggedIssue || !targetIssue) return;

      const order = reorderWithinHierarchy(currentOrderedAll, draggedUuid, targetUuid, placeAfter, currentVisibleUuids);
      if (!order) {
        const projectKeyOf = (t: Task): string =>
          t.isExternal ? t.projectId || t.projectName || '__external__' : t.projectId || '__local__';
        if (projectKeyOf(draggedIssue) !== projectKeyOf(targetIssue)) {
          toast('Issues can only be reordered within their project');
        } else {
          toast('Sub-issues can only be reordered within their parent');
        }
        return;
      }
      setCustomOrder(order);
      const key = scopeOrderKey(activeScopeRef.current);
      if (key) {
        try {
          localStorage.setItem(customOrderKey(key), JSON.stringify(order));
        } catch {
          // ignore storage errors
        }
      }
      return;
    }

    // Generic sibling reorder for unified rows (projects, initiatives, or issues within same parent)
    const findRowIdx = (idOrKey: string): number => {
      const byKey = visibleRows.findIndex((r) => r.rowKey === idOrKey);
      return byKey !== -1 ? byKey : visibleRows.findIndex((r) => r.uuid === idOrKey);
    };
    const draggedIdx = findRowIdx(draggedIdOrRowKey);
    const targetIdx = findRowIdx(targetIdOrRowKey);
    if (draggedIdx === -1 || targetIdx === -1) return;

    const visualParentIdx = (idx: number): number => {
      const rowAtIdx = visibleRows[idx];
      if (!rowAtIdx) return -1;
      const d = rowAtIdx.depth;
      for (let j = idx - 1; j >= 0; j--) {
        const rj = visibleRows[j];
        if (rj && rj.depth < d) return j;
      }
      return -1;
    };

    const draggedRow = visibleRows[draggedIdx];
    const targetRow = visibleRows[targetIdx];
    if (!draggedRow || !targetRow) return;

    if (draggedRow.kind === 'issue') {
      if (targetRow.kind !== 'issue') {
        toast('Rows can only be reordered within the same level');
        return;
      }
      const draggedProjPrefix = parentRowPrefix(draggedRow.rowKey);
      const targetProjPrefix = parentRowPrefix(targetRow.rowKey);
      if (draggedRow.projectId !== targetRow.projectId || draggedProjPrefix !== targetProjPrefix) {
        toast('Issues can only be reordered within their project');
        return;
      }

      let anchorIdx = targetIdx;
      while (anchorIdx !== -1) {
        const anchorCandidate = visibleRows[anchorIdx];
        if (!anchorCandidate || anchorCandidate.depth <= draggedRow.depth) break;
        anchorIdx = visualParentIdx(anchorIdx);
      }
      const anchorRow = anchorIdx === -1 ? undefined : visibleRows[anchorIdx];
      if (
        !anchorRow ||
        anchorIdx === draggedIdx ||
        anchorRow.kind !== 'issue' ||
        anchorRow.depth !== draggedRow.depth ||
        visualParentIdx(anchorIdx) !== visualParentIdx(draggedIdx)
      ) {
        toast('Sub-issues can only be reordered within their parent');
        return;
      }

      const pid = draggedRow.projectId;
      const loaded = pid ? tasksByProjectIdRef.current.get(pid) : undefined;
      if (!loaded) return;

      const orderedProjTasks = applyCustomOrder(loaded.tasks, currentCustomOrder);
      const visibleProjIssueUuids = new Set(
        visibleRows
          .filter((r) => r.kind === 'issue' && parentRowPrefix(r.rowKey) === draggedProjPrefix)
          .map((r) => r.uuid),
      );
      const projOrder = reorderWithinHierarchy(
        orderedProjTasks,
        draggedRow.uuid,
        anchorRow.uuid,
        placeAfter,
        visibleProjIssueUuids,
      );
      if (!projOrder) {
        toast('Sub-issues can only be reordered within their parent');
        return;
      }

      const projUuidSet = new Set(loaded.tasks.map((t) => t.uuid));
      const finalOrder = spliceSiblingsIntoCustomOrder(currentCustomOrder, projOrder, projUuidSet);
      setCustomOrder(finalOrder);
      const key = scopeOrderKey(activeScopeRef.current);
      if (key) {
        try {
          localStorage.setItem(customOrderKey(key), JSON.stringify(finalOrder));
        } catch {
          // ignore storage errors
        }
      }
      return;
    }

    // Initiative or Project row reorder within the same visual parent & depth
    if (
      targetRow.kind === 'issue' ||
      targetRow.depth !== draggedRow.depth ||
      visualParentIdx(targetIdx) !== visualParentIdx(draggedIdx)
    ) {
      toast('Rows can only be reordered within the same level');
      return;
    }

    const draggedParentIdx = visualParentIdx(draggedIdx);
    const siblingUuids: string[] = [];
    for (let i = 0; i < visibleRows.length; i++) {
      const r = visibleRows[i];
      if (r && r.kind !== 'issue' && r.depth === draggedRow.depth && visualParentIdx(i) === draggedParentIdx) {
        if (!siblingUuids.includes(r.uuid)) siblingUuids.push(r.uuid);
      }
    }
    const siblingSet = new Set(siblingUuids);
    const merged = [...new Set([...currentCustomOrder.filter((u) => siblingSet.has(u)), ...siblingUuids])];
    const from = merged.indexOf(draggedRow.uuid);
    if (from !== -1) merged.splice(from, 1);
    const to = merged.indexOf(targetRow.uuid);
    if (to === -1) return;
    merged.splice(placeAfter ? to + 1 : to, 0, draggedRow.uuid);

    const finalOrder = spliceSiblingsIntoCustomOrder(currentCustomOrder, merged, siblingSet);
    setCustomOrder(finalOrder);
    const key = scopeOrderKey(activeScopeRef.current);
    if (key) {
      try {
        localStorage.setItem(customOrderKey(key), JSON.stringify(finalOrder));
      } catch {
        // ignore storage errors
      }
    }
  }, []);

  const pushUndoCommand = useCallback((command: UndoCommand) => {
    undoStackRef.current.push(command);
    if (undoStackRef.current.length > 20) undoStackRef.current.shift();
  }, []);

  const executeUndo = useCallback(async (targetId?: string): Promise<boolean> => {
    let command: UndoCommand | undefined;
    if (targetId) {
      const idx = undoStackRef.current.findIndex((c) => c.id === targetId);
      const cmd = idx === -1 ? undefined : undoStackRef.current[idx];
      if (!cmd) return false;
      const isSuperseded = undoStackRef.current.some((c, i) => i > idx && c.targetKey === cmd.targetKey);
      undoStackRef.current.splice(idx, 1);
      if (isSuperseded) return false;
      command = cmd;
    } else {
      command = undoStackRef.current.pop();
    }
    if (!command) return false;

    const originScopeKey = scopeKeyString(activeScopeRef.current);
    mutationEpochRef.current++;
    command.revertLocal();

    const revertPersist = command.revertPersist;
    if (revertPersist) {
      pendingMutations.current++;
      const runPersist = async (): Promise<boolean> => {
        try {
          await revertPersist();
          if (scopeKeyString(activeScopeRef.current) !== originScopeKey) return false;
          if (!targetId) {
            toastSuccess(`Undone: ${command.label}`);
          }
          return true;
        } catch (e) {
          if (e instanceof DebounceCancelled) return false;
          command.rollbackRevert?.();
          const msg = (e as Error).message || '';
          if (msg.includes('authentication expired')) {
            toastError('Linear session expired. Reconnecting...');
            onAuthErrorRef.current?.();
          } else {
            toastError(`Failed to undo ${command.label}: ${msg}`);
          }
          return false;
        } finally {
          pendingMutations.current--;
        }
      };

      undoQueueRef.current = undoQueueRef.current.then(runPersist, runPersist);
      return await (undoQueueRef.current as Promise<boolean>);
    } else {
      if (!targetId) {
        toastSuccess(`Undone: ${command.label}`);
      }
      return true;
    }
  }, []);

  const undo = useCallback((): Promise<boolean> => executeUndo(), [executeUndo]);

  const loadDirectory = useCallback(
    async (
      options: { silent?: boolean } = {},
    ): Promise<{
      initiatives: InitiativeNode[];
      projects: ProjectNode[];
    }> => {
      const token = linearTokenRef.current;
      if (!token) return { initiatives: [], projects: [] };
      const startEpoch = mutationEpochRef.current;
      const seq = ++directoryLoadSeqRef.current;

      const [initRes, projDirRes, statusRes] = await Promise.allSettled([
        fetchInitiatives(token),
        fetchProjectDirectory(token),
        fetchProjectStatuses(token),
      ]);

      // Check auth expiration errors
      for (const r of [initRes, projDirRes, statusRes]) {
        if (
          r.status === 'rejected' &&
          r.reason instanceof Error &&
          r.reason.message.includes('authentication expired')
        ) {
          if (!options.silent) toastError('Linear session expired. Reconnecting...');
          onAuthErrorRef.current?.();
          throw r.reason;
        }
      }

      if (directoryLoadSeqRef.current !== seq) {
        return {
          initiatives: [...initiativesByIdRef.current.values()],
          projects: [...projectsByIdRef.current.values()],
        };
      }

      if (options.silent && (pendingMutations.current > 0 || mutationEpochRef.current !== startEpoch)) {
        return {
          initiatives: [...initiativesByIdRef.current.values()],
          projects: [...projectsByIdRef.current.values()],
        };
      }

      const loadedInits = initRes.status === 'fulfilled' ? initRes.value : null;
      let loadedProjs: ProjectNode[] | null = null;

      if (projDirRes.status === 'fulfilled' && projDirRes.value.length > 0) {
        loadedProjs = projDirRes.value;
      } else if (
        (projDirRes.status === 'rejected' && (options.silent || projectsByIdRef.current.size > 0)) ||
        (options.silent && projectsByIdRef.current.size > 0)
      ) {
        // Preserve existing ProjectNode metadata on transient failures or silent refreshes
        loadedProjs = null;
      } else {
        // Fallback to lightweight fetchProjects (handles legacy mocks & restricted permissions)
        try {
          const legacy = await fetchProjects(token);
          loadedProjs = legacy.map((p) => ({
            id: p.id,
            name: p.name,
            description: '',
            url: '',
            startDate: null,
            startDateResolution: null,
            targetDate: null,
            targetDateResolution: null,
            status: 'Planned',
            statusId: '',
            statusType: 'unstarted',
            priorityVal: 0,
            priority: 'None',
            leadName: 'Unassigned',
            leadId: null,
            initiativeIds: [],
            milestones: [],
          }));
        } catch (e) {
          const msg = (e as Error).message;
          if (msg.includes('authentication expired')) {
            if (!options.silent) toastError('Linear session expired. Reconnecting...');
            onAuthErrorRef.current?.();
            throw e;
          }
          if (!options.silent) {
            toastError(`Failed to load projects: ${msg}`);
            throw e;
          }
        }
      }

      if (directoryLoadSeqRef.current !== seq) {
        return {
          initiatives: [...initiativesByIdRef.current.values()],
          projects: [...projectsByIdRef.current.values()],
        };
      }

      if (options.silent && (pendingMutations.current > 0 || mutationEpochRef.current !== startEpoch)) {
        return {
          initiatives: [...initiativesByIdRef.current.values()],
          projects: [...projectsByIdRef.current.values()],
        };
      }

      if (statusRes.status === 'fulfilled' && statusRes.value.length > 0) {
        setProjectStatuses(statusRes.value);
      }

      if (loadedInits !== null) {
        setInitiativesById(new Map(loadedInits.map((i) => [i.id, i])));
      }
      if (loadedProjs !== null) {
        setProjectsById((prev) => {
          const next = new Map<string, ProjectNode>();
          for (const p of loadedProjs) {
            const existing = prev.get(p.id);
            next.set(p.id, existing?.milestones.length ? { ...p, milestones: existing.milestones } : p);
          }
          return next;
        });
      }

      if (loadedInits !== null || loadedProjs !== null) {
        setLastSynced(new Date().toLocaleTimeString('en-US', { hour: '2-digit', minute: '2-digit' }));
      }

      return {
        initiatives: loadedInits ?? [...initiativesByIdRef.current.values()],
        projects: loadedProjs ?? [...projectsByIdRef.current.values()],
      };
    },
    [],
  );

  const loadMilestonesForProjects = useCallback(async (projectIds: string[], options: { force?: boolean } = {}) => {
    const token = linearTokenRef.current;
    if (!token || projectIds.length === 0) return;
    const uniqueIds = [...new Set(projectIds)];
    const targetIds = options.force
      ? uniqueIds
      : uniqueIds.filter((id) => !loadedMilestoneProjectIdsRef.current.has(id));
    if (targetIds.length === 0) return;
    const newlyAdded = targetIds.filter((id) => !loadedMilestoneProjectIdsRef.current.has(id));
    for (const id of newlyAdded) loadedMilestoneProjectIdsRef.current.add(id);
    const startEpoch = mutationEpochRef.current;

    try {
      const map = await fetchProjectMilestonesBatch(token, targetIds);
      if (pendingMutations.current > 0 || mutationEpochRef.current !== startEpoch) {
        for (const id of newlyAdded) loadedMilestoneProjectIdsRef.current.delete(id);
        return;
      }
      if (map.size === 0) return;
      setProjectsById((prev) => {
        const next = new Map(prev);
        let changed = false;
        for (const [pid, meta] of map.entries()) {
          const existing = next.get(pid);
          if (!existing) continue;
          next.set(pid, {
            ...existing,
            startDate: existing.startDate ?? meta.startDate,
            targetDate: existing.targetDate ?? meta.targetDate,
            milestones: meta.milestones,
          });
          changed = true;
        }
        return changed ? next : prev;
      });
    } catch (e) {
      // Allow retry on transient milestone fetch failure and forward auth expiry
      for (const id of newlyAdded) loadedMilestoneProjectIdsRef.current.delete(id);
      const msg = (e as Error).message || '';
      if (msg.includes('authentication expired')) {
        onAuthErrorRef.current?.();
      }
    }
  }, []);

  const loadProjectIssuesIntoCache = useCallback(
    async (
      projectId: string,
      options: { showSpinner?: boolean; silent?: boolean; force?: boolean; throwOnError?: boolean } = {},
    ): Promise<LoadedProjectTasks | null> => {
      const token = linearTokenRef.current;
      if (!token || !projectId) return null;

      const callerStartEpoch = mutationEpochRef.current;
      const originScopeKey = scopeKeyString(activeScopeRef.current);

      if (options.showSpinner) {
        spinnerCountRef.current++;
        setLoading(true);
        setError('');
      }

      let trackedLoadingFlag = false;
      const markLoadingFlag = () => {
        if (options.silent || trackedLoadingFlag) return;
        trackedLoadingFlag = true;
        if (!loadingProjectIdsRef.current.has(projectId)) {
          const refNext = new Set(loadingProjectIdsRef.current);
          refNext.add(projectId);
          loadingProjectIdsRef.current = refNext;
        }
        setLoadingProjectIds((prev) => {
          if (prev.has(projectId)) return prev;
          const next = new Set(prev);
          next.add(projectId);
          return next;
        });
      };

      const clearLoadingFlag = () => {
        if (!trackedLoadingFlag) return;
        trackedLoadingFlag = false;
        if (loadingProjectIdsRef.current.has(projectId)) {
          const refNext = new Set(loadingProjectIdsRef.current);
          refNext.delete(projectId);
          loadingProjectIdsRef.current = refNext;
        }
        setLoadingProjectIds((prev) => {
          if (!prev.has(projectId)) return prev;
          const next = new Set(prev);
          next.delete(projectId);
          return next;
        });
      };

      let inFlight = !options.force ? inFlightProjectFetchesRef.current.get(projectId) : undefined;
      let fetchSeq: number;
      if (!inFlight) {
        fetchSeq = (projectLoadSeqRef.current.get(projectId) ?? 0) + 1;
        projectLoadSeqRef.current.set(projectId, fetchSeq);
        const startEpoch = mutationEpochRef.current;
        const startedWithPending = pendingMutations.current > 0;
        const promise = fetchIssues(token, projectId).finally(() => {
          const current = inFlightProjectFetchesRef.current.get(projectId);
          if (current?.seq === fetchSeq) {
            inFlightProjectFetchesRef.current.delete(projectId);
          }
        });
        inFlight = { promise, seq: fetchSeq, startEpoch, startedWithPending };
        inFlightProjectFetchesRef.current.set(projectId, inFlight);
      } else {
        fetchSeq = inFlight.seq;
      }

      markLoadingFlag();

      try {
        const result = await inFlight.promise;
        if (projectLoadSeqRef.current.get(projectId) !== fetchSeq) return null;

        const hasCachedTasks = tasksByProjectIdRef.current.has(projectId);
        const mutationOccurred =
          pendingMutations.current > 0 ||
          inFlight.startedWithPending ||
          mutationEpochRef.current !== callerStartEpoch ||
          mutationEpochRef.current !== inFlight.startEpoch;

        // If this project is already cached, never overwrite optimistic/pending edits with stale server data.
        // For uncached projects (first load), still commit tasks so an unrelated edit never leaves the view blank.
        if (hasCachedTasks && mutationOccurred) return null;

        const loadedEntry: LoadedProjectTasks = {
          tasks: result.tasks,
          unscheduledTasks: result.unscheduledTasks,
          externalTasks: result.externalTasks,
          externalUnscheduledTasks: result.externalUnscheduledTasks,
          externalProjects: Array.isArray(result.externalProjects) ? result.externalProjects : [],
          fetchedAt: Date.now(),
        };

        setTasksByProjectId((prev) => {
          const next = new Map(prev);
          next.set(projectId, loadedEntry);
          return next;
        });

        if (!mutationOccurred) {
          loadedMilestoneProjectIdsRef.current.add(projectId);
          setProjectsById((prev) => {
            const existing = prev.get(projectId);
            const next = new Map(prev);
            const nextStartDate =
              result.projectStartDate !== undefined ? result.projectStartDate : (existing?.startDate ?? null);
            const nextTargetDate =
              result.projectTargetDate !== undefined ? result.projectTargetDate : (existing?.targetDate ?? null);
            next.set(projectId, {
              id: projectId,
              name: result.projectName || existing?.name || 'Project',
              description: existing?.description || '',
              url: existing?.url || '',
              startDate: nextStartDate,
              startDateResolution: nextStartDate === null ? null : (existing?.startDateResolution ?? null),
              targetDate: nextTargetDate,
              targetDateResolution: nextTargetDate === null ? null : (existing?.targetDateResolution ?? null),
              status: existing?.status || 'Planned',
              statusId: existing?.statusId || '',
              statusType: existing?.statusType || 'unstarted',
              priorityVal: existing?.priorityVal ?? 0,
              priority: existing?.priority || 'None',
              leadName: existing?.leadName || 'Unassigned',
              leadId: existing?.leadId ?? null,
              initiativeIds: existing?.initiativeIds ?? [],
              milestones: result.milestones,
              ...(existing?.completedAt ? { completedAt: existing.completedAt } : {}),
            });
            return next;
          });
        }

        if (activeScopeRef.current.kind === 'project' && activeScopeRef.current.id === projectId) {
          setError('');
        }
        setLastSynced(new Date().toLocaleTimeString('en-US', { hour: '2-digit', minute: '2-digit' }));

        if (!options.silent && Array.isArray(result.warnings) && result.warnings.length > 0) {
          for (const warning of result.warnings) {
            toast(warning, 'info');
          }
        }

        if (!options.silent) {
          const teamIds = [
            ...new Set([...result.tasks, ...result.unscheduledTasks].map((t) => t.teamId).filter(Boolean)),
          ].filter((tid) => options.force || !workflowStatesByTeamRef.current[tid]?.length);
          if (teamIds.length > 0) {
            const settled = await Promise.allSettled(
              teamIds.map(async (tid) => [tid, await fetchWorkflowStates(token, tid)] as const),
            );
            if (
              projectLoadSeqRef.current.get(projectId) === fetchSeq &&
              pendingMutations.current === 0 &&
              !inFlight.startedWithPending &&
              mutationEpochRef.current === callerStartEpoch &&
              mutationEpochRef.current === inFlight.startEpoch
            ) {
              const nextByTeam: Record<string, WorkflowState[]> = {};
              for (const item of settled) {
                if (item.status === 'fulfilled') {
                  const [tid, states] = item.value;
                  nextByTeam[tid] = states;
                }
              }
              if (Object.keys(nextByTeam).length > 0) {
                setWorkflowStatesByTeam((prev) => ({ ...prev, ...nextByTeam }));
              }
            }
          }
        }

        return loadedEntry;
      } catch (e) {
        if (options.throwOnError) throw e;
        const msg = (e as Error).message || '';
        if (options.silent) {
          if (msg.includes('authentication expired')) onAuthErrorRef.current?.();
          return null;
        }
        if (
          activeScopeRef.current.kind === 'project' &&
          activeScopeRef.current.id === projectId &&
          scopeKeyString(activeScopeRef.current) === originScopeKey &&
          !tasksByProjectIdRef.current.has(projectId)
        ) {
          setError(msg);
        }
        if (msg.includes('authentication expired')) {
          toastError('Linear session expired. Reconnecting...');
          onAuthErrorRef.current?.();
          return null;
        }
        toastError(`Failed to load issues: ${msg}`, () => void loadProjectIssuesIntoCache(projectId, options));
        return null;
      } finally {
        clearLoadingFlag();
        if (options.showSpinner) {
          spinnerCountRef.current = Math.max(0, spinnerCountRef.current - 1);
          if (spinnerCountRef.current === 0) setLoading(false);
        }
      }
    },
    [],
  );

  const loadScopeLinks = useCallback(async (scope: ActiveScope) => {
    const token = linearTokenRef.current;
    if (!token || scope.kind === 'workspace' || scope.kind === 'none' || !scope.id) {
      setLinearProjectUrl(null);
      setProjectExternalLinks([]);
      return;
    }
    const targetScopeKey = scopeKeyString(scope);
    try {
      const meta = await fetchEntityExternalLinks(token, { kind: scope.kind, id: scope.id });
      if (scopeKeyString(activeScopeRef.current) !== targetScopeKey) return;
      setLinearProjectUrl(meta.url);
      setProjectExternalLinks(meta.externalLinks);
    } catch (e) {
      if (scopeKeyString(activeScopeRef.current) !== targetScopeKey) return;
      console.warn('Failed to fetch Linear external links:', (e as Error).message);
      setLinearProjectUrl(null);
      setProjectExternalLinks([]);
    }
  }, []);

  const silentRefresh = useCallback(
    async (scope: ActiveScope) => {
      const token = linearTokenRef.current;
      if (!token) return;
      if (pendingMutations.current > 0) return;

      if (scope.kind === 'project') {
        if (!scope.id) return;
        await loadProjectIssuesIntoCache(scope.id, { silent: true });
        return;
      }

      try {
        const { initiatives: refreshedInits, projects: refreshedProjects } = await loadDirectory({ silent: true });
        if (pendingMutations.current > 0) return;
        // Refresh already-expanded project rows
        const expandedProjectIds = new Set<string>();
        for (const key of expandedRowKeysRef.current) {
          const pid = projectIdFromRowKey(key);
          if (pid) expandedProjectIds.add(pid);
        }
        // Refresh milestones for unexpanded direct projects (and unexpanded projects under expanded initiatives)
        const refreshedInitMap = new Map(refreshedInits.map((i) => [i.id, i]));
        const milestoneCandidateIds = new Set(directScopeProjectIds(scope, refreshedProjects, refreshedInitMap));
        for (const key of expandedRowKeysRef.current) {
          const initId = initiativeIdFromRowKey(key);
          if (initId) {
            for (const p of refreshedProjects) {
              if (p.initiativeIds.includes(initId)) milestoneCandidateIds.add(p.id);
            }
          }
        }
        const unexpandedDirectIds = [...milestoneCandidateIds].filter((pid) => !expandedProjectIds.has(pid));
        if (unexpandedDirectIds.length > 0) {
          await loadMilestonesForProjects(unexpandedDirectIds, { force: true });
        }
        for (const pid of expandedProjectIds) {
          if (pendingMutations.current > 0) return;
          await loadProjectIssuesIntoCache(pid, { silent: true });
        }
      } catch {
        // Handled inside loadDirectory / loadProjectIssuesIntoCache
      }
    },
    [loadDirectory, loadProjectIssuesIntoCache, loadMilestonesForProjects],
  );

  const selectScope = useCallback(
    (scope: ActiveScope, initiativePath?: string[]) => {
      const normalized: ActiveScope =
        scope.kind === 'workspace' || scope.kind === 'none'
          ? { kind: scope.kind, id: '' }
          : { kind: scope.kind, id: scope.id };

      hasResolvedInitialScopeRef.current = true;
      activeScopeRef.current = normalized;
      setActiveScope(normalized);
      setPreferredInitiativePath(initiativePath ?? []);
      setExpandedRowKeys(new Set());
      setLinearProjectUrl(null);
      setProjectExternalLinks([]);
      setAllowExternalEdits(false);
      setError('');
      const nextDayWidth = loadDayWidthForScope(normalized.kind);
      dayWidthRef.current = nextDayWidth;
      setDayWidthState(nextDayWidth);
      loadingAllScopeKeyRef.current = null;
      setLoadingAllProjects(false);
      saveSelectedScope(normalized);
      setFilters({
        assignee: '',
        status: '',
        search: '',
        dateFrom: '',
        dateTo: '',
        showCompleted: true,
      });
      undoStackRef.current = [];

      void loadScopeLinks(normalized);

      if (normalized.kind === 'project' && normalized.id) {
        const cached = tasksByProjectIdRef.current.get(normalized.id);
        if (!cached) {
          void loadProjectIssuesIntoCache(normalized.id, { showSpinner: true });
        } else {
          void loadProjectIssuesIntoCache(normalized.id, { showSpinner: false });
        }
      } else {
        // Load milestones for direct project children in this scope
        const directProjectIds = directScopeProjectIds(
          normalized,
          projectsByIdRef.current.values(),
          initiativesByIdRef.current,
        );
        void loadMilestonesForProjects(directProjectIds);
      }
    },
    [loadScopeLinks, loadProjectIssuesIntoCache, loadMilestonesForProjects],
  );

  const selectProject = useCallback(
    (id: string) => {
      selectScope({ kind: 'project', id });
    },
    [selectScope],
  );

  const toggleExpanded = useCallback(
    (rowKey: string) => {
      const currentlyExpanded = expandedRowKeysRef.current.has(rowKey);
      setExpandedRowKeys((prev) => {
        const next = new Set(prev);
        if (!next.delete(rowKey)) next.add(rowKey);
        return next;
      });

      if (!currentlyExpanded) {
        const pid = projectIdFromRowKey(rowKey);
        if (pid && !tasksByProjectIdRef.current.has(pid) && !loadingProjectIdsRef.current.has(pid)) {
          void loadProjectIssuesIntoCache(pid, { showSpinner: false });
        }
        const initId = initiativeIdFromRowKey(rowKey);
        if (initId) {
          const directProjIds = [...projectsByIdRef.current.values()]
            .filter((p) => p.initiativeIds.includes(initId))
            .map((p) => p.id);
          void loadMilestonesForProjects(directProjIds);
        }
      }
    },
    [loadProjectIssuesIntoCache, loadMilestonesForProjects],
  );

  const loadAllScopeProjects = useCallback(async () => {
    const ids = treeResult.unloadedProjectIds.filter((pid) => !tasksByProjectIdRef.current.has(pid));
    const originScopeKey = scopeKeyString(activeScopeRef.current);
    if (!linearTokenRef.current || ids.length === 0 || loadingAllScopeKeyRef.current === originScopeKey) return;
    loadingAllScopeKeyRef.current = originScopeKey;
    setLoadingAllProjects(true);
    try {
      for (let i = 0; i < ids.length; i += BATCH_LOAD_CONCURRENCY) {
        if (scopeKeyString(activeScopeRef.current) !== originScopeKey) break;
        const chunk = ids.slice(i, i + BATCH_LOAD_CONCURRENCY).filter((pid) => !tasksByProjectIdRef.current.has(pid));
        if (chunk.length === 0) continue;
        const settled = await Promise.allSettled(
          chunk.map((pid) => loadProjectIssuesIntoCache(pid, { showSpinner: false, throwOnError: true })),
        );
        if (scopeKeyString(activeScopeRef.current) !== originScopeKey) break;
        const rejected = settled.filter((r): r is PromiseRejectedResult => r.status === 'rejected');
        if (rejected.length > 0) {
          const authErr = rejected.find(
            (r) => r.reason instanceof Error && r.reason.message.includes('authentication expired'),
          );
          if (authErr) {
            toastError('Linear session expired. Reconnecting...');
            onAuthErrorRef.current?.();
          } else {
            const firstMsg = (rejected[0]?.reason as Error | undefined)?.message || 'Unknown error';
            toastError(`Failed to load project issues: ${firstMsg}`);
          }
          break;
        }
      }
    } finally {
      if (loadingAllScopeKeyRef.current === originScopeKey) {
        loadingAllScopeKeyRef.current = null;
        setLoadingAllProjects(false);
      }
    }
  }, [treeResult.unloadedProjectIds, loadProjectIssuesIntoCache]);

  const applyInitialScopeFromDirectory = useCallback(
    async (loadedInits: InitiativeNode[], loadedProjs: ProjectNode[], showSpinner: boolean): Promise<void> => {
      if (hasResolvedInitialScopeRef.current) return;
      if (!loadedInits.length && !loadedProjs.length) return;
      const searchStr = buildInitialSearchString(requestedScopeRef.current);
      const savedScope = loadSavedScope();
      let savedProjectId: string | null = null;
      try {
        savedProjectId = localStorage.getItem(SELECTED_PROJECT_STORAGE_KEY);
      } catch {
        // ignore
      }

      const resolved = resolveActiveScope(loadedInits, loadedProjs, searchStr, savedScope, savedProjectId);
      hasResolvedInitialScopeRef.current = true;
      activeScopeRef.current = resolved;
      setActiveScope(resolved);
      const initialDayWidth = loadDayWidthForScope(resolved.kind);
      dayWidthRef.current = initialDayWidth;
      setDayWidthState(initialDayWidth);
      saveSelectedScope(resolved);

      void loadScopeLinks(resolved);
      if (resolved.kind === 'project' && resolved.id) {
        await loadProjectIssuesIntoCache(resolved.id, { showSpinner });
      } else {
        const loadedInitMap = new Map(loadedInits.map((i) => [i.id, i]));
        const directProjectIds = directScopeProjectIds(resolved, loadedProjs, loadedInitMap);
        await loadMilestonesForProjects(directProjectIds);
      }
    },
    [loadScopeLinks, loadProjectIssuesIntoCache, loadMilestonesForProjects],
  );

  const refresh = useCallback(() => {
    const scope = activeScopeRef.current;
    const isUnresolvedInitial = isUnresolvedInitialScope(scope, initiativesByIdRef.current, projectsByIdRef.current);
    void loadScopeLinks(scope);
    if (scope.kind === 'project' && scope.id) {
      void loadProjectIssuesIntoCache(scope.id, { showSpinner: true, force: true });
      return;
    }
    spinnerCountRef.current++;
    setLoading(true);
    setError('');
    loadedMilestoneProjectIdsRef.current.clear();
    void loadDirectory()
      .then(async ({ initiatives: refreshedInits, projects: refreshedProjects }) => {
        if (isUnresolvedInitial) {
          await applyInitialScopeFromDirectory(refreshedInits, refreshedProjects, false);
          return;
        }
        const refreshedInitMap = new Map(refreshedInits.map((i) => [i.id, i]));
        const directProjectIds = directScopeProjectIds(scope, refreshedProjects, refreshedInitMap);
        void loadMilestonesForProjects(directProjectIds);
        const expandedProjectIds = new Set<string>();
        for (const key of expandedRowKeysRef.current) {
          const pid = projectIdFromRowKey(key);
          if (pid) expandedProjectIds.add(pid);
        }
        await Promise.allSettled(
          [...expandedProjectIds].map((pid) => loadProjectIssuesIntoCache(pid, { showSpinner: false, force: true })),
        );
      })
      .catch((e: unknown) => {
        setError((e as Error).message || 'Failed to refresh');
      })
      .finally(() => {
        spinnerCountRef.current = Math.max(0, spinnerCountRef.current - 1);
        if (spinnerCountRef.current === 0) setLoading(false);
      });
  }, [
    loadScopeLinks,
    loadProjectIssuesIntoCache,
    loadDirectory,
    loadMilestonesForProjects,
    applyInitialScopeFromDirectory,
  ]);

  /** Zoom is a single continuous px-per-day value; persisted per scope kind */
  const setDayWidth = useCallback((next: number | ((current: number) => number)) => {
    const kind = activeScopeRef.current.kind;
    const value = clampDayWidth(
      typeof next === 'function' ? next(dayWidthRef.current) : next,
      defaultDayWidthForScope(kind),
    );
    dayWidthRef.current = value;
    saveDayWidthForScope(kind, value);
    setDayWidthState(value);
  }, []);

  const zoomIn = useCallback(() => {
    setDayWidth((w) => zoomDayWidth(w, ZOOM_STEP));
  }, [setDayWidth]);
  const zoomOut = useCallback(() => {
    setDayWidth((w) => zoomDayWidth(w, 1 / ZOOM_STEP));
  }, [setDayWidth]);

  const timeScale = useMemo(() => deriveTimeScale(dayWidth), [dayWidth]);

  // Shared optimistic field-level mutation pipeline for Issues
  const mutateTaskField = useCallback(
    async ({
      taskUuid,
      debounceGroupKey,
      apply,
      fields,
      validate,
      persist,
      undoPersist,
      successMessage,
      undoLabel,
      failureMessage,
      promoteUnscheduled,
      onRetry,
    }: MutateTaskFieldParams): Promise<boolean> => {
      if (!linearTokenRef.current) return false;

      interface FoundTaskMatch {
        task: Task;
        location: 'tasks' | 'unscheduled' | 'external' | 'externalUnscheduled';
        projectId: string;
      }

      const findInCache = (
        pid: string,
        loaded: LoadedProjectTasks | undefined,
        includeExternal: boolean,
      ): FoundTaskMatch | null => {
        if (!loaded) return null;
        const tLocal = loaded.tasks.find((t) => t.uuid === taskUuid);
        if (tLocal) return { task: tLocal, location: 'tasks', projectId: pid };
        const tUnsched = loaded.unscheduledTasks.find((t) => t.uuid === taskUuid);
        if (tUnsched) return { task: tUnsched, location: 'unscheduled', projectId: pid };
        if (includeExternal) {
          const tExt = loaded.externalTasks.find((t) => t.uuid === taskUuid);
          if (tExt) return { task: tExt, location: 'external', projectId: pid };
          const tExtUnsched = loaded.externalUnscheduledTasks.find((t) => t.uuid === taskUuid);
          if (tExtUnsched) return { task: tExtUnsched, location: 'externalUnscheduled', projectId: pid };
        }
        return null;
      };

      let match: FoundTaskMatch | null = null;
      // 1. In project scope, check the active project's cache first (local, then external)
      if (activeScopeRef.current.kind === 'project' && activeScopeRef.current.id) {
        match = findInCache(
          activeScopeRef.current.id,
          tasksByProjectIdRef.current.get(activeScopeRef.current.id),
          true,
        );
      }

      // 2. Otherwise (or if not in active project), prefer local task caches over external caches across all loaded projects
      if (!match) {
        for (const [pid, loaded] of tasksByProjectIdRef.current.entries()) {
          match = findInCache(pid, loaded, false);
          if (match) break;
        }
      }
      if (!match) {
        for (const [pid, loaded] of tasksByProjectIdRef.current.entries()) {
          match = findInCache(pid, loaded, true);
          if (match) break;
        }
      }

      if (!match) return false;
      const foundTask = match.task;
      const foundLocation = match.location;

      const isExternal = foundLocation === 'external' || foundLocation === 'externalUnscheduled';
      if (isExternal && !allowExternalEdits) {
        toast('Unlock "Edit external" to modify cross-project issues', 'info');
        return false;
      }

      if (validate) {
        const valError = validate(foundTask);
        if (valError) {
          toastError(valError);
          return false;
        }
      }

      const currentSnapshot = fields(foundTask);
      const existingBase = debounceGroupKey ? pendingTaskBasesRef.current.get(debounceGroupKey) : undefined;
      const snapshot: FieldPatch<Task> = existingBase
        ? { ...currentSnapshot, ...existingBase.snapshot }
        : currentSnapshot;
      const baseTask: Task = existingBase ? mergePatch(foundTask, snapshot) : foundTask;
      const appliedTask = apply(foundTask);
      const appliedFields = fields(appliedTask);

      // Record per-cache unscheduled status before applying so rollback restores each cache accurately
      const promotedLocalPids = new Set<string>(existingBase?.promotedLocalPids);
      const promotedExternalPids = new Set<string>(existingBase?.promotedExternalPids);
      const originalTasksByPid = new Map<string, Task>(existingBase?.originalTasksByPid);
      if (promoteUnscheduled) {
        for (const [pid, loaded] of tasksByProjectIdRef.current.entries()) {
          const uLocal = loaded.unscheduledTasks.find((t) => t.uuid === taskUuid);
          if (uLocal) {
            promotedLocalPids.add(pid);
            if (!originalTasksByPid.has(pid)) originalTasksByPid.set(pid, uLocal);
          }
          const uExt = loaded.externalUnscheduledTasks.find((t) => t.uuid === taskUuid);
          if (uExt) {
            promotedExternalPids.add(pid);
            if (!originalTasksByPid.has(`${pid}:ext`)) originalTasksByPid.set(`${pid}:ext`, uExt);
          }
        }
      }

      const opToken = Symbol();
      if (debounceGroupKey) {
        pendingTaskBasesRef.current.set(debounceGroupKey, {
          snapshot,
          promotedLocalPids,
          promotedExternalPids,
          originalTasksByPid,
          token: opToken,
        });
      }

      const applyToCollection = () => {
        updateAllCachedTasks((loaded) => {
          const hasAny =
            loaded.tasks.some((t) => t.uuid === taskUuid) ||
            loaded.unscheduledTasks.some((t) => t.uuid === taskUuid) ||
            loaded.externalTasks.some((t) => t.uuid === taskUuid) ||
            loaded.externalUnscheduledTasks.some((t) => t.uuid === taskUuid);
          if (!hasAny) return loaded;

          let nextTasks = loaded.tasks.map((t) => (t.uuid === taskUuid ? mergePatch(t, appliedFields) : t));
          let nextUnscheduled = loaded.unscheduledTasks;
          const origUnscheduled = promoteUnscheduled
            ? loaded.unscheduledTasks.find((t) => t.uuid === taskUuid)
            : undefined;
          if (origUnscheduled) {
            const promoted = mergePatch(apply(origUnscheduled), { isUnscheduled: undefined });
            nextUnscheduled = loaded.unscheduledTasks.filter((t) => t.uuid !== taskUuid);
            if (!nextTasks.some((t) => t.uuid === taskUuid)) {
              nextTasks = [...nextTasks, promoted];
            }
          } else {
            nextUnscheduled = loaded.unscheduledTasks.map((t) =>
              t.uuid === taskUuid ? mergePatch(t, appliedFields) : t,
            );
          }

          let nextExtTasks = loaded.externalTasks.map((t) => (t.uuid === taskUuid ? mergePatch(t, appliedFields) : t));
          let nextExtUnscheduled = loaded.externalUnscheduledTasks;
          const origExt = promoteUnscheduled
            ? loaded.externalUnscheduledTasks.find((t) => t.uuid === taskUuid)
            : undefined;
          if (origExt) {
            const promotedExt = mergePatch(apply(origExt), { isUnscheduledExternal: undefined });
            nextExtUnscheduled = loaded.externalUnscheduledTasks.filter((t) => t.uuid !== taskUuid);
            if (!nextExtTasks.some((t) => t.uuid === taskUuid)) {
              nextExtTasks = [...nextExtTasks, promotedExt];
            }
          } else {
            nextExtUnscheduled = loaded.externalUnscheduledTasks.map((t) =>
              t.uuid === taskUuid ? mergePatch(t, appliedFields) : t,
            );
          }

          return {
            ...loaded,
            tasks: nextTasks,
            unscheduledTasks: nextUnscheduled,
            externalTasks: nextExtTasks,
            externalUnscheduledTasks: nextExtUnscheduled,
          };
        });
      };

      const revertCollection = () => {
        updateAllCachedTasks((loaded, pid) => {
          const hasAny =
            loaded.tasks.some((t) => t.uuid === taskUuid) ||
            loaded.unscheduledTasks.some((t) => t.uuid === taskUuid) ||
            loaded.externalTasks.some((t) => t.uuid === taskUuid) ||
            loaded.externalUnscheduledTasks.some((t) => t.uuid === taskUuid);
          if (!hasAny) return loaded;

          let nextTasks = loaded.tasks;
          let nextUnscheduled = loaded.unscheduledTasks;
          if (promotedLocalPids.has(pid) && loaded.tasks.some((t) => t.uuid === taskUuid)) {
            const orig = originalTasksByPid.get(pid) ?? foundTask;
            nextTasks = loaded.tasks.filter((t) => t.uuid !== taskUuid);
            nextUnscheduled = loaded.unscheduledTasks.some((t) => t.uuid === taskUuid)
              ? loaded.unscheduledTasks.map((t) => (t.uuid === taskUuid ? mergePatch(t, snapshot) : t))
              : [...loaded.unscheduledTasks, mergePatch(orig, snapshot)];
          } else {
            nextTasks = loaded.tasks.map((t) => (t.uuid === taskUuid ? mergePatch(t, snapshot) : t));
            nextUnscheduled = loaded.unscheduledTasks.map((t) => (t.uuid === taskUuid ? mergePatch(t, snapshot) : t));
          }

          let nextExtTasks = loaded.externalTasks;
          let nextExtUnscheduled = loaded.externalUnscheduledTasks;
          if (promotedExternalPids.has(pid) && loaded.externalTasks.some((t) => t.uuid === taskUuid)) {
            const origExt = originalTasksByPid.get(`${pid}:ext`) ?? foundTask;
            nextExtTasks = loaded.externalTasks.filter((t) => t.uuid !== taskUuid);
            nextExtUnscheduled = loaded.externalUnscheduledTasks.some((t) => t.uuid === taskUuid)
              ? loaded.externalUnscheduledTasks.map((t) => (t.uuid === taskUuid ? mergePatch(t, snapshot) : t))
              : [...loaded.externalUnscheduledTasks, { ...mergePatch(origExt, snapshot), isUnscheduledExternal: true }];
          } else {
            nextExtTasks = loaded.externalTasks.map((t) => (t.uuid === taskUuid ? mergePatch(t, snapshot) : t));
            nextExtUnscheduled = loaded.externalUnscheduledTasks.map((t) =>
              t.uuid === taskUuid ? mergePatch(t, snapshot) : t,
            );
          }

          return {
            ...loaded,
            tasks: nextTasks,
            unscheduledTasks: nextUnscheduled,
            externalTasks: nextExtTasks,
            externalUnscheduledTasks: nextExtUnscheduled,
          };
        });
      };

      mutationEpochRef.current++;
      applyToCollection();

      const originScopeKey = scopeKeyString(activeScopeRef.current);
      pendingMutations.current++;
      try {
        await persist();
        if (debounceGroupKey && pendingTaskBasesRef.current.get(debounceGroupKey)?.token === opToken) {
          pendingTaskBasesRef.current.delete(debounceGroupKey);
        }
        if (scopeKeyString(activeScopeRef.current) !== originScopeKey) return false;
        const undoId = nextUndoId();
        pushUndoCommand({
          id: undoId,
          targetKey: `task:${taskUuid}`,
          label: `${foundTask.id} ${undoLabel}`,
          revertLocal: revertCollection,
          revertPersist: undoPersist ? () => undoPersist(baseTask) : null,
          rollbackRevert: applyToCollection,
        });
        toast(successMessage, 'success', {
          label: 'Undo',
          onClick: () => {
            void executeUndo(undoId);
          },
        });
        return true;
      } catch (e) {
        if (e instanceof DebounceCancelled) return false;
        if (debounceGroupKey && pendingTaskBasesRef.current.get(debounceGroupKey)?.token === opToken) {
          pendingTaskBasesRef.current.delete(debounceGroupKey);
        }
        revertCollection();
        const msg = (e as Error).message || '';
        if (msg.includes('authentication expired')) {
          toastError('Linear session expired. Reconnecting...');
          onAuthErrorRef.current?.();
        } else {
          toastError(
            `${failureMessage}: ${msg}`,
            onRetry
              ? () => {
                  void onRetry();
                }
              : undefined,
          );
        }
        return false;
      } finally {
        pendingMutations.current--;
      }
    },
    [allowExternalEdits, updateAllCachedTasks, pushUndoCommand, executeUndo],
  );

  // Optimistic mutation pipeline for ProjectNode
  const mutateProjectField = useCallback(
    async ({
      projectId,
      debounceGroupKey,
      apply,
      fields,
      validate,
      persist,
      undoPersist,
      successMessage,
      undoLabel,
      failureMessage,
      onRetry,
    }: {
      projectId: string;
      debounceGroupKey?: string;
      apply: (proj: ProjectNode) => ProjectNode;
      fields: (proj: ProjectNode) => FieldPatch<ProjectNode>;
      validate?: (proj: ProjectNode) => string | null;
      persist: () => Promise<void>;
      undoPersist?: ((proj: ProjectNode, snapshot: FieldPatch<ProjectNode>) => Promise<void>) | null;
      successMessage: string;
      undoLabel: string;
      failureMessage: string;
      onRetry?: () => Promise<boolean>;
    }): Promise<boolean> => {
      if (!linearTokenRef.current) return false;
      const proj = projectsByIdRef.current.get(projectId);
      if (!proj) return false;
      if (validate) {
        const valError = validate(proj);
        if (valError) {
          toastError(valError);
          return false;
        }
      }

      const currentSnapshot = fields(proj);
      const existingBase = debounceGroupKey ? pendingProjectBasesRef.current.get(debounceGroupKey) : undefined;
      const snapshot: FieldPatch<ProjectNode> = existingBase
        ? { ...currentSnapshot, ...existingBase.snapshot }
        : currentSnapshot;
      const baseProj: ProjectNode = existingBase ? mergePatch(proj, snapshot) : proj;
      const applied = fields(apply(proj));

      const opToken = Symbol();
      if (debounceGroupKey) {
        pendingProjectBasesRef.current.set(debounceGroupKey, { snapshot, token: opToken });
      }

      const applyLocal = () => {
        setProjectsById((prev) => {
          const cur = prev.get(projectId);
          if (!cur) return prev;
          const next = new Map(prev);
          next.set(projectId, mergePatch(cur, applied));
          return next;
        });
      };

      const revertLocal = () => {
        setProjectsById((prev) => {
          const cur = prev.get(projectId);
          if (!cur) return prev;
          const next = new Map(prev);
          next.set(projectId, mergePatch(cur, snapshot));
          return next;
        });
      };

      mutationEpochRef.current++;
      applyLocal();
      const originScopeKey = scopeKeyString(activeScopeRef.current);
      pendingMutations.current++;
      try {
        await persist();
        if (debounceGroupKey && pendingProjectBasesRef.current.get(debounceGroupKey)?.token === opToken) {
          pendingProjectBasesRef.current.delete(debounceGroupKey);
        }
        if (scopeKeyString(activeScopeRef.current) !== originScopeKey) return false;
        const undoId = nextUndoId();
        pushUndoCommand({
          id: undoId,
          targetKey: `project:${projectId}`,
          label: `${proj.name} ${undoLabel}`,
          revertLocal,
          revertPersist: undoPersist ? () => undoPersist(baseProj, snapshot) : null,
          rollbackRevert: applyLocal,
        });
        toast(successMessage, 'success', {
          label: 'Undo',
          onClick: () => {
            void executeUndo(undoId);
          },
        });
        return true;
      } catch (e) {
        if (e instanceof DebounceCancelled) return false;
        if (debounceGroupKey && pendingProjectBasesRef.current.get(debounceGroupKey)?.token === opToken) {
          pendingProjectBasesRef.current.delete(debounceGroupKey);
        }
        revertLocal();
        const msg = (e as Error).message || '';
        if (msg.includes('authentication expired')) {
          toastError('Linear session expired. Reconnecting...');
          onAuthErrorRef.current?.();
        } else {
          toastError(
            `${failureMessage}: ${msg}`,
            onRetry
              ? () => {
                  void onRetry();
                }
              : undefined,
          );
        }
        return false;
      } finally {
        pendingMutations.current--;
      }
    },
    [pushUndoCommand, executeUndo],
  );

  // Optimistic mutation pipeline for InitiativeNode
  const mutateInitiativeField = useCallback(
    async ({
      initiativeId,
      debounceGroupKey,
      apply,
      fields,
      validate,
      persist,
      undoPersist,
      successMessage,
      undoLabel,
      failureMessage,
      onRetry,
    }: {
      initiativeId: string;
      debounceGroupKey?: string;
      apply: (init: InitiativeNode) => InitiativeNode;
      fields: (init: InitiativeNode) => FieldPatch<InitiativeNode>;
      validate?: (init: InitiativeNode) => string | null;
      persist: () => Promise<void>;
      undoPersist?: ((init: InitiativeNode, snapshot: FieldPatch<InitiativeNode>) => Promise<void>) | null;
      successMessage: string;
      undoLabel: string;
      failureMessage: string;
      onRetry?: () => Promise<boolean>;
    }): Promise<boolean> => {
      if (!linearTokenRef.current) return false;
      const init = initiativesByIdRef.current.get(initiativeId);
      if (!init) return false;
      if (validate) {
        const valError = validate(init);
        if (valError) {
          toastError(valError);
          return false;
        }
      }

      const currentSnapshot = fields(init);
      const existingBase = debounceGroupKey ? pendingInitiativeBasesRef.current.get(debounceGroupKey) : undefined;
      const snapshot: FieldPatch<InitiativeNode> = existingBase
        ? { ...currentSnapshot, ...existingBase.snapshot }
        : currentSnapshot;
      const baseInit: InitiativeNode = existingBase ? mergePatch(init, snapshot) : init;
      const applied = fields(apply(init));

      const opToken = Symbol();
      if (debounceGroupKey) {
        pendingInitiativeBasesRef.current.set(debounceGroupKey, { snapshot, token: opToken });
      }

      const applyLocal = () => {
        setInitiativesById((prev) => {
          const cur = prev.get(initiativeId);
          if (!cur) return prev;
          const next = new Map(prev);
          next.set(initiativeId, mergePatch(cur, applied));
          return next;
        });
      };

      const revertLocal = () => {
        setInitiativesById((prev) => {
          const cur = prev.get(initiativeId);
          if (!cur) return prev;
          const next = new Map(prev);
          next.set(initiativeId, mergePatch(cur, snapshot));
          return next;
        });
      };

      mutationEpochRef.current++;
      applyLocal();
      const originScopeKey = scopeKeyString(activeScopeRef.current);
      pendingMutations.current++;
      try {
        await persist();
        if (debounceGroupKey && pendingInitiativeBasesRef.current.get(debounceGroupKey)?.token === opToken) {
          pendingInitiativeBasesRef.current.delete(debounceGroupKey);
        }
        if (scopeKeyString(activeScopeRef.current) !== originScopeKey) return false;
        const undoId = nextUndoId();
        pushUndoCommand({
          id: undoId,
          targetKey: `initiative:${initiativeId}`,
          label: `${init.name} ${undoLabel}`,
          revertLocal,
          revertPersist: undoPersist ? () => undoPersist(baseInit, snapshot) : null,
          rollbackRevert: applyLocal,
        });
        toast(successMessage, 'success', {
          label: 'Undo',
          onClick: () => {
            void executeUndo(undoId);
          },
        });
        return true;
      } catch (e) {
        if (e instanceof DebounceCancelled) return false;
        if (debounceGroupKey && pendingInitiativeBasesRef.current.get(debounceGroupKey)?.token === opToken) {
          pendingInitiativeBasesRef.current.delete(debounceGroupKey);
        }
        revertLocal();
        const msg = (e as Error).message || '';
        if (msg.includes('authentication expired')) {
          toastError('Linear session expired. Reconnecting...');
          onAuthErrorRef.current?.();
        } else {
          toastError(
            `${failureMessage}: ${msg}`,
            onRetry
              ? () => {
                  void onRetry();
                }
              : undefined,
          );
        }
        return false;
      } finally {
        pendingMutations.current--;
      }
    },
    [pushUndoCommand, executeUndo],
  );

  // Issue schedule mutations (kept backwards-compatible)
  const reschedule = useCallback(
    async (taskUuid: string, newDueDate: string): Promise<boolean> =>
      mutateTaskField({
        taskUuid,
        debounceGroupKey: `task-due:${taskUuid}`,
        promoteUnscheduled: true,
        validate: (t) => (t.startDate && newDueDate < t.startDate ? 'Due date cannot be before start date' : null),
        apply: (t) => mergePatch(t, { due: newDueDate, isDueImplicit: undefined }),
        fields: (t) => ({ due: t.due, isDueImplicit: t.isDueImplicit }),
        persist: () => updateIssueDueDate(linearTokenRef.current, taskUuid, newDueDate),
        undoPersist: (task) => {
          const token = linearTokenRef.current;
          if (!token) return Promise.resolve();
          const prevDue = task.due && !task.isDueImplicit ? task.due : null;
          return updateIssueDueDate(token, taskUuid, prevDue);
        },
        successMessage: 'Due date updated',
        undoLabel: 'due date',
        failureMessage: 'Failed to update due date',
        onRetry: () => reschedule(taskUuid, newDueDate),
      }),
    [mutateTaskField],
  );

  const rescheduleStart = useCallback(
    async (taskUuid: string, newStartDate: string | null): Promise<boolean> =>
      mutateTaskField({
        taskUuid,
        debounceGroupKey: `task-start:${taskUuid}`,
        promoteUnscheduled: false,
        validate: (t) => (newStartDate && t.due && newStartDate > t.due ? 'Start date cannot be after due date' : null),
        apply: (t) => ({ ...t, startDate: newStartDate }),
        fields: (t) => ({ startDate: t.startDate }),
        persist: () => updateIssueStartDate(linearTokenRef.current, taskUuid, newStartDate),
        undoPersist: (task) => {
          const token = linearTokenRef.current;
          if (!token) return Promise.resolve();
          return updateIssueStartDate(token, taskUuid, task.startDate);
        },
        successMessage: newStartDate ? 'Start date updated' : 'Start date cleared',
        undoLabel: 'start date',
        failureMessage: 'Failed to update start date',
        onRetry: () => rescheduleStart(taskUuid, newStartDate),
      }),
    [mutateTaskField],
  );

  const rescheduleRange = useCallback(
    async (taskUuid: string, newDueDate: string, newStartDate: string | null): Promise<boolean> =>
      mutateTaskField({
        taskUuid,
        debounceGroupKey: `task-schedule:${taskUuid}`,
        promoteUnscheduled: true,
        validate: () => (newStartDate && newStartDate > newDueDate ? 'Start date cannot be after due date' : null),
        apply: (t) => mergePatch(t, { due: newDueDate, startDate: newStartDate, isDueImplicit: undefined }),
        fields: (t) => ({ due: t.due, startDate: t.startDate, isDueImplicit: t.isDueImplicit }),
        persist: () =>
          updateIssueSchedule(linearTokenRef.current, taskUuid, { dueDate: newDueDate, startDate: newStartDate }),
        undoPersist: (task) => {
          const token = linearTokenRef.current;
          if (!token) return Promise.resolve();
          const prevDue = task.isDueImplicit ? null : task.due || null;
          return updateIssueSchedule(token, taskUuid, { dueDate: prevDue, startDate: task.startDate });
        },
        successMessage: 'Schedule updated',
        undoLabel: 'schedule',
        failureMessage: 'Failed to update schedule',
        onRetry: () => rescheduleRange(taskUuid, newDueDate, newStartDate),
      }),
    [mutateTaskField],
  );

  // Unified schedule mutations for Issue / Project / Initiative rows
  const rescheduleNode = useCallback(
    async (row: Pick<GanttRowItem, 'kind' | 'uuid'>, newDueDate: string): Promise<boolean> => {
      if (row.kind === 'issue') return reschedule(row.uuid, newDueDate);
      if (row.kind === 'project') {
        return mutateProjectField({
          projectId: row.uuid,
          debounceGroupKey: `project:${row.uuid}`,
          validate: (p) => (p.startDate && newDueDate < p.startDate ? 'Target date cannot be before start date' : null),
          apply: (p) => ({ ...p, targetDate: newDueDate, targetDateResolution: null }),
          fields: (p) => ({ targetDate: p.targetDate, targetDateResolution: p.targetDateResolution }),
          persist: () =>
            updateProjectSchedule(linearTokenRef.current, row.uuid, {
              targetDate: newDueDate,
              targetDateResolution: null,
            }),
          undoPersist: (p, snap) =>
            updateProjectSchedule(linearTokenRef.current, row.uuid, {
              ...('startDate' in snap ? { startDate: p.startDate, startDateResolution: p.startDateResolution } : {}),
              targetDate: p.targetDate,
              targetDateResolution: p.targetDateResolution,
            }),
          successMessage: 'Target date updated',
          undoLabel: 'target date',
          failureMessage: 'Failed to update project target date',
          onRetry: () => rescheduleNode(row, newDueDate),
        });
      }
      return mutateInitiativeField({
        initiativeId: row.uuid,
        debounceGroupKey: `initiative:${row.uuid}`,
        validate: (i) => (i.startDate && newDueDate < i.startDate ? 'Target date cannot be before start date' : null),
        apply: (i) => ({ ...i, targetDate: newDueDate, targetDateResolution: null }),
        fields: (i) => ({ targetDate: i.targetDate, targetDateResolution: i.targetDateResolution }),
        persist: () =>
          updateInitiativeSchedule(linearTokenRef.current, row.uuid, {
            targetDate: newDueDate,
            targetDateResolution: null,
          }),
        undoPersist: (i, snap) =>
          updateInitiativeSchedule(linearTokenRef.current, row.uuid, {
            ...('startDate' in snap ? { startDate: i.startDate } : {}),
            targetDate: i.targetDate,
            targetDateResolution: i.targetDateResolution,
          }),
        successMessage: 'Target date updated',
        undoLabel: 'target date',
        failureMessage: 'Failed to update initiative target date',
        onRetry: () => rescheduleNode(row, newDueDate),
      });
    },
    [reschedule, mutateProjectField, mutateInitiativeField],
  );

  const rescheduleNodeStart = useCallback(
    async (row: Pick<GanttRowItem, 'kind' | 'uuid'>, newStartDate: string | null): Promise<boolean> => {
      if (row.kind === 'issue') return rescheduleStart(row.uuid, newStartDate);
      if (row.kind === 'project') {
        return mutateProjectField({
          projectId: row.uuid,
          debounceGroupKey: `project:${row.uuid}`,
          validate: (p) =>
            newStartDate && p.targetDate && newStartDate > p.targetDate
              ? 'Start date cannot be after target date'
              : null,
          apply: (p) => ({ ...p, startDate: newStartDate, startDateResolution: null }),
          fields: (p) => ({ startDate: p.startDate, startDateResolution: p.startDateResolution }),
          persist: () =>
            updateProjectSchedule(linearTokenRef.current, row.uuid, {
              startDate: newStartDate,
              startDateResolution: null,
            }),
          undoPersist: (p, snap) =>
            updateProjectSchedule(linearTokenRef.current, row.uuid, {
              startDate: p.startDate,
              startDateResolution: p.startDateResolution,
              ...('targetDate' in snap
                ? { targetDate: p.targetDate, targetDateResolution: p.targetDateResolution }
                : {}),
            }),
          successMessage: newStartDate ? 'Start date updated' : 'Start date cleared',
          undoLabel: 'start date',
          failureMessage: 'Failed to update project start date',
          onRetry: () => rescheduleNodeStart(row, newStartDate),
        });
      }
      return mutateInitiativeField({
        initiativeId: row.uuid,
        debounceGroupKey: `initiative:${row.uuid}`,
        validate: (i) =>
          newStartDate && i.targetDate && newStartDate > i.targetDate ? 'Start date cannot be after target date' : null,
        apply: (i) => ({ ...i, startDate: newStartDate }),
        fields: (i) => ({ startDate: i.startDate }),
        persist: () => updateInitiativeSchedule(linearTokenRef.current, row.uuid, { startDate: newStartDate }),
        undoPersist: (i, snap) =>
          updateInitiativeSchedule(linearTokenRef.current, row.uuid, {
            startDate: i.startDate,
            ...('targetDate' in snap ? { targetDate: i.targetDate, targetDateResolution: i.targetDateResolution } : {}),
          }),
        successMessage: newStartDate ? 'Start date updated' : 'Start date cleared',
        undoLabel: 'start date',
        failureMessage: 'Failed to update initiative start date',
        onRetry: () => rescheduleNodeStart(row, newStartDate),
      });
    },
    [rescheduleStart, mutateProjectField, mutateInitiativeField],
  );

  const rescheduleNodeRange = useCallback(
    async (
      row: Pick<GanttRowItem, 'kind' | 'uuid'>,
      newDueDate: string,
      newStartDate: string | null,
    ): Promise<boolean> => {
      if (row.kind === 'issue') return rescheduleRange(row.uuid, newDueDate, newStartDate);
      if (row.kind === 'project') {
        return mutateProjectField({
          projectId: row.uuid,
          debounceGroupKey: `project:${row.uuid}`,
          validate: () => (newStartDate && newStartDate > newDueDate ? 'Start date cannot be after target date' : null),
          apply: (p) => ({
            ...p,
            startDate: newStartDate,
            startDateResolution: null,
            targetDate: newDueDate,
            targetDateResolution: null,
          }),
          fields: (p) => ({
            startDate: p.startDate,
            startDateResolution: p.startDateResolution,
            targetDate: p.targetDate,
            targetDateResolution: p.targetDateResolution,
          }),
          persist: () =>
            updateProjectSchedule(linearTokenRef.current, row.uuid, {
              startDate: newStartDate,
              startDateResolution: null,
              targetDate: newDueDate,
              targetDateResolution: null,
            }),
          undoPersist: (p) =>
            updateProjectSchedule(linearTokenRef.current, row.uuid, {
              startDate: p.startDate,
              startDateResolution: p.startDateResolution,
              targetDate: p.targetDate,
              targetDateResolution: p.targetDateResolution,
            }),
          successMessage: 'Project schedule updated',
          undoLabel: 'schedule',
          failureMessage: 'Failed to update project schedule',
          onRetry: () => rescheduleNodeRange(row, newDueDate, newStartDate),
        });
      }
      return mutateInitiativeField({
        initiativeId: row.uuid,
        debounceGroupKey: `initiative:${row.uuid}`,
        validate: () => (newStartDate && newStartDate > newDueDate ? 'Start date cannot be after target date' : null),
        apply: (i) => ({
          ...i,
          startDate: newStartDate,
          targetDate: newDueDate,
          targetDateResolution: null,
        }),
        fields: (i) => ({
          startDate: i.startDate,
          targetDate: i.targetDate,
          targetDateResolution: i.targetDateResolution,
        }),
        persist: () =>
          updateInitiativeSchedule(linearTokenRef.current, row.uuid, {
            startDate: newStartDate,
            targetDate: newDueDate,
            targetDateResolution: null,
          }),
        undoPersist: (i) =>
          updateInitiativeSchedule(linearTokenRef.current, row.uuid, {
            startDate: i.startDate,
            targetDate: i.targetDate,
            targetDateResolution: i.targetDateResolution,
          }),
        successMessage: 'Initiative schedule updated',
        undoLabel: 'schedule',
        failureMessage: 'Failed to update initiative schedule',
        onRetry: () => rescheduleNodeRange(row, newDueDate, newStartDate),
      });
    },
    [rescheduleRange, mutateProjectField, mutateInitiativeField],
  );

  // Days Off snapping: snaps Issues only (never multi-month Projects or Initiatives)
  const snapTasksToDaysOff = useCallback(
    async (entries: DayOff[], added: DayOff): Promise<ScheduleSnap[]> => {
      const token = linearTokenRef.current;
      if (!token) return [];
      const currentTasks = tasksRef.current;
      const plan = planDayOffSnap(currentTasks, entries, added);
      if (plan.length === 0) return [];

      const planByUuid = new Map(plan.map((p) => [p.task.uuid, p]));
      const applySnap = (t: Task, p: ScheduleSnap): Task =>
        mergePatch(t, {
          ...(p.startDate ? { startDate: p.startDate } : {}),
          ...(p.due ? { due: p.due, isDueImplicit: undefined } : {}),
        });

      mutationEpochRef.current++;
      updateAllCachedTasks((loaded) => {
        const hasMatch =
          loaded.tasks.some((t) => planByUuid.has(t.uuid)) || loaded.externalTasks.some((t) => planByUuid.has(t.uuid));
        if (!hasMatch) return loaded;
        return {
          ...loaded,
          tasks: loaded.tasks.map((t) => {
            const snap = planByUuid.get(t.uuid);
            return snap ? applySnap(t, snap) : t;
          }),
          externalTasks: loaded.externalTasks.map((t) => {
            const snap = planByUuid.get(t.uuid);
            return snap ? applySnap(t, snap) : t;
          }),
        };
      });

      const originScopeKey = scopeKeyString(activeScopeRef.current);
      pendingMutations.current++;
      try {
        const results = await Promise.all(
          plan.map((p) =>
            saveScheduleSnap(
              p,
              (due) => updateIssueDueDate(linearTokenRef.current, p.task.uuid, due),
              (start) => updateIssueStartDate(linearTokenRef.current, p.task.uuid, start),
            ),
          ),
        );
        const saved = results.filter((r) => r.applied.due || r.applied.startDate).map((r) => r.applied);
        const failed = results.filter((r) => r.failed);

        if (failed.length > 0) {
          const failedByUuid = new Map(failed.map((r) => [r.applied.task.uuid, r.applied]));
          const revertFailed = (list: Task[]) =>
            list.map((t) => {
              const applied = failedByUuid.get(t.uuid);
              const snap = planByUuid.get(t.uuid);
              if (!applied || !snap) return t;
              const original = applied.task;
              return mergePatch(t, {
                ...(snap.startDate && !applied.startDate ? { startDate: original.startDate } : {}),
                ...(snap.due && !applied.due ? { due: original.due, isDueImplicit: original.isDueImplicit } : {}),
              });
            });
          updateAllCachedTasks((loaded) => ({
            ...loaded,
            tasks: revertFailed(loaded.tasks),
            externalTasks: revertFailed(loaded.externalTasks),
          }));
          toastError(
            `Could not fully move ${String(failed.length)} ${failed.length === 1 ? 'task' : 'tasks'} off ${added.label}`,
          );
        }
        if (scopeKeyString(activeScopeRef.current) !== originScopeKey) return [];
        if (saved.length === 0) return [];

        const undoId = nextUndoId();
        const savedByUuid = new Map(saved.map((p) => [p.task.uuid, p]));
        const revertSaved = (list: Task[]) =>
          list.map((t) => {
            const p = savedByUuid.get(t.uuid);
            if (!p) return t;
            const original = p.task;
            return mergePatch(t, {
              ...(p.startDate ? { startDate: original.startDate } : {}),
              ...(p.due ? { due: original.due, isDueImplicit: original.isDueImplicit } : {}),
            });
          });
        const applySaved = (list: Task[]) =>
          list.map((t) => {
            const p = savedByUuid.get(t.uuid);
            if (!p) return t;
            return mergePatch(t, {
              ...(p.startDate ? { startDate: p.startDate } : {}),
              ...(p.due ? { due: p.due, isDueImplicit: undefined } : {}),
            });
          });
        pushUndoCommand({
          id: undoId,
          targetKey: `snap:${added.label}`,
          label: `${String(saved.length)} ${saved.length === 1 ? 'task' : 'tasks'} moved off ${added.label}`,
          revertLocal: () => {
            updateAllCachedTasks((loaded) => ({
              ...loaded,
              tasks: revertSaved(loaded.tasks),
              externalTasks: revertSaved(loaded.externalTasks),
            }));
          },
          revertPersist: async () => {
            const activeToken = linearTokenRef.current;
            if (!activeToken) return;
            for (const p of saved) {
              if (p.due && p.startDate) {
                await updateIssueSchedule(activeToken, p.task.uuid, {
                  dueDate: p.task.due,
                  startDate: p.task.startDate,
                });
              } else if (p.startDate) {
                await updateIssueStartDate(activeToken, p.task.uuid, p.task.startDate);
              } else if (p.due) {
                await updateIssueDueDate(activeToken, p.task.uuid, p.task.due);
              }
            }
          },
          rollbackRevert: () => {
            updateAllCachedTasks((loaded) => ({
              ...loaded,
              tasks: applySaved(loaded.tasks),
              externalTasks: applySaved(loaded.externalTasks),
            }));
          },
        });
        toast(
          `${added.label} added: moved ${String(saved.length)} ${saved.length === 1 ? 'task' : 'tasks'} to the next workday`,
          'success',
          {
            label: 'Undo',
            onClick: () => {
              void executeUndo(undoId);
            },
          },
        );
        return saved;
      } finally {
        pendingMutations.current--;
      }
    },
    [updateAllCachedTasks, pushUndoCommand, executeUndo],
  );

  // Optimistic milestone move (works across primary and external projects)
  const updateMilestoneDate = useCallback(
    async (milestoneId: string, newTargetDate: string): Promise<boolean> => {
      const token = linearTokenRef.current;
      if (!token) return false;

      let ownerProjectId: string | null = null;
      let milestone: Milestone | undefined;
      for (const proj of projectsByIdRef.current.values()) {
        const m = proj.milestones.find((item) => item.id === milestoneId);
        if (m) {
          ownerProjectId = proj.id;
          milestone = m;
          break;
        }
      }
      if (!ownerProjectId || !milestone) {
        for (const loaded of tasksByProjectIdRef.current.values()) {
          for (const ep of loaded.externalProjects ?? []) {
            const m = ep.milestones.find((item) => item.id === milestoneId);
            if (m) {
              ownerProjectId = ep.id;
              milestone = m;
              break;
            }
          }
          if (ownerProjectId && milestone) break;
        }
      }
      if (!ownerProjectId || !milestone) return false;

      const scope = activeScopeRef.current;
      const isExternalMilestone =
        scope.kind === 'project' ? ownerProjectId !== scope.id : !memberProjectIdsRef.current.has(ownerProjectId);
      if (isExternalMilestone && !allowExternalEdits) {
        toast('Unlock "Edit external" to modify cross-project milestones', 'info');
        return false;
      }

      const resolvedOwnerProjectId = ownerProjectId;
      const existingBase = pendingMilestoneBasesRef.current.get(milestoneId);
      const prevTargetDate = existingBase ? existingBase.prevTargetDate : milestone.targetDate;
      const opToken = Symbol();
      pendingMilestoneBasesRef.current.set(milestoneId, { prevTargetDate, token: opToken });
      const setLocalMilestone = (targetDate: string | null) => {
        setProjectsById((prev) => {
          const cur = prev.get(resolvedOwnerProjectId);
          if (!cur || !cur.milestones.some((m) => m.id === milestoneId)) return prev;
          const next = new Map(prev);
          next.set(resolvedOwnerProjectId, {
            ...cur,
            milestones: cur.milestones.map((m) => (m.id === milestoneId ? { ...m, targetDate } : m)),
          });
          return next;
        });
        updateAllCachedTasks((loaded) => {
          const extProjs = loaded.externalProjects;
          if (!extProjs || !extProjs.some((ep) => ep.milestones.some((m) => m.id === milestoneId))) {
            return loaded;
          }
          return {
            ...loaded,
            externalProjects: extProjs.map((ep) =>
              ep.milestones.some((m) => m.id === milestoneId)
                ? {
                    ...ep,
                    milestones: ep.milestones.map((m) => (m.id === milestoneId ? { ...m, targetDate } : m)),
                  }
                : ep,
            ),
          };
        });
      };

      mutationEpochRef.current++;
      setLocalMilestone(newTargetDate);

      const originScopeKey = scopeKeyString(activeScopeRef.current);
      pendingMutations.current++;
      try {
        await updateMilestoneTargetDate(token, milestoneId, newTargetDate);
        if (pendingMilestoneBasesRef.current.get(milestoneId)?.token === opToken) {
          pendingMilestoneBasesRef.current.delete(milestoneId);
        }
        if (scopeKeyString(activeScopeRef.current) !== originScopeKey) return false;
        const undoId = nextUndoId();
        pushUndoCommand({
          id: undoId,
          targetKey: `milestone:${milestoneId}`,
          label: `${milestone.name} moved`,
          revertLocal: () => {
            setLocalMilestone(prevTargetDate);
          },
          revertPersist: () => updateMilestoneTargetDate(linearTokenRef.current, milestoneId, prevTargetDate),
          rollbackRevert: () => {
            setLocalMilestone(newTargetDate);
          },
        });
        toast(`${milestone.name} moved`, 'success', {
          label: 'Undo',
          onClick: () => {
            void executeUndo(undoId);
          },
        });
        return true;
      } catch (e) {
        if (e instanceof DebounceCancelled) return false;
        if (pendingMilestoneBasesRef.current.get(milestoneId)?.token === opToken) {
          pendingMilestoneBasesRef.current.delete(milestoneId);
        }
        setLocalMilestone(prevTargetDate);
        const msg = (e as Error).message || '';
        if (msg.includes('authentication expired')) {
          toastError('Linear session expired. Reconnecting...');
          onAuthErrorRef.current?.();
        } else {
          toastError(`Failed to move milestone: ${msg}`, () => {
            void updateMilestoneDate(milestoneId, newTargetDate);
          });
        }
        return false;
      } finally {
        pendingMutations.current--;
      }
    },
    [allowExternalEdits, updateAllCachedTasks, pushUndoCommand, executeUndo],
  );

  const editTaskField = useCallback(
    (params: {
      taskUuid: string;
      apply: (task: Task) => Task;
      fields: (task: Task) => FieldPatch<Task>;
      persist: () => Promise<void>;
      undoPersist: (() => Promise<void>) | null;
      successMessage: string;
      undoLabel: string;
      failureMessage: string;
    }): Promise<boolean> =>
      mutateTaskField({
        ...params,
        onRetry: () => editTaskField(params),
      }),
    [mutateTaskField],
  );

  const loadTeamWorkflowStates = useCallback(
    async (teamId: string): Promise<WorkflowState[]> => {
      const cached = teamId ? workflowStatesByTeam[teamId] : undefined;
      if (cached && cached.length > 0) return cached;
      const token = linearTokenRef.current;
      if (!teamId || !token) return workflowStates;
      const fetched = await fetchWorkflowStates(token, teamId);
      setWorkflowStatesByTeam((prev) => ({ ...prev, [teamId]: fetched }));
      return fetched;
    },
    [workflowStatesByTeam, workflowStates],
  );

  const loadAssignableUsers = useCallback(
    (teamId: string): Promise<AssignableUser[]> => fetchAssignableUsers(linearTokenRef.current, teamId),
    [],
  );

  const loadProjectStatusList = useCallback(async (): Promise<ProjectStatus[]> => {
    if (projectStatuses.length > 0) return projectStatuses;
    const token = linearTokenRef.current;
    if (!token) return [];
    const fetched = await fetchProjectStatuses(token);
    setProjectStatuses(fetched);
    return fetched;
  }, [projectStatuses]);

  const setTaskStatus = useCallback(
    async (taskUuid: string, nextState: WorkflowState): Promise<boolean> => {
      const task = allKnownTasksRef.current.find((t) => t.uuid === taskUuid);
      if (!task) return false;
      if (task.status === nextState.name && task.statusType === nextState.type) return false;
      const teamStates = (task.teamId && workflowStatesByTeam[task.teamId]) || workflowStates;
      const prevState = findWorkflowStateForTask(task, teamStates);
      const completedAtIso = new Date().toISOString();
      return editTaskField({
        taskUuid,
        apply: (t) => applyWorkflowStateToTask(t, nextState, completedAtIso),
        fields: (t) => ({ status: t.status, statusType: t.statusType, completedAt: t.completedAt }),
        persist: () => updateIssueState(linearTokenRef.current, taskUuid, nextState.id),
        undoPersist: prevState ? () => updateIssueState(linearTokenRef.current, taskUuid, prevState.id) : null,
        successMessage: `Status → ${nextState.name}`,
        undoLabel: 'status',
        failureMessage: 'Failed to update status',
      });
    },
    [workflowStatesByTeam, workflowStates, editTaskField],
  );

  const setTaskAssignee = useCallback(
    async (taskUuid: string, user: AssignableUser | null): Promise<boolean> => {
      const task = allKnownTasksRef.current.find((t) => t.uuid === taskUuid);
      if (!task) return false;
      const nextId = user?.id ?? null;
      if ((task.assigneeId ?? null) === nextId && (nextId !== null || task.assignee === 'Unassigned')) return false;
      const prevId = task.assigneeId ?? null;
      return editTaskField({
        taskUuid,
        apply: (t) => ({ ...t, assignee: user?.name ?? 'Unassigned', assigneeId: nextId }),
        fields: (t) => ({ assignee: t.assignee, assigneeId: t.assigneeId }),
        persist: () => updateIssueAssignee(linearTokenRef.current, taskUuid, nextId),
        undoPersist: () => updateIssueAssignee(linearTokenRef.current, taskUuid, prevId),
        successMessage: user ? `Assigned to ${user.name}` : 'Unassigned',
        undoLabel: 'assignee',
        failureMessage: 'Failed to update assignee',
      });
    },
    [editTaskField],
  );

  const renameTask = useCallback(
    async (taskUuid: string, title: string): Promise<boolean> => {
      const task = allKnownTasksRef.current.find((t) => t.uuid === taskUuid);
      const nextTitle = title.trim();
      if (!task || !nextTitle || nextTitle === task.title) return false;
      const prevTitle = task.title;
      return editTaskField({
        taskUuid,
        apply: (t) => ({ ...t, title: nextTitle }),
        fields: (t) => ({ title: t.title }),
        persist: () => updateIssueTitle(linearTokenRef.current, taskUuid, nextTitle),
        undoPersist: () => updateIssueTitle(linearTokenRef.current, taskUuid, prevTitle),
        successMessage: `Renamed ${task.id}`,
        undoLabel: 'title',
        failureMessage: 'Failed to rename issue',
      });
    },
    [editTaskField],
  );

  const setTaskPriority = useCallback(
    async (taskUuid: string, priorityVal: number): Promise<boolean> => {
      const task = allKnownTasksRef.current.find((t) => t.uuid === taskUuid);
      if (!task || task.priorityVal === priorityVal) return false;
      const nextLabel = PRIORITY_MAP[priorityVal] || 'None';
      const prevVal = task.priorityVal;
      return editTaskField({
        taskUuid,
        apply: (t) => ({ ...t, priorityVal, priority: nextLabel }),
        fields: (t) => ({ priorityVal: t.priorityVal, priority: t.priority }),
        persist: () => updateIssuePriority(linearTokenRef.current, taskUuid, priorityVal),
        undoPersist: () => updateIssuePriority(linearTokenRef.current, taskUuid, prevVal),
        successMessage: `Priority → ${nextLabel}`,
        undoLabel: 'priority',
        failureMessage: 'Failed to update priority',
      });
    },
    [editTaskField],
  );

  const setProjectStatus = useCallback(
    async (projectId: string, nextStatus: ProjectStatus): Promise<boolean> => {
      const proj = projectsByIdRef.current.get(projectId);
      if (!proj || proj.statusId === nextStatus.id) return false;
      const nextType = normalizeProjectStatusType(nextStatus.type);
      const completedAt = nextType === 'completed' ? proj.completedAt || new Date().toISOString() : undefined;
      return mutateProjectField({
        projectId,
        apply: (p) =>
          mergePatch(p, { status: nextStatus.name, statusId: nextStatus.id, statusType: nextType, completedAt }),
        fields: (p) => ({
          status: p.status,
          statusId: p.statusId,
          statusType: p.statusType,
          completedAt: p.completedAt,
        }),
        persist: () => updateProjectStatus(linearTokenRef.current, projectId, nextStatus.id),
        undoPersist: proj.statusId ? () => updateProjectStatus(linearTokenRef.current, projectId, proj.statusId) : null,
        successMessage: `Status → ${nextStatus.name}`,
        undoLabel: 'status',
        failureMessage: 'Failed to update project status',
        onRetry: () => setProjectStatus(projectId, nextStatus),
      });
    },
    [mutateProjectField],
  );

  const setProjectLead = useCallback(
    async (projectId: string, user: AssignableUser | null): Promise<boolean> => {
      const proj = projectsByIdRef.current.get(projectId);
      if (!proj) return false;
      const nextId = user?.id ?? null;
      if ((proj.leadId ?? null) === nextId && (nextId !== null || proj.leadName === 'Unassigned')) return false;
      return mutateProjectField({
        projectId,
        apply: (p) => ({ ...p, leadName: user?.name ?? 'Unassigned', leadId: nextId }),
        fields: (p) => ({ leadName: p.leadName, leadId: p.leadId }),
        persist: () => updateProjectLead(linearTokenRef.current, projectId, nextId),
        undoPersist: () => updateProjectLead(linearTokenRef.current, projectId, proj.leadId),
        successMessage: user ? `Lead → ${user.name}` : 'Unassigned lead',
        undoLabel: 'lead',
        failureMessage: 'Failed to update project lead',
        onRetry: () => setProjectLead(projectId, user),
      });
    },
    [mutateProjectField],
  );

  const renameProject = useCallback(
    async (projectId: string, name: string): Promise<boolean> => {
      const proj = projectsByIdRef.current.get(projectId);
      const nextName = name.trim();
      if (!proj || !nextName || nextName === proj.name) return false;
      return mutateProjectField({
        projectId,
        apply: (p) => ({ ...p, name: nextName }),
        fields: (p) => ({ name: p.name }),
        persist: () => updateProjectTitle(linearTokenRef.current, projectId, nextName),
        undoPersist: () => updateProjectTitle(linearTokenRef.current, projectId, proj.name),
        successMessage: `Renamed ${proj.name}`,
        undoLabel: 'title',
        failureMessage: 'Failed to rename project',
        onRetry: () => renameProject(projectId, nextName),
      });
    },
    [mutateProjectField],
  );

  const setProjectPriority = useCallback(
    async (projectId: string, priorityVal: number): Promise<boolean> => {
      const proj = projectsByIdRef.current.get(projectId);
      if (!proj || proj.priorityVal === priorityVal) return false;
      const nextLabel = PRIORITY_MAP[priorityVal] || 'None';
      return mutateProjectField({
        projectId,
        apply: (p) => ({ ...p, priorityVal, priority: nextLabel }),
        fields: (p) => ({ priorityVal: p.priorityVal, priority: p.priority }),
        persist: () => updateProjectPriority(linearTokenRef.current, projectId, priorityVal),
        undoPersist: () => updateProjectPriority(linearTokenRef.current, projectId, proj.priorityVal),
        successMessage: `Priority → ${nextLabel}`,
        undoLabel: 'priority',
        failureMessage: 'Failed to update project priority',
        onRetry: () => setProjectPriority(projectId, priorityVal),
      });
    },
    [mutateProjectField],
  );

  const setInitiativeStatus = useCallback(
    async (initiativeId: string, nextStatus: InitiativeStatus): Promise<boolean> => {
      const init = initiativesByIdRef.current.get(initiativeId);
      if (!init || init.status === nextStatus) return false;
      const nextType = normalizeInitiativeStatusType(nextStatus);
      const completedAt = nextType === 'completed' ? init.completedAt || new Date().toISOString() : undefined;
      return mutateInitiativeField({
        initiativeId,
        apply: (i) => mergePatch(i, { status: nextStatus, statusType: nextType, completedAt }),
        fields: (i) => ({ status: i.status, statusType: i.statusType, completedAt: i.completedAt }),
        persist: () => updateInitiativeStatus(linearTokenRef.current, initiativeId, nextStatus),
        undoPersist: () => updateInitiativeStatus(linearTokenRef.current, initiativeId, init.status),
        successMessage: `Status → ${nextStatus}`,
        undoLabel: 'status',
        failureMessage: 'Failed to update initiative status',
        onRetry: () => setInitiativeStatus(initiativeId, nextStatus),
      });
    },
    [mutateInitiativeField],
  );

  const setInitiativeOwner = useCallback(
    async (initiativeId: string, user: AssignableUser | null): Promise<boolean> => {
      const init = initiativesByIdRef.current.get(initiativeId);
      if (!init) return false;
      const nextId = user?.id ?? null;
      if ((init.ownerId ?? null) === nextId && (nextId !== null || init.ownerName === 'Unassigned')) return false;
      return mutateInitiativeField({
        initiativeId,
        apply: (i) => ({ ...i, ownerName: user?.name ?? 'Unassigned', ownerId: nextId }),
        fields: (i) => ({ ownerName: i.ownerName, ownerId: i.ownerId }),
        persist: () => updateInitiativeOwner(linearTokenRef.current, initiativeId, nextId),
        undoPersist: () => updateInitiativeOwner(linearTokenRef.current, initiativeId, init.ownerId),
        successMessage: user ? `Owner → ${user.name}` : 'Unassigned owner',
        undoLabel: 'owner',
        failureMessage: 'Failed to update initiative owner',
        onRetry: () => setInitiativeOwner(initiativeId, user),
      });
    },
    [mutateInitiativeField],
  );

  const renameInitiative = useCallback(
    async (initiativeId: string, name: string): Promise<boolean> => {
      const init = initiativesByIdRef.current.get(initiativeId);
      const nextName = name.trim();
      if (!init || !nextName || nextName === init.name) return false;
      return mutateInitiativeField({
        initiativeId,
        apply: (i) => ({ ...i, name: nextName }),
        fields: (i) => ({ name: i.name }),
        persist: () => updateInitiativeTitle(linearTokenRef.current, initiativeId, nextName),
        undoPersist: () => updateInitiativeTitle(linearTokenRef.current, initiativeId, init.name),
        successMessage: `Renamed ${init.name}`,
        undoLabel: 'title',
        failureMessage: 'Failed to rename initiative',
        onRetry: () => renameInitiative(initiativeId, nextName),
      });
    },
    [mutateInitiativeField],
  );

  const setInitiativePriority = useCallback(
    async (initiativeId: string, priorityVal: number): Promise<boolean> => {
      const init = initiativesByIdRef.current.get(initiativeId);
      if (!init || init.priorityVal === priorityVal) return false;
      const nextLabel = PRIORITY_MAP[priorityVal] || 'None';
      return mutateInitiativeField({
        initiativeId,
        apply: (i) => ({ ...i, priorityVal, priority: nextLabel }),
        fields: (i) => ({ priorityVal: i.priorityVal, priority: i.priority }),
        persist: () => updateInitiativePriority(linearTokenRef.current, initiativeId, priorityVal),
        undoPersist: () => updateInitiativePriority(linearTokenRef.current, initiativeId, init.priorityVal),
        successMessage: `Priority → ${nextLabel}`,
        undoLabel: 'priority',
        failureMessage: 'Failed to update initiative priority',
        onRetry: () => setInitiativePriority(initiativeId, priorityVal),
      });
    },
    [mutateInitiativeField],
  );

  // Create / remove / batch-create issue relations
  const createRelation = useCallback(
    async (sourceTaskId: string, targetTaskId: string) => {
      if (!linearTokenRef.current) return;

      const knownTasks = allKnownTasksRef.current;
      const sourceTask = knownTasks.find((t) => t.id === sourceTaskId);
      const targetTask = knownTasks.find((t) => t.id === targetTaskId);
      if (!sourceTask || !targetTask) return;

      if (sourceTask.blocks.includes(targetTaskId)) {
        toast(`${sourceTaskId} already blocks ${targetTaskId}`, 'info');
        return;
      }

      if (wouldCreateDependencyCycle(knownTasks, sourceTaskId, targetTaskId)) {
        toastError(`Cannot create circular dependency: ${sourceTaskId} blocking ${targetTaskId} would create a cycle`);
        return;
      }

      const sourceWasExternal = Boolean(sourceTask.isExternal);
      const targetWasExternal = Boolean(targetTask.isExternal);

      const applyAdd = (prev: Task[]) =>
        prev.map((t) => {
          if (t.id === sourceTaskId) return { ...t, blocks: [...new Set([...t.blocks, targetTaskId])] };
          if (t.id === targetTaskId) return { ...t, blockedBy: [...new Set([...t.blockedBy, sourceTaskId])] };
          return t;
        });

      const applyRemove = (prev: Task[]) =>
        prev.map((t) => {
          if (t.id === sourceTaskId) return { ...t, blocks: t.blocks.filter((id) => id !== targetTaskId) };
          if (t.id === targetTaskId) return { ...t, blockedBy: t.blockedBy.filter((id) => id !== sourceTaskId) };
          return t;
        });

      const applyAddLocal = () => {
        updateAllCachedTasks((loaded) => {
          const hasLocalSource =
            loaded.tasks.some((t) => t.id === sourceTaskId) ||
            loaded.unscheduledTasks.some((t) => t.id === sourceTaskId);
          const hasLocalTarget =
            loaded.tasks.some((t) => t.id === targetTaskId) ||
            loaded.unscheduledTasks.some((t) => t.id === targetTaskId);
          const nextTasks = applyAdd(loaded.tasks);
          const nextUnsched = applyAdd(loaded.unscheduledTasks);

          let nextExt = applyAdd(loaded.externalTasks);
          const extUuids = new Set(nextExt.map((t) => t.uuid));
          const toAddExt: Task[] = [];
          if (
            sourceWasExternal &&
            hasLocalTarget &&
            !hasLocalSource &&
            !sourceTask.isUnscheduledExternal &&
            !extUuids.has(sourceTask.uuid)
          ) {
            toAddExt.push(sourceTask);
          }
          if (
            targetWasExternal &&
            hasLocalSource &&
            !hasLocalTarget &&
            !targetTask.isUnscheduledExternal &&
            !extUuids.has(targetTask.uuid)
          ) {
            toAddExt.push(targetTask);
          }
          if (toAddExt.length > 0) nextExt = applyAdd([...nextExt, ...toAddExt]);

          let nextExtUnsched = applyAdd(loaded.externalUnscheduledTasks);
          const extUnschedUuids = new Set(nextExtUnsched.map((t) => t.uuid));
          const toAddExtU: Task[] = [];
          if (
            sourceWasExternal &&
            hasLocalTarget &&
            !hasLocalSource &&
            sourceTask.isUnscheduledExternal &&
            !extUnschedUuids.has(sourceTask.uuid)
          ) {
            toAddExtU.push(sourceTask);
          }
          if (
            targetWasExternal &&
            hasLocalSource &&
            !hasLocalTarget &&
            targetTask.isUnscheduledExternal &&
            !extUnschedUuids.has(targetTask.uuid)
          ) {
            toAddExtU.push(targetTask);
          }
          if (toAddExtU.length > 0) nextExtUnsched = applyAdd([...nextExtUnsched, ...toAddExtU]);

          return {
            ...loaded,
            tasks: nextTasks,
            unscheduledTasks: nextUnsched,
            externalTasks: nextExt,
            externalUnscheduledTasks: nextExtUnsched,
          };
        });
      };

      const applyRemoveLocal = () => {
        updateAllCachedTasks((loaded) => {
          const nextTasks = applyRemove(loaded.tasks);
          const nextUnsched = applyRemove(loaded.unscheduledTasks);
          const updatedLocals = [...nextTasks, ...nextUnsched];
          return {
            ...loaded,
            tasks: nextTasks,
            unscheduledTasks: nextUnsched,
            externalTasks: pruneUnlinkedExternalTasks(applyRemove(loaded.externalTasks), updatedLocals),
            externalUnscheduledTasks: pruneUnlinkedExternalTasks(
              applyRemove(loaded.externalUnscheduledTasks),
              updatedLocals,
            ),
          };
        });
      };

      mutationEpochRef.current++;
      updateAllCachedTasks((loaded) => ({
        ...loaded,
        tasks: applyAdd(loaded.tasks),
        unscheduledTasks: applyAdd(loaded.unscheduledTasks),
        externalTasks: applyAdd(loaded.externalTasks),
        externalUnscheduledTasks: applyAdd(loaded.externalUnscheduledTasks),
      }));

      const originScopeKey = scopeKeyString(activeScopeRef.current);
      pendingMutations.current++;
      try {
        await createIssueRelation(linearTokenRef.current, sourceTask.uuid, targetTask.uuid);
        if (scopeKeyString(activeScopeRef.current) !== originScopeKey) return;
        const undoId = nextUndoId();
        pushUndoCommand({
          id: undoId,
          targetKey: `relation:${sourceTaskId}:${targetTaskId}`,
          label: `${sourceTaskId} blocks ${targetTaskId}`,
          revertLocal: applyRemoveLocal,
          revertPersist: () => removeIssueRelation(linearTokenRef.current, sourceTask.uuid, targetTask.uuid),
          rollbackRevert: applyAddLocal,
        });
        const hiddenSuffix =
          !showExternalRef.current && (sourceTask.isExternal || targetTask.isExternal)
            ? ' (cross-project rows hidden)'
            : '';
        toast(`${sourceTaskId} now blocks ${targetTaskId}${hiddenSuffix}`, 'success', {
          label: 'Undo',
          onClick: () => void executeUndo(undoId),
        });
      } catch (e) {
        applyRemoveLocal();
        const msg = (e as Error).message || '';
        if (msg.includes('authentication expired')) {
          toastError('Linear session expired. Reconnecting...');
          onAuthErrorRef.current?.();
        } else {
          toastError(`Failed to create relation: ${msg}`);
        }
      } finally {
        pendingMutations.current--;
      }
    },
    [updateAllCachedTasks, pushUndoCommand, executeUndo],
  );

  const removeRelation = useCallback(
    async (sourceTaskId: string, targetTaskId: string) => {
      if (!linearTokenRef.current) return;

      const knownTasks = allKnownTasksRef.current;
      const sourceTask = knownTasks.find((t) => t.id === sourceTaskId);
      const targetTask = knownTasks.find((t) => t.id === targetTaskId);
      if (!sourceTask || !targetTask) return;

      const sourceWasExternal = sourceTask.isExternal;
      const targetWasExternal = targetTask.isExternal;

      const applyRemove = (prev: Task[]) =>
        prev.map((t) => {
          if (t.id === sourceTaskId) return { ...t, blocks: t.blocks.filter((id) => id !== targetTaskId) };
          if (t.id === targetTaskId) return { ...t, blockedBy: t.blockedBy.filter((id) => id !== sourceTaskId) };
          return t;
        });

      const applyAdd = (prev: Task[]) =>
        prev.map((t) => {
          if (t.id === sourceTaskId) return { ...t, blocks: [...new Set([...t.blocks, targetTaskId])] };
          if (t.id === targetTaskId) return { ...t, blockedBy: [...new Set([...t.blockedBy, sourceTaskId])] };
          return t;
        });

      const applyRemoveLocal = () => {
        updateAllCachedTasks((loaded) => {
          const nextTasks = applyRemove(loaded.tasks);
          const nextUnsched = applyRemove(loaded.unscheduledTasks);
          const updatedLocals = [...nextTasks, ...nextUnsched];
          return {
            ...loaded,
            tasks: nextTasks,
            unscheduledTasks: nextUnsched,
            externalTasks: pruneUnlinkedExternalTasks(applyRemove(loaded.externalTasks), updatedLocals),
            externalUnscheduledTasks: pruneUnlinkedExternalTasks(
              applyRemove(loaded.externalUnscheduledTasks),
              updatedLocals,
            ),
          };
        });
      };

      const applyAddLocal = () => {
        updateAllCachedTasks((loaded) => {
          const hasLocalSource =
            loaded.tasks.some((t) => t.id === sourceTaskId) ||
            loaded.unscheduledTasks.some((t) => t.id === sourceTaskId);
          const hasLocalTarget =
            loaded.tasks.some((t) => t.id === targetTaskId) ||
            loaded.unscheduledTasks.some((t) => t.id === targetTaskId);

          let nextExt = applyAdd(loaded.externalTasks);
          const extUuids = new Set(nextExt.map((t) => t.uuid));
          const toAddExt: Task[] = [];
          if (
            sourceWasExternal &&
            hasLocalTarget &&
            !hasLocalSource &&
            !sourceTask.isUnscheduledExternal &&
            !extUuids.has(sourceTask.uuid)
          ) {
            toAddExt.push(sourceTask);
          }
          if (
            targetWasExternal &&
            hasLocalSource &&
            !hasLocalTarget &&
            !targetTask.isUnscheduledExternal &&
            !extUuids.has(targetTask.uuid)
          ) {
            toAddExt.push(targetTask);
          }
          if (toAddExt.length > 0) nextExt = applyAdd([...nextExt, ...toAddExt]);

          let nextExtUnsched = applyAdd(loaded.externalUnscheduledTasks);
          const extUnschedUuids = new Set(nextExtUnsched.map((t) => t.uuid));
          const toAddExtU: Task[] = [];
          if (
            sourceWasExternal &&
            hasLocalTarget &&
            !hasLocalSource &&
            sourceTask.isUnscheduledExternal &&
            !extUnschedUuids.has(sourceTask.uuid)
          ) {
            toAddExtU.push(sourceTask);
          }
          if (
            targetWasExternal &&
            hasLocalSource &&
            !hasLocalTarget &&
            targetTask.isUnscheduledExternal &&
            !extUnschedUuids.has(targetTask.uuid)
          ) {
            toAddExtU.push(targetTask);
          }
          if (toAddExtU.length > 0) nextExtUnsched = applyAdd([...nextExtUnsched, ...toAddExtU]);

          return {
            ...loaded,
            tasks: applyAdd(loaded.tasks),
            unscheduledTasks: applyAdd(loaded.unscheduledTasks),
            externalTasks: nextExt,
            externalUnscheduledTasks: nextExtUnsched,
          };
        });
      };

      mutationEpochRef.current++;
      applyRemoveLocal();

      const originScopeKey = scopeKeyString(activeScopeRef.current);
      pendingMutations.current++;
      try {
        await removeIssueRelation(linearTokenRef.current, sourceTask.uuid, targetTask.uuid);
        if (scopeKeyString(activeScopeRef.current) !== originScopeKey) return;
        const undoId = nextUndoId();
        pushUndoCommand({
          id: undoId,
          targetKey: `relation:${sourceTaskId}:${targetTaskId}`,
          label: `${sourceTaskId} no longer blocks ${targetTaskId}`,
          revertLocal: applyAddLocal,
          revertPersist: () => createIssueRelation(linearTokenRef.current, sourceTask.uuid, targetTask.uuid),
          rollbackRevert: applyRemoveLocal,
        });
        toast(`Removed: ${sourceTaskId} → ${targetTaskId}`, 'success', {
          label: 'Undo',
          onClick: () => void executeUndo(undoId),
        });
      } catch (e) {
        applyAddLocal();
        const msg = (e as Error).message || '';
        if (msg.includes('authentication expired')) {
          toastError('Linear session expired. Reconnecting...');
          onAuthErrorRef.current?.();
        } else {
          toastError(`Failed to remove relation: ${msg}`);
        }
      } finally {
        pendingMutations.current--;
      }
    },
    [updateAllCachedTasks, pushUndoCommand, executeUndo],
  );

  const createRelationsByIdentifiers = useCallback(
    async (
      anchorTaskId: string,
      direction: 'blockedBy' | 'blocks',
      identifiers: string[],
    ): Promise<{ added: string[]; failed: Array<{ id: string; reason: string }> }> => {
      if (!linearTokenRef.current) return { added: [], failed: [] };

      const seen = new Set<string>();
      const normalizedIds: string[] = [];
      for (const raw of identifiers) {
        const id = raw.trim().toUpperCase();
        if (!id || seen.has(id)) continue;
        seen.add(id);
        normalizedIds.push(id);
        if (normalizedIds.length >= 20) break;
      }
      if (normalizedIds.length === 0) return { added: [], failed: [] };

      const knownTasks = allKnownTasksRef.current;
      const anchorTask = knownTasks.find((t) => t.id === anchorTaskId);
      if (!anchorTask) {
        return {
          added: [],
          failed: normalizedIds.map((id) => ({ id, reason: `Task ${anchorTaskId} not found` })),
        };
      }

      const targetProjectIdForCache =
        anchorTask.projectId || (activeScopeRef.current.kind === 'project' ? activeScopeRef.current.id : '');

      interface RelationPair {
        sourceTask: Task;
        targetTask: Task;
        counterpartyId: string;
        addedTask: Task | null;
      }

      const workingTasks: Task[] = knownTasks.map((t) => ({
        ...t,
        blocks: [...t.blocks],
        blockedBy: [...t.blockedBy],
      }));

      const addEdgeToWorking = (sourceId: string, targetId: string) => {
        const src = workingTasks.find((t) => t.id === sourceId);
        const tgt = workingTasks.find((t) => t.id === targetId);
        if (src && !src.blocks.includes(targetId)) src.blocks.push(targetId);
        if (tgt && !tgt.blockedBy.includes(sourceId)) tgt.blockedBy.push(sourceId);
      };

      const applyEdges = (list: Task[], pairs: RelationPair[]): Task[] => {
        if (pairs.length === 0) return list;
        const addBlocksBySource = new Map<string, Set<string>>();
        const addBlockedByTarget = new Map<string, Set<string>>();
        for (const p of pairs) {
          let b = addBlocksBySource.get(p.sourceTask.id);
          if (!b) {
            b = new Set();
            addBlocksBySource.set(p.sourceTask.id, b);
          }
          b.add(p.targetTask.id);

          let bb = addBlockedByTarget.get(p.targetTask.id);
          if (!bb) {
            bb = new Set();
            addBlockedByTarget.set(p.targetTask.id, bb);
          }
          bb.add(p.sourceTask.id);
        }
        return list.map((t) => {
          const extraBlocks = addBlocksBySource.get(t.id);
          const extraBlockedBy = addBlockedByTarget.get(t.id);
          if (!extraBlocks && !extraBlockedBy) return t;
          return {
            ...t,
            blocks: extraBlocks ? [...new Set([...t.blocks, ...extraBlocks])] : t.blocks,
            blockedBy: extraBlockedBy ? [...new Set([...t.blockedBy, ...extraBlockedBy])] : t.blockedBy,
          };
        });
      };

      const removeEdges = (list: Task[], pairs: RelationPair[]): Task[] => {
        if (pairs.length === 0) return list;
        const remBlocksBySource = new Map<string, Set<string>>();
        const remBlockedByTarget = new Map<string, Set<string>>();
        for (const p of pairs) {
          let b = remBlocksBySource.get(p.sourceTask.id);
          if (!b) {
            b = new Set();
            remBlocksBySource.set(p.sourceTask.id, b);
          }
          b.add(p.targetTask.id);

          let bb = remBlockedByTarget.get(p.targetTask.id);
          if (!bb) {
            bb = new Set();
            remBlockedByTarget.set(p.targetTask.id, bb);
          }
          bb.add(p.sourceTask.id);
        }
        return list.map((t) => {
          const dropBlocks = remBlocksBySource.get(t.id);
          const dropBlockedBy = remBlockedByTarget.get(t.id);
          if (!dropBlocks && !dropBlockedBy) return t;
          return {
            ...t,
            blocks: dropBlocks ? t.blocks.filter((id) => !dropBlocks.has(id)) : t.blocks,
            blockedBy: dropBlockedBy ? t.blockedBy.filter((id) => !dropBlockedBy.has(id)) : t.blockedBy,
          };
        });
      };

      const failed: Array<{ id: string; reason: string }> = [];
      const validPairs: RelationPair[] = [];
      const toFetch: string[] = [];

      const tryValidateCandidate = (candidate: Task, isNewlyFetched: boolean): boolean => {
        if (isIgnoredTask(candidate)) {
          failed.push({ id: candidate.id, reason: `Issue ${candidate.id} is canceled or duplicate` });
          return false;
        }
        if (candidate.id === anchorTask.id || candidate.uuid === anchorTask.uuid) {
          failed.push({ id: candidate.id, reason: 'Cannot link an issue to itself' });
          return false;
        }

        const anchorInWorking = workingTasks.find((t) => t.id === anchorTask.id) ?? anchorTask;
        const existingInWorking = workingTasks.find((t) => t.id === candidate.id || t.uuid === candidate.uuid);
        const resolvedCandidate = existingInWorking ?? candidate;

        const sourceTask = direction === 'blockedBy' ? resolvedCandidate : anchorInWorking;
        const targetTask = direction === 'blockedBy' ? anchorInWorking : resolvedCandidate;

        const alreadyLinked =
          direction === 'blockedBy'
            ? anchorInWorking.blockedBy.includes(resolvedCandidate.id) ||
              resolvedCandidate.blocks.includes(anchorInWorking.id)
            : anchorInWorking.blocks.includes(resolvedCandidate.id) ||
              resolvedCandidate.blockedBy.includes(anchorInWorking.id);

        if (alreadyLinked) {
          failed.push({
            id: resolvedCandidate.id,
            reason:
              direction === 'blockedBy'
                ? `${resolvedCandidate.id} already blocks ${anchorTask.id}`
                : `${anchorTask.id} already blocks ${resolvedCandidate.id}`,
          });
          return false;
        }

        if (wouldCreateDependencyCycle(workingTasks, sourceTask.id, targetTask.id)) {
          failed.push({ id: resolvedCandidate.id, reason: 'Would create a circular dependency' });
          return false;
        }

        if (!existingInWorking) {
          workingTasks.push({
            ...candidate,
            blocks: [...candidate.blocks],
            blockedBy: [...candidate.blockedBy],
          });
        }
        addEdgeToWorking(sourceTask.id, targetTask.id);
        validPairs.push({
          sourceTask: direction === 'blockedBy' ? candidate : anchorTask,
          targetTask: direction === 'blockedBy' ? anchorTask : candidate,
          counterpartyId: candidate.id,
          addedTask: isNewlyFetched && !existingInWorking ? candidate : null,
        });
        return true;
      };

      for (const id of normalizedIds) {
        if (id === anchorTask.id.toUpperCase()) {
          failed.push({ id, reason: 'Cannot link an issue to itself' });
          continue;
        }
        const existing = workingTasks.find((t) => t.id.toUpperCase() === id);
        if (existing) {
          tryValidateCandidate(existing, false);
        } else {
          toFetch.push(id);
        }
      }

      const originScopeKey = scopeKeyString(activeScopeRef.current);
      const addedLocalTasks: Task[] = [];
      const addedExtScheduledTasks: Task[] = [];
      const addedExtUnscheduledTasks: Task[] = [];
      const addedProjectSummariesMap = new Map<string, ProjectSummary>();

      if (toFetch.length > 0) {
        const fetchResults = await Promise.allSettled(
          toFetch.map((id) => fetchIssueByIdentifier(linearTokenRef.current, id, targetProjectIdForCache || null)),
        );

        if (scopeKeyString(activeScopeRef.current) !== originScopeKey) {
          return { added: [], failed };
        }

        let authExpiredDuringLookup = false;
        for (const [idx, res] of fetchResults.entries()) {
          const requestedId = toFetch[idx];
          if (requestedId === undefined) continue;
          if (res.status === 'rejected') {
            const msg = res.reason instanceof Error ? res.reason.message : String(res.reason || 'Failed to load issue');
            if (msg.includes('authentication expired')) {
              authExpiredDuringLookup = true;
            }
            failed.push({ id: requestedId, reason: msg });
            continue;
          }

          const { task, projectSummary } = res.value;
          const accepted = tryValidateCandidate(task, true);
          if (!accepted) continue;

          const latestPair = validPairs[validPairs.length - 1];
          if (latestPair?.addedTask) {
            if (!task.isExternal) {
              addedLocalTasks.push(task);
            } else if (!task.isUnscheduledExternal) {
              addedExtScheduledTasks.push(task);
            } else {
              addedExtUnscheduledTasks.push(task);
            }
            if (projectSummary && !addedProjectSummariesMap.has(projectSummary.id)) {
              addedProjectSummariesMap.set(projectSummary.id, projectSummary);
            }
          }
        }

        if (authExpiredDuringLookup) {
          toastError('Linear session expired. Reconnecting...');
          onAuthErrorRef.current?.();
        }
      }

      if (validPairs.length === 0) {
        return { added: [], failed };
      }

      const addedProjectSummaries = [...addedProjectSummariesMap.values()];

      mutationEpochRef.current++;
      updateAllCachedTasks((loaded) => ({
        ...loaded,
        tasks: applyEdges(loaded.tasks, validPairs),
        unscheduledTasks: applyEdges(loaded.unscheduledTasks, validPairs),
        externalTasks: applyEdges(loaded.externalTasks, validPairs),
        externalUnscheduledTasks: applyEdges(loaded.externalUnscheduledTasks, validPairs),
      }));

      if (targetProjectIdForCache) {
        updateProjectTasksInCache(targetProjectIdForCache, (loaded) => {
          const existingLocal = new Set(loaded.tasks.map((t) => t.uuid));
          const existingExt = new Set(loaded.externalTasks.map((t) => t.uuid));
          const existingExtU = new Set(loaded.externalUnscheduledTasks.map((t) => t.uuid));
          const extraLocal = addedLocalTasks.filter((t) => !existingLocal.has(t.uuid));
          const extraExt = addedExtScheduledTasks.filter((t) => !existingExt.has(t.uuid));
          const extraExtU = addedExtUnscheduledTasks.filter((t) => !existingExtU.has(t.uuid));
          const prevExtProjs = loaded.externalProjects ?? [];
          const prevExtProjIds = new Set(prevExtProjs.map((p) => p.id));
          const extraExtProjs = addedProjectSummaries.filter((p) => !prevExtProjIds.has(p.id));
          const nextExtProjs =
            extraExtProjs.length > 0
              ? [...prevExtProjs, ...extraExtProjs].sort(
                  (a, b) =>
                    a.name.localeCompare(b.name, undefined, { sensitivity: 'base' }) || a.id.localeCompare(b.id),
                )
              : loaded.externalProjects;
          return {
            ...loaded,
            tasks: applyEdges(extraLocal.length > 0 ? [...loaded.tasks, ...extraLocal] : loaded.tasks, validPairs),
            externalTasks: applyEdges(
              extraExt.length > 0 ? [...loaded.externalTasks, ...extraExt] : loaded.externalTasks,
              validPairs,
            ),
            externalUnscheduledTasks: applyEdges(
              extraExtU.length > 0
                ? [...loaded.externalUnscheduledTasks, ...extraExtU]
                : loaded.externalUnscheduledTasks,
              validPairs,
            ),
            ...(nextExtProjs !== loaded.externalProjects ? { externalProjects: nextExtProjs } : {}),
          };
        });
      }

      pendingMutations.current++;
      try {
        const persistResults = await Promise.allSettled(
          validPairs.map((p) => createIssueRelation(linearTokenRef.current, p.sourceTask.uuid, p.targetTask.uuid)),
        );

        const succeededPairs: RelationPair[] = [];
        const failedPairs: RelationPair[] = [];
        let authExpiredDuringPersist = false;

        for (const [idx, res] of persistResults.entries()) {
          const pair = validPairs[idx];
          if (!pair) continue;
          if (res.status === 'fulfilled') {
            succeededPairs.push(pair);
          } else {
            failedPairs.push(pair);
            const msg =
              res.reason instanceof Error ? res.reason.message : String(res.reason || 'Failed to create relation');
            if (msg.includes('authentication expired')) {
              authExpiredDuringPersist = true;
            }
            failed.push({ id: pair.counterpartyId, reason: msg });
          }
        }

        if (authExpiredDuringPersist) {
          toastError('Linear session expired. Reconnecting...');
          onAuthErrorRef.current?.();
        }

        if (failedPairs.length > 0) {
          updateAllCachedTasks((loaded) => {
            const nextTasks = removeEdges(loaded.tasks, failedPairs);
            const nextUnsched = removeEdges(loaded.unscheduledTasks, failedPairs);
            const updatedLocals = [...nextTasks, ...nextUnsched];
            return {
              ...loaded,
              tasks: nextTasks,
              unscheduledTasks: nextUnsched,
              externalTasks: pruneUnlinkedExternalTasks(removeEdges(loaded.externalTasks, failedPairs), updatedLocals),
              externalUnscheduledTasks: pruneUnlinkedExternalTasks(
                removeEdges(loaded.externalUnscheduledTasks, failedPairs),
                updatedLocals,
              ),
            };
          });
        }

        if (scopeKeyString(activeScopeRef.current) !== originScopeKey) {
          return { added: [], failed };
        }

        const firstSucceeded = succeededPairs[0];
        if (firstSucceeded) {
          const undoId = nextUndoId();
          const targetKey =
            succeededPairs.length === 1
              ? `relation:${firstSucceeded.sourceTask.id}:${firstSucceeded.targetTask.id}`
              : `relations-batch:${undoId}`;
          const label =
            succeededPairs.length === 1
              ? `${firstSucceeded.sourceTask.id} blocks ${firstSucceeded.targetTask.id}`
              : `${String(succeededPairs.length)} dependencies on ${anchorTask.id}`;

          const revertLocal = () => {
            updateAllCachedTasks((loaded) => {
              const nextTasks = removeEdges(loaded.tasks, succeededPairs);
              const nextUnsched = removeEdges(loaded.unscheduledTasks, succeededPairs);
              const updatedLocals = [...nextTasks, ...nextUnsched];
              return {
                ...loaded,
                tasks: nextTasks,
                unscheduledTasks: nextUnsched,
                externalTasks: pruneUnlinkedExternalTasks(
                  removeEdges(loaded.externalTasks, succeededPairs),
                  updatedLocals,
                ),
                externalUnscheduledTasks: pruneUnlinkedExternalTasks(
                  removeEdges(loaded.externalUnscheduledTasks, succeededPairs),
                  updatedLocals,
                ),
              };
            });
          };

          const revertPersist = async () => {
            const results = await Promise.allSettled(
              succeededPairs.map((p) =>
                removeIssueRelation(linearTokenRef.current, p.sourceTask.uuid, p.targetTask.uuid),
              ),
            );
            const firstRejected = results.find((r): r is PromiseRejectedResult => r.status === 'rejected');
            if (firstRejected) throw firstRejected.reason;
          };

          const rollbackRevert = () => {
            updateAllCachedTasks((loaded) => ({
              ...loaded,
              tasks: applyEdges(loaded.tasks, succeededPairs),
              unscheduledTasks: applyEdges(loaded.unscheduledTasks, succeededPairs),
              externalTasks: applyEdges(loaded.externalTasks, succeededPairs),
              externalUnscheduledTasks: applyEdges(loaded.externalUnscheduledTasks, succeededPairs),
            }));
            if (targetProjectIdForCache) {
              updateProjectTasksInCache(targetProjectIdForCache, (loaded) => {
                const existingLocal = new Set(loaded.tasks.map((t) => t.uuid));
                const existingExt = new Set(loaded.externalTasks.map((t) => t.uuid));
                const existingExtU = new Set(loaded.externalUnscheduledTasks.map((t) => t.uuid));
                const toRestoreLocal = succeededPairs
                  .map((p) => p.addedTask)
                  .filter((t): t is Task => Boolean(t && !t.isExternal && !existingLocal.has(t.uuid)));
                const toRestoreExt = succeededPairs
                  .flatMap((p) => [p.sourceTask, p.targetTask])
                  .filter((t) => t.isExternal && !t.isUnscheduledExternal && !existingExt.has(t.uuid));
                const toRestoreExtU = succeededPairs
                  .flatMap((p) => [p.sourceTask, p.targetTask])
                  .filter((t) => t.isExternal && t.isUnscheduledExternal && !existingExtU.has(t.uuid));
                const dedup = (arr: Task[]) => arr.filter((t, i, a) => a.findIndex((x) => x.uuid === t.uuid) === i);
                const addL = dedup(toRestoreLocal);
                const addE = dedup(toRestoreExt);
                const addEU = dedup(toRestoreExtU);
                return {
                  ...loaded,
                  tasks: applyEdges(addL.length > 0 ? [...loaded.tasks, ...addL] : loaded.tasks, succeededPairs),
                  externalTasks: applyEdges(
                    addE.length > 0 ? [...loaded.externalTasks, ...addE] : loaded.externalTasks,
                    succeededPairs,
                  ),
                  externalUnscheduledTasks: applyEdges(
                    addEU.length > 0 ? [...loaded.externalUnscheduledTasks, ...addEU] : loaded.externalUnscheduledTasks,
                    succeededPairs,
                  ),
                };
              });
            }
          };

          pushUndoCommand({
            id: undoId,
            targetKey,
            label,
            revertLocal,
            revertPersist,
            rollbackRevert,
          });

          const involvesExternal = succeededPairs.some((p) => p.sourceTask.isExternal || p.targetTask.isExternal);
          const hiddenSuffix = !showExternalRef.current && involvesExternal ? ' (cross-project rows hidden)' : '';
          const toastMsg =
            succeededPairs.length === 1
              ? `${firstSucceeded.sourceTask.id} now blocks ${firstSucceeded.targetTask.id}${hiddenSuffix}`
              : `Added ${String(succeededPairs.length)} dependencies to ${anchorTask.id}${hiddenSuffix}`;

          toast(toastMsg, 'success', {
            label: 'Undo',
            onClick: () => {
              void executeUndo(undoId);
            },
          });
        }

        return { added: succeededPairs.map((p) => p.counterpartyId), failed };
      } finally {
        pendingMutations.current--;
      }
    },
    [updateAllCachedTasks, updateProjectTasksInCache, pushUndoCommand, executeUndo],
  );

  // Initial load when token is available; auto-recover if token rotates while initial scope is unresolved
  useEffect(() => {
    if (!linearToken) return;
    if (!initialLoadAttemptedTokenRef.current) {
      initialLoadAttemptedTokenRef.current = linearToken;
      initialDirectoryInFlightRef.current = true;
      void (async () => {
        try {
          const { initiatives: loadedInits, projects: loadedProjs } = await loadDirectory();
          await applyInitialScopeFromDirectory(loadedInits, loadedProjs, true);
        } catch (e) {
          setError((e as Error).message);
        } finally {
          initialDirectoryInFlightRef.current = false;
          const unresolvedAfter = isUnresolvedInitialScope(
            activeScopeRef.current,
            initiativesByIdRef.current,
            projectsByIdRef.current,
          );
          const latestToken = linearTokenRef.current;
          if (
            unresolvedAfter &&
            latestToken &&
            latestToken !== initialLoadAttemptedTokenRef.current &&
            initialLoadTokenRetriesRef.current < 3
          ) {
            initialLoadTokenRetriesRef.current += 1;
            initialLoadAttemptedTokenRef.current = latestToken;
            refresh();
          }
        }
      })();
      return;
    }

    if (initialDirectoryInFlightRef.current) return;

    const isUnresolvedInitial = isUnresolvedInitialScope(
      activeScopeRef.current,
      initiativesByIdRef.current,
      projectsByIdRef.current,
    );

    if (
      linearToken !== initialLoadAttemptedTokenRef.current &&
      isUnresolvedInitial &&
      initialLoadTokenRetriesRef.current < 3
    ) {
      initialLoadTokenRetriesRef.current += 1;
      initialLoadAttemptedTokenRef.current = linearToken;
      refresh();
    }
  }, [linearToken, loadDirectory, applyInitialScopeFromDirectory, refresh]);

  const currentOrigin = typeof window !== 'undefined' ? window.location.origin : '';

  const isLinkedInLinear = useMemo(() => {
    if ((activeScope.kind !== 'initiative' && activeScope.kind !== 'project') || !activeScope.id || !currentOrigin) {
      return false;
    }
    const targetUrl = buildEntityDeepLink(currentOrigin, { kind: activeScope.kind, id: activeScope.id });
    return Boolean(findActiveExternalLink(projectExternalLinks, targetUrl));
  }, [activeScope, currentOrigin, projectExternalLinks]);

  const addProjectLinkToLinear = useCallback(async () => {
    const scope = activeScopeRef.current;
    if (!linearToken || (scope.kind !== 'initiative' && scope.kind !== 'project') || !scope.id || !currentOrigin)
      return;
    const targetScopeKey = scopeKeyString(scope);
    setLinkingToLinear(true);
    try {
      const result = await createEntityExternalLink(linearToken, { kind: scope.kind, id: scope.id }, currentOrigin);
      if (scopeKeyString(activeScopeRef.current) !== targetScopeKey) return;
      setProjectExternalLinks((prev) =>
        findActiveExternalLink(prev, result.link.url) ? prev : [...prev, result.link],
      );
      if (result.projectUrl) setLinearProjectUrl(result.projectUrl);
      if (result.created) {
        toastSuccess(`Added "Open in GanttSmart" link to Linear ${scope.kind}`);
      } else {
        toast(`${scope.kind === 'initiative' ? 'Initiative' : 'Project'} is already linked in Linear`, 'info');
      }
    } catch (e) {
      const msg = (e as Error).message;
      if (msg.includes('authentication expired')) {
        toastError('Linear session expired. Reconnecting...');
        onAuthError?.();
        return;
      }
      toastError(`Failed to add link to Linear: ${msg}`);
    } finally {
      setLinkingToLinear(false);
    }
  }, [linearToken, currentOrigin, onAuthError]);

  // Polling: auto-refresh every 30s (only when tab is visible)
  useEffect(() => {
    if (!linearToken || (activeScope.kind !== 'workspace' && activeScope.kind !== 'none' && !activeScope.id)) return;

    const startPolling = () => {
      if (pollRef.current) clearInterval(pollRef.current);
      pollRef.current = setInterval(() => {
        if (document.visibilityState === 'visible') {
          void silentRefresh(activeScopeRef.current);
        }
      }, POLL_INTERVAL_MS);
    };

    startPolling();

    const onVisibility = () => {
      if (document.visibilityState === 'visible') {
        void silentRefresh(activeScopeRef.current);
        startPolling();
      }
    };
    document.addEventListener('visibilitychange', onVisibility);

    return () => {
      if (pollRef.current) clearInterval(pollRef.current);
      document.removeEventListener('visibilitychange', onVisibility);
    };
  }, [linearToken, activeScope.kind, activeScope.id, silentRefresh]);

  // Ctrl+Z / Cmd+Z undo handler
  useEffect(() => {
    const handler = (e: KeyboardEvent) => {
      if (e.defaultPrevented) return;
      if ((e.ctrlKey || e.metaKey) && !e.shiftKey && !e.altKey && (e.key === 'z' || e.key === 'Z')) {
        const target = e.target as HTMLElement | null;
        const inTargetDialog =
          target !== null && typeof (target as { closest?: unknown }).closest === 'function'
            ? target.closest('[role="dialog"]')
            : null;
        const inDocDialog =
          typeof (document as { querySelector?: unknown }).querySelector === 'function'
            ? document.querySelector('[role="dialog"]')
            : null;
        if (inTargetDialog || inDocDialog) return;
        const tag = target?.tagName;
        if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT' || target?.isContentEditable) return;
        e.preventDefault();
        void undo();
      }
    };
    document.addEventListener('keydown', handler);
    return () => {
      document.removeEventListener('keydown', handler);
    };
  }, [undo]);

  return {
    // Workspace directory & tree state
    initiatives,
    initiativesById,
    projectNodes,
    projectsById,
    projectStatuses,
    activeScope,
    preferredInitiativePath,
    selectScope,
    expandedRowKeys,
    toggleExpanded,
    rows: treeResult.rows,
    unscheduledRows: treeResult.unscheduledRows,
    hiddenInto: treeResult.hiddenInto,
    memberProjectIds: treeResult.memberProjectIds,
    unloadedProjectIds: treeResult.unloadedProjectIds,
    loadedPrimaryTasks: treeResult.loadedPrimaryTasks,
    loadingAllProjects,
    loadAllScopeProjects,
    // Legacy & shared fields
    projects,
    selectedProjectId,
    projectName,
    projectStartDate,
    projectTargetDate,
    externalProjects,
    linearProjectUrl,
    isLinkedInLinear,
    linkingToLinear,
    addProjectLinkToLinear,
    tasks,
    unscheduledTasks,
    externalTasks,
    externalUnscheduledTasks,
    filteredTasks,
    displayTasks,
    allKnownTasks,
    showExternal,
    setShowExternal,
    allowExternalEdits,
    setAllowExternalEdits,
    milestones,
    workflowStates,
    assignees,
    statuses,
    loading,
    error,
    lastSynced,
    dayWidth,
    setDayWidth,
    timeScale,
    filters,
    setFilters,
    selectProject,
    refresh,
    zoomIn,
    zoomOut,
    // Issue mutations
    reschedule,
    rescheduleStart,
    rescheduleRange,
    snapTasksToDaysOff,
    updateMilestoneDate,
    loadTeamWorkflowStates,
    loadAssignableUsers,
    loadProjectStatusList,
    setTaskStatus,
    setTaskAssignee,
    setTaskPriority,
    renameTask,
    // Unified & Project/Initiative mutations
    rescheduleNode,
    rescheduleNodeStart,
    rescheduleNodeRange,
    setProjectStatus,
    setProjectLead,
    setProjectPriority,
    renameProject,
    setInitiativeStatus,
    setInitiativeOwner,
    setInitiativePriority,
    renameInitiative,
    createRelation,
    createRelationsByIdentifiers,
    removeRelation,
    reorderTask,
    undo,
  };
}
