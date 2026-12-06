import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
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
  updateInitiativeSchedule,
  updateInitiativeStatus,
  updateInitiativeTitle,
  updateIssueAssignee,
  updateIssueDueDate,
  updateIssueSchedule,
  updateIssueStartDate,
  updateIssueState,
  updateIssueTitle,
  updateMilestoneTargetDate,
  updateProjectLead,
  updateProjectSchedule,
  updateProjectStatus,
  updateProjectTitle,
} from '@/api/linear';
import { toast, toastError, toastSuccess } from '@/components/toastStore';
import type {
  ActiveScope,
  AssignableUser,
  DayOff,
  Filters,
  GanttRowItem,
  InitiativeNode,
  InitiativeStatus,
  Milestone,
  Project,
  ProjectNode,
  ProjectStatus,
  ProjectSummary,
  ScopeKind,
  Task,
  WorkflowState,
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
import { applyCustomOrder, filterTasks, isTaskDone, reorderWithinHierarchy } from '@/utils/tasks';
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
  return 'workspace';
}

function scopeKeyString(scope: ActiveScope): string {
  return `${scope.kind}:${scope.id}`;
}

function loadSavedScope(): ActiveScope | null {
  try {
    const raw = localStorage.getItem(SELECTED_SCOPE_STORAGE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Partial<ActiveScope>;
    if (parsed.kind === 'workspace' || parsed.kind === 'initiative' || parsed.kind === 'project') {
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

/** Read the persisted custom display order for a scope (uuids). Exported for ShareDialog. */
export function loadCustomOrder(scopeKey: string): string[] {
  if (!scopeKey) return [];
  try {
    const parsed = JSON.parse(localStorage.getItem(customOrderKey(scopeKey)) || '[]');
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

interface MutateTaskFieldParams {
  taskUuid: string;
  apply: (task: Task) => Task;
  /** Reads the fields touched by `apply`, so they can be restored without touching other edits */
  fields: (task: Task) => Partial<Task>;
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
  return `undo-${Date.now()}-${undoIdCounter}`;
}

function projectIdFromRowKey(rowKey: string): string | null {
  const match = rowKey.match(/(?:^|\/)proj:([^/]+)$/);
  return match ? match[1] : null;
}

function initiativeIdFromRowKey(rowKey: string): string | null {
  const match = rowKey.match(/(?:^|\/)init:([^/]+)$/);
  return match ? match[1] : null;
}

function parentRowPrefix(rowKey: string): string {
  const idx = rowKey.lastIndexOf('/');
  return idx === -1 ? '' : rowKey.slice(0, idx);
}

export function useLinearData(
  linearToken: string,
  onAuthError?: () => void,
  requestedScopeOrProjectId?: RequestedScopeInput,
) {
  const linearTokenRef = useRef(linearToken);
  linearTokenRef.current = linearToken;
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

  const [externalProjects, setExternalProjects] = useState<ProjectSummary[]>([]);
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
  const workflowStates = useMemo(() => Object.values(workflowStatesByTeam).flat(), [workflowStatesByTeam]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const [lastSynced, setLastSynced] = useState('');
  const [dayWidth, setDayWidthState] = useState<number>(() => loadDayWidthForScope('project'));
  const [filters, setFilters] = useState<Filters>({
    assignee: '',
    status: '',
    search: '',
    dateFrom: '',
    dateTo: '',
    showCompleted: true,
  });

  const initialLoadDone = useRef(false);
  const pollRef = useRef<ReturnType<typeof setInterval> | null>(null);
  const pendingMutations = useRef(0);
  const activeScopeRef = useRef<ActiveScope>(activeScope);
  activeScopeRef.current = activeScope;

  const initiativesByIdRef = useRef(initiativesById);
  initiativesByIdRef.current = initiativesById;
  const projectsByIdRef = useRef(projectsById);
  projectsByIdRef.current = projectsById;
  const tasksByProjectIdRef = useRef(tasksByProjectId);
  tasksByProjectIdRef.current = tasksByProjectId;
  const loadingProjectIdsRef = useRef(loadingProjectIds);
  loadingProjectIdsRef.current = loadingProjectIds;
  const loadingAllProjectsRef = useRef(false);
  const inFlightProjectLoadsRef = useRef<Map<string, Promise<LoadedProjectTasks | null>>>(new Map());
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
        : 'Workspace';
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
        filters,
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
      filters,
      showExternal,
    ],
  );

  const activeLoaded = selectedProjectId ? tasksByProjectId.get(selectedProjectId) : undefined;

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
  const filteredTasks = useMemo(() => filterTasks(orderedTasks, filters), [orderedTasks, filters]);
  const orderedAllTasks = useMemo(
    () => mergeTasksWithExternalOrder(tasks, externalTasks, customOrder),
    [tasks, externalTasks, customOrder],
  );
  const visibleExternalTasks = useMemo(
    () => filterExternalTasks(externalTasks, filteredTasks, filters, showExternal),
    [externalTasks, filteredTasks, filters, showExternal],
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

  const assignees = useMemo(() => {
    const set = new Set<string>();
    for (const r of treeResult.rows) {
      if (r.assignee) set.add(r.assignee);
    }
    for (const t of tasks) {
      if (t.assignee) set.add(t.assignee);
    }
    return [...set].sort();
  }, [treeResult.rows, tasks]);

  const statuses = useMemo(() => {
    const set = new Set<string>();
    for (const r of treeResult.rows) {
      if ((filters.showCompleted || !isTaskDone(r)) && r.status) set.add(r.status);
    }
    for (const t of tasks) {
      if ((filters.showCompleted || !isTaskDone(t)) && t.status) set.add(t.status);
    }
    return [...set].sort();
  }, [treeResult.rows, tasks, filters.showCompleted]);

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

  const updateAllCachedTasks = useCallback((updater: (prev: LoadedProjectTasks) => LoadedProjectTasks) => {
    setTasksByProjectId((prev) => {
      let changed = false;
      const next = new Map<string, LoadedProjectTasks>();
      for (const [pid, loaded] of prev.entries()) {
        const updated = updater(loaded);
        if (updated !== loaded) changed = true;
        next.set(pid, updated);
      }
      return changed ? next : prev;
    });
  }, []);

  // Reorder rows (supports issue hierarchy reorder AND sibling initiative/project reorder)
  const reorderTask = useCallback(
    (draggedUuid: string, targetUuid: string, placeAfter: boolean) => {
      if (draggedUuid === targetUuid) return;

      const draggedIssue = orderedAllTasks.find((t) => t.uuid === draggedUuid);
      const targetIssue = orderedAllTasks.find((t) => t.uuid === targetUuid);

      if (draggedIssue && targetIssue && activeScopeRef.current.kind === 'project') {
        const order = reorderWithinHierarchy(orderedAllTasks, draggedUuid, targetUuid, placeAfter, visibleUuids);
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
      const visibleRows = treeResult.rows;
      const draggedIdx = visibleRows.findIndex((r) => r.uuid === draggedUuid);
      const targetIdx = visibleRows.findIndex((r) => r.uuid === targetUuid);
      if (draggedIdx === -1 || targetIdx === -1) return;

      const draggedRow = visibleRows[draggedIdx];
      const targetRow = visibleRows[targetIdx];
      const draggedParent = parentRowPrefix(draggedRow.rowKey);
      const targetParent = parentRowPrefix(targetRow.rowKey);

      if (draggedRow.kind === 'issue' || targetRow.kind === 'issue') {
        if (draggedRow.kind !== targetRow.kind) {
          toast('Rows can only be reordered within the same level');
          return;
        }
        if (draggedRow.projectId !== targetRow.projectId) {
          toast('Issues can only be reordered within their project');
          return;
        }
        if (draggedParent !== targetParent || (draggedIssue?.parentId ?? null) !== (targetIssue?.parentId ?? null)) {
          toast('Sub-issues can only be reordered within their parent');
          return;
        }
      } else if (draggedRow.depth !== targetRow.depth || draggedParent !== targetParent) {
        toast('Rows can only be reordered within the same level');
        return;
      }

      // Build ordered UUID list from visible rows sharing the same parent and level
      const parentByUuid =
        draggedRow.kind === 'issue' ? new Map(orderedAllTasks.map((t) => [t.uuid, t.parentId ?? null])) : null;
      const draggedTaskParentId = draggedIssue?.parentId ?? null;
      const siblingUuids = visibleRows
        .filter((r) => {
          if (parentRowPrefix(r.rowKey) !== draggedParent || r.depth !== draggedRow.depth) return false;
          if (draggedRow.kind === 'issue') {
            return r.kind === 'issue' && (parentByUuid?.get(r.uuid) ?? null) === draggedTaskParentId;
          }
          return r.kind !== 'issue';
        })
        .map((r) => r.uuid)
        .filter((u, i, arr) => arr.indexOf(u) === i);

      const merged = [...new Set([...customOrder.filter((u) => siblingUuids.includes(u)), ...siblingUuids])];
      const from = merged.indexOf(draggedUuid);
      if (from !== -1) merged.splice(from, 1);
      const to = merged.indexOf(targetUuid);
      if (to === -1) return;
      merged.splice(placeAfter ? to + 1 : to, 0, draggedUuid);

      const finalOrder = [...merged, ...customOrder.filter((u) => !merged.includes(u))];
      setCustomOrder(finalOrder);
      const key = scopeOrderKey(activeScopeRef.current);
      if (key) {
        try {
          localStorage.setItem(customOrderKey(key), JSON.stringify(finalOrder));
        } catch {
          // ignore storage errors
        }
      }
    },
    [orderedAllTasks, visibleUuids, treeResult.rows, customOrder],
  );

  const pushUndoCommand = useCallback((command: UndoCommand) => {
    undoStackRef.current.push(command);
    if (undoStackRef.current.length > 20) undoStackRef.current.shift();
  }, []);

  const executeUndo = useCallback(async (targetId?: string): Promise<boolean> => {
    let command: UndoCommand | undefined;
    if (targetId) {
      const idx = undoStackRef.current.findIndex((c) => c.id === targetId);
      if (idx === -1) return false;
      const cmd = undoStackRef.current[idx];
      const isSuperseded = undoStackRef.current.some((c, i) => i > idx && c.targetKey === cmd.targetKey);
      undoStackRef.current.splice(idx, 1);
      if (isSuperseded) return false;
      command = cmd;
    } else {
      command = undoStackRef.current.pop();
    }
    if (!command) return false;

    const originScopeKey = scopeKeyString(activeScopeRef.current);
    command.revertLocal();

    if (command.revertPersist) {
      pendingMutations.current++;
      const runPersist = async (): Promise<boolean> => {
        try {
          await command.revertPersist!();
          if (scopeKeyString(activeScopeRef.current) !== originScopeKey) return false;
          if (!targetId) {
            toastSuccess(`Undone: ${command.label}`);
          }
          return true;
        } catch (e) {
          if (e instanceof DebounceCancelled) return false;
          if (scopeKeyString(activeScopeRef.current) === originScopeKey) {
            command.rollbackRevert?.();
          }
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

      if (options.silent && pendingMutations.current > 0) {
        return {
          initiatives: [...initiativesByIdRef.current.values()],
          projects: [...projectsByIdRef.current.values()],
        };
      }

      const loadedInits = initRes.status === 'fulfilled' ? initRes.value : null;
      let loadedProjs: ProjectNode[] | null = null;

      if (projDirRes.status === 'fulfilled' && projDirRes.value.length > 0) {
        loadedProjs = projDirRes.value;
      } else if (projDirRes.status === 'rejected' && (options.silent || projectsByIdRef.current.size > 0)) {
        // Preserve existing ProjectNode metadata on transient directory fetch failures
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

      if (options.silent && pendingMutations.current > 0) {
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

      return {
        initiatives: loadedInits ?? [...initiativesByIdRef.current.values()],
        projects: loadedProjs ?? [...projectsByIdRef.current.values()],
      };
    },
    [],
  );

  const loadMilestonesForProjects = useCallback(async (projectIds: string[]) => {
    const token = linearTokenRef.current;
    if (!token || projectIds.length === 0) return;
    const missing = projectIds.filter((id) => !loadedMilestoneProjectIdsRef.current.has(id));
    if (missing.length === 0) return;
    for (const id of missing) loadedMilestoneProjectIdsRef.current.add(id);

    try {
      const map = await fetchProjectMilestonesBatch(token, missing);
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
    } catch {
      // Allow retry on transient milestone fetch failure
      for (const id of missing) loadedMilestoneProjectIdsRef.current.delete(id);
    }
  }, []);

  const loadProjectIssuesIntoCache = useCallback(
    async (
      projectId: string,
      options: { showSpinner?: boolean; silent?: boolean; force?: boolean; throwOnError?: boolean } = {},
    ): Promise<LoadedProjectTasks | null> => {
      const token = linearTokenRef.current;
      if (!token || !projectId) return null;

      if (options.showSpinner) {
        setLoading(true);
        setError('');
      }

      const originScopeKey = scopeKeyString(activeScopeRef.current);

      let inFlight = !options.silent && !options.force ? inFlightProjectLoadsRef.current.get(projectId) : undefined;
      if (!inFlight) {
        const seq = (projectLoadSeqRef.current.get(projectId) ?? 0) + 1;
        projectLoadSeqRef.current.set(projectId, seq);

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

        inFlight = (async (): Promise<LoadedProjectTasks | null> => {
          try {
            const result = await fetchIssues(token, projectId);
            if (projectLoadSeqRef.current.get(projectId) !== seq) return null;
            if (options.silent && pendingMutations.current > 0) return null;

            const loadedEntry: LoadedProjectTasks = {
              tasks: result.tasks,
              unscheduledTasks: result.unscheduledTasks,
              externalTasks: result.externalTasks,
              externalUnscheduledTasks: result.externalUnscheduledTasks,
              fetchedAt: Date.now(),
            };

            setTasksByProjectId((prev) => {
              const next = new Map(prev);
              next.set(projectId, loadedEntry);
              return next;
            });

            loadedMilestoneProjectIdsRef.current.add(projectId);
            setProjectsById((prev) => {
              const existing = prev.get(projectId);
              const next = new Map(prev);
              next.set(projectId, {
                id: projectId,
                name: result.projectName || existing?.name || 'Project',
                description: existing?.description || '',
                url: existing?.url || '',
                startDate: result.projectStartDate ?? existing?.startDate ?? null,
                startDateResolution: existing?.startDateResolution ?? null,
                targetDate: result.projectTargetDate ?? existing?.targetDate ?? null,
                targetDateResolution: existing?.targetDateResolution ?? null,
                status: existing?.status || 'Planned',
                statusId: existing?.statusId || '',
                statusType: existing?.statusType || 'unstarted',
                priorityVal: existing?.priorityVal ?? 0,
                priority: existing?.priority || 'None',
                leadName: existing?.leadName || 'Unassigned',
                leadId: existing?.leadId ?? null,
                initiativeIds: existing?.initiativeIds ?? [],
                milestones: result.milestones,
                completedAt: existing?.completedAt,
              });
              return next;
            });

            if (result.externalProjects && result.externalProjects.length > 0) {
              setExternalProjects((prev) => {
                const byId = new Map(prev.map((p) => [p.id, p]));
                for (const ep of result.externalProjects!) byId.set(ep.id, ep);
                return [...byId.values()].sort((a, b) => a.name.localeCompare(b.name));
              });
            }

            setLastSynced(new Date().toLocaleTimeString('en-US', { hour: '2-digit', minute: '2-digit' }));

            const teamIds = [
              ...new Set([...result.tasks, ...result.unscheduledTasks].map((t) => t.teamId).filter(Boolean)),
            ];
            if (teamIds.length > 0) {
              const settled = await Promise.allSettled(
                teamIds.map(async (tid) => [tid, await fetchWorkflowStates(token, tid)] as const),
              );
              if (
                projectLoadSeqRef.current.get(projectId) === seq &&
                !(options.silent && pendingMutations.current > 0)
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

            return loadedEntry;
          } finally {
            if (projectLoadSeqRef.current.get(projectId) === seq) {
              inFlightProjectLoadsRef.current.delete(projectId);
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
            }
          }
        })();

        inFlightProjectLoadsRef.current.set(projectId, inFlight);
      }

      try {
        return await inFlight;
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
          scopeKeyString(activeScopeRef.current) === originScopeKey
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
        if (options.showSpinner) setLoading(false);
      }
    },
    [],
  );

  const loadScopeLinks = useCallback(async (scope: ActiveScope) => {
    const token = linearTokenRef.current;
    if (!token || scope.kind === 'workspace' || !scope.id) {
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
        await loadDirectory({ silent: true });
        if (pendingMutations.current > 0) return;
        // Refresh already-expanded project rows
        const expandedProjectIds = new Set<string>();
        for (const key of expandedRowKeysRef.current) {
          const pid = projectIdFromRowKey(key);
          if (pid) expandedProjectIds.add(pid);
        }
        for (const pid of expandedProjectIds) {
          if (pendingMutations.current > 0) return;
          await loadProjectIssuesIntoCache(pid, { silent: true });
        }
      } catch {
        // Handled inside loadDirectory / loadProjectIssuesIntoCache
      }
    },
    [loadDirectory, loadProjectIssuesIntoCache],
  );

  const selectScope = useCallback(
    (scope: ActiveScope, initiativePath?: string[]) => {
      const normalized: ActiveScope =
        scope.kind === 'workspace' ? { kind: 'workspace', id: '' } : { kind: scope.kind, id: scope.id };

      activeScopeRef.current = normalized;
      setActiveScope(normalized);
      setPreferredInitiativePath(initiativePath ?? []);
      setExpandedRowKeys(new Set());
      setLinearProjectUrl(null);
      setProjectExternalLinks([]);
      setAllowExternalEdits(false);
      setError('');
      setDayWidthState(loadDayWidthForScope(normalized.kind));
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
        const directProjectIds = [...projectsByIdRef.current.values()]
          .filter((p) =>
            normalized.kind === 'workspace' ? p.initiativeIds.length === 0 : p.initiativeIds.includes(normalized.id),
          )
          .map((p) => p.id);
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
    if (!linearTokenRef.current || ids.length === 0 || loadingAllProjectsRef.current) return;
    const originScopeKey = scopeKeyString(activeScopeRef.current);
    loadingAllProjectsRef.current = true;
    setLoadingAllProjects(true);
    try {
      for (let i = 0; i < ids.length; i += BATCH_LOAD_CONCURRENCY) {
        if (scopeKeyString(activeScopeRef.current) !== originScopeKey) break;
        const chunk = ids.slice(i, i + BATCH_LOAD_CONCURRENCY).filter((pid) => !tasksByProjectIdRef.current.has(pid));
        if (chunk.length === 0) continue;
        const settled = await Promise.allSettled(
          chunk.map((pid) => loadProjectIssuesIntoCache(pid, { showSpinner: false, throwOnError: true })),
        );
        const rejected = settled.filter((r): r is PromiseRejectedResult => r.status === 'rejected');
        if (rejected.length > 0) {
          const authErr = rejected.find(
            (r) => r.reason instanceof Error && r.reason.message.includes('authentication expired'),
          );
          if (authErr) {
            toastError('Linear session expired. Reconnecting...');
            onAuthErrorRef.current?.();
          } else {
            const firstMsg = (rejected[0].reason as Error)?.message || 'Unknown error';
            toastError(`Failed to load project issues: ${firstMsg}`);
          }
          break;
        }
      }
    } finally {
      loadingAllProjectsRef.current = false;
      setLoadingAllProjects(false);
    }
  }, [treeResult.unloadedProjectIds, loadProjectIssuesIntoCache]);

  const refresh = useCallback(() => {
    const scope = activeScopeRef.current;
    void loadScopeLinks(scope);
    if (scope.kind === 'project' && scope.id) {
      void loadProjectIssuesIntoCache(scope.id, { showSpinner: true, force: true });
      return;
    }
    setLoading(true);
    setError('');
    loadedMilestoneProjectIdsRef.current.clear();
    void loadDirectory()
      .then(() => {
        const directProjectIds = [...projectsByIdRef.current.values()]
          .filter((p) =>
            scope.kind === 'workspace' ? p.initiativeIds.length === 0 : p.initiativeIds.includes(scope.id),
          )
          .map((p) => p.id);
        void loadMilestonesForProjects(directProjectIds);
        const expandedProjectIds = new Set<string>();
        for (const key of expandedRowKeysRef.current) {
          const pid = projectIdFromRowKey(key);
          if (pid) expandedProjectIds.add(pid);
        }
        return Promise.allSettled(
          [...expandedProjectIds].map((pid) => loadProjectIssuesIntoCache(pid, { showSpinner: false, force: true })),
        );
      })
      .catch((e) => {
        setError((e as Error).message || 'Failed to refresh');
      })
      .finally(() => setLoading(false));
  }, [loadScopeLinks, loadProjectIssuesIntoCache, loadDirectory, loadMilestonesForProjects]);

  /** Zoom is a single continuous px-per-day value; persisted per scope kind */
  const setDayWidth = useCallback((next: number | ((current: number) => number)) => {
    setDayWidthState((current) => {
      const kind = activeScopeRef.current.kind;
      const value = clampDayWidth(typeof next === 'function' ? next(current) : next, defaultDayWidthForScope(kind));
      saveDayWidthForScope(kind, value);
      return value;
    });
  }, []);

  const zoomIn = useCallback(() => setDayWidth((w) => zoomDayWidth(w, ZOOM_STEP)), [setDayWidth]);
  const zoomOut = useCallback(() => setDayWidth((w) => zoomDayWidth(w, 1 / ZOOM_STEP)), [setDayWidth]);

  const timeScale = useMemo(() => deriveTimeScale(dayWidth), [dayWidth]);

  // Shared optimistic field-level mutation pipeline for Issues
  const mutateTaskField = useCallback(
    async ({
      taskUuid,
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

      let foundLocation: 'tasks' | 'unscheduled' | 'external' | 'externalUnscheduled' | null = null;
      let ownerProjectId: string | null = null;
      let foundTask: Task | undefined;

      for (const [pid, loaded] of tasksByProjectIdRef.current.entries()) {
        const tLocal = loaded.tasks.find((t) => t.uuid === taskUuid);
        if (tLocal) {
          foundTask = tLocal;
          foundLocation = 'tasks';
          ownerProjectId = pid;
          break;
        }
        const tUnsched = loaded.unscheduledTasks.find((t) => t.uuid === taskUuid);
        if (tUnsched) {
          foundTask = tUnsched;
          foundLocation = 'unscheduled';
          ownerProjectId = pid;
          break;
        }
        const tExt = loaded.externalTasks.find((t) => t.uuid === taskUuid);
        if (tExt) {
          foundTask = tExt;
          foundLocation = 'external';
          ownerProjectId = pid;
          break;
        }
        const tExtUnsched = loaded.externalUnscheduledTasks.find((t) => t.uuid === taskUuid);
        if (tExtUnsched) {
          foundTask = tExtUnsched;
          foundLocation = 'externalUnscheduled';
          ownerProjectId = pid;
          break;
        }
      }

      if (!foundTask || !ownerProjectId || !foundLocation) return false;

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

      const isPromoteLocal = Boolean(foundLocation === 'unscheduled' && promoteUnscheduled);
      const isPromoteExternal = Boolean(foundLocation === 'externalUnscheduled' && promoteUnscheduled);
      const snapshot = fields(foundTask);
      const appliedTask = isPromoteExternal
        ? { ...apply(foundTask), isUnscheduledExternal: undefined }
        : apply(foundTask);
      const appliedFields = fields(appliedTask);

      const applyToCollection = () => {
        updateAllCachedTasks((loaded) => {
          const hasAny =
            loaded.tasks.some((t) => t.uuid === taskUuid) ||
            loaded.unscheduledTasks.some((t) => t.uuid === taskUuid) ||
            loaded.externalTasks.some((t) => t.uuid === taskUuid) ||
            loaded.externalUnscheduledTasks.some((t) => t.uuid === taskUuid);
          if (!hasAny) return loaded;

          if (isPromoteLocal && loaded.unscheduledTasks.some((t) => t.uuid === taskUuid)) {
            return {
              ...loaded,
              unscheduledTasks: loaded.unscheduledTasks.filter((t) => t.uuid !== taskUuid),
              tasks: loaded.tasks.some((t) => t.uuid === taskUuid)
                ? loaded.tasks.map((t) => (t.uuid === taskUuid ? { ...t, ...appliedFields } : t))
                : [...loaded.tasks, appliedTask],
            };
          }
          if (isPromoteExternal && loaded.externalUnscheduledTasks.some((t) => t.uuid === taskUuid)) {
            return {
              ...loaded,
              externalUnscheduledTasks: loaded.externalUnscheduledTasks.filter((t) => t.uuid !== taskUuid),
              externalTasks: loaded.externalTasks.some((t) => t.uuid === taskUuid)
                ? loaded.externalTasks.map((t) => (t.uuid === taskUuid ? { ...t, ...appliedFields } : t))
                : [...loaded.externalTasks, appliedTask],
            };
          }
          return {
            ...loaded,
            tasks: loaded.tasks.map((t) => (t.uuid === taskUuid ? { ...t, ...appliedFields } : t)),
            unscheduledTasks: loaded.unscheduledTasks.map((t) =>
              t.uuid === taskUuid ? { ...t, ...appliedFields } : t,
            ),
            externalTasks: loaded.externalTasks.map((t) => (t.uuid === taskUuid ? { ...t, ...appliedFields } : t)),
            externalUnscheduledTasks: loaded.externalUnscheduledTasks.map((t) =>
              t.uuid === taskUuid ? { ...t, ...appliedFields } : t,
            ),
          };
        });
      };

      const revertCollection = () => {
        updateAllCachedTasks((loaded) => {
          const hasAny =
            loaded.tasks.some((t) => t.uuid === taskUuid) ||
            loaded.unscheduledTasks.some((t) => t.uuid === taskUuid) ||
            loaded.externalTasks.some((t) => t.uuid === taskUuid) ||
            loaded.externalUnscheduledTasks.some((t) => t.uuid === taskUuid);
          if (!hasAny) return loaded;

          if (isPromoteLocal && loaded.tasks.some((t) => t.uuid === taskUuid)) {
            return {
              ...loaded,
              tasks: loaded.tasks.filter((t) => t.uuid !== taskUuid),
              unscheduledTasks: loaded.unscheduledTasks.some((t) => t.uuid === taskUuid)
                ? loaded.unscheduledTasks.map((t) => (t.uuid === taskUuid ? { ...t, ...snapshot } : t))
                : [...loaded.unscheduledTasks, { ...foundTask!, ...snapshot }],
            };
          }
          if (isPromoteExternal && loaded.externalTasks.some((t) => t.uuid === taskUuid)) {
            return {
              ...loaded,
              externalTasks: loaded.externalTasks.filter((t) => t.uuid !== taskUuid),
              externalUnscheduledTasks: loaded.externalUnscheduledTasks.some((t) => t.uuid === taskUuid)
                ? loaded.externalUnscheduledTasks.map((t) => (t.uuid === taskUuid ? { ...t, ...snapshot } : t))
                : [...loaded.externalUnscheduledTasks, { ...foundTask!, ...snapshot, isUnscheduledExternal: true }],
            };
          }
          return {
            ...loaded,
            tasks: loaded.tasks.map((t) => (t.uuid === taskUuid ? { ...t, ...snapshot } : t)),
            unscheduledTasks: loaded.unscheduledTasks.map((t) => (t.uuid === taskUuid ? { ...t, ...snapshot } : t)),
            externalTasks: loaded.externalTasks.map((t) => (t.uuid === taskUuid ? { ...t, ...snapshot } : t)),
            externalUnscheduledTasks: loaded.externalUnscheduledTasks.map((t) =>
              t.uuid === taskUuid ? { ...t, ...snapshot } : t,
            ),
          };
        });
      };

      applyToCollection();

      const originScopeKey = scopeKeyString(activeScopeRef.current);
      pendingMutations.current++;
      try {
        await persist();
        if (scopeKeyString(activeScopeRef.current) !== originScopeKey) return false;
        const undoId = nextUndoId();
        pushUndoCommand({
          id: undoId,
          targetKey: `task:${taskUuid}`,
          label: `${foundTask.id} ${undoLabel}`,
          revertLocal: revertCollection,
          revertPersist: undoPersist ? () => undoPersist(foundTask!) : null,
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
        revertCollection();
        const msg = (e as Error).message || '';
        if (msg.includes('authentication expired')) {
          toastError('Linear session expired. Reconnecting...');
          onAuthErrorRef.current?.();
        } else {
          toastError(`${failureMessage}: ${msg}`, onRetry);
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
      apply: (proj: ProjectNode) => ProjectNode;
      fields: (proj: ProjectNode) => Partial<ProjectNode>;
      validate?: (proj: ProjectNode) => string | null;
      persist: () => Promise<void>;
      undoPersist?: ((proj: ProjectNode) => Promise<void>) | null;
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

      const snapshot = fields(proj);
      const applied = fields(apply(proj));

      const applyLocal = () => {
        setProjectsById((prev) => {
          const cur = prev.get(projectId);
          if (!cur) return prev;
          const next = new Map(prev);
          next.set(projectId, { ...cur, ...applied });
          return next;
        });
      };

      const revertLocal = () => {
        setProjectsById((prev) => {
          const cur = prev.get(projectId);
          if (!cur) return prev;
          const next = new Map(prev);
          next.set(projectId, { ...cur, ...snapshot });
          return next;
        });
      };

      applyLocal();
      const originScopeKey = scopeKeyString(activeScopeRef.current);
      pendingMutations.current++;
      try {
        await persist();
        if (scopeKeyString(activeScopeRef.current) !== originScopeKey) return false;
        const undoId = nextUndoId();
        pushUndoCommand({
          id: undoId,
          targetKey: `project:${projectId}`,
          label: `${proj.name} ${undoLabel}`,
          revertLocal,
          revertPersist: undoPersist ? () => undoPersist(proj) : null,
          rollbackRevert: applyLocal,
        });
        toast(successMessage, 'success', {
          label: 'Undo',
          onClick: () => void executeUndo(undoId),
        });
        return true;
      } catch (e) {
        if (e instanceof DebounceCancelled) return false;
        revertLocal();
        const msg = (e as Error).message || '';
        if (msg.includes('authentication expired')) {
          toastError('Linear session expired. Reconnecting...');
          onAuthErrorRef.current?.();
        } else {
          toastError(`${failureMessage}: ${msg}`, onRetry);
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
      apply: (init: InitiativeNode) => InitiativeNode;
      fields: (init: InitiativeNode) => Partial<InitiativeNode>;
      validate?: (init: InitiativeNode) => string | null;
      persist: () => Promise<void>;
      undoPersist?: ((init: InitiativeNode) => Promise<void>) | null;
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

      const snapshot = fields(init);
      const applied = fields(apply(init));

      const applyLocal = () => {
        setInitiativesById((prev) => {
          const cur = prev.get(initiativeId);
          if (!cur) return prev;
          const next = new Map(prev);
          next.set(initiativeId, { ...cur, ...applied });
          return next;
        });
      };

      const revertLocal = () => {
        setInitiativesById((prev) => {
          const cur = prev.get(initiativeId);
          if (!cur) return prev;
          const next = new Map(prev);
          next.set(initiativeId, { ...cur, ...snapshot });
          return next;
        });
      };

      applyLocal();
      const originScopeKey = scopeKeyString(activeScopeRef.current);
      pendingMutations.current++;
      try {
        await persist();
        if (scopeKeyString(activeScopeRef.current) !== originScopeKey) return false;
        const undoId = nextUndoId();
        pushUndoCommand({
          id: undoId,
          targetKey: `initiative:${initiativeId}`,
          label: `${init.name} ${undoLabel}`,
          revertLocal,
          revertPersist: undoPersist ? () => undoPersist(init) : null,
          rollbackRevert: applyLocal,
        });
        toast(successMessage, 'success', {
          label: 'Undo',
          onClick: () => void executeUndo(undoId),
        });
        return true;
      } catch (e) {
        if (e instanceof DebounceCancelled) return false;
        revertLocal();
        const msg = (e as Error).message || '';
        if (msg.includes('authentication expired')) {
          toastError('Linear session expired. Reconnecting...');
          onAuthErrorRef.current?.();
        } else {
          toastError(`${failureMessage}: ${msg}`, onRetry);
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
        promoteUnscheduled: true,
        validate: (t) => (t.startDate && newDueDate < t.startDate ? 'Due date cannot be before start date' : null),
        apply: (t) => ({ ...t, due: newDueDate, isDueImplicit: undefined }),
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
        promoteUnscheduled: true,
        validate: () => (newStartDate && newStartDate > newDueDate ? 'Start date cannot be after due date' : null),
        apply: (t) => ({ ...t, due: newDueDate, startDate: newStartDate, isDueImplicit: undefined }),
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
          validate: (p) => (p.startDate && newDueDate < p.startDate ? 'Target date cannot be before start date' : null),
          apply: (p) => ({ ...p, targetDate: newDueDate, targetDateResolution: null }),
          fields: (p) => ({ targetDate: p.targetDate, targetDateResolution: p.targetDateResolution }),
          persist: () =>
            updateProjectSchedule(linearTokenRef.current, row.uuid, {
              targetDate: newDueDate,
              targetDateResolution: null,
            }),
          undoPersist: (p) =>
            updateProjectSchedule(linearTokenRef.current, row.uuid, {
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
        validate: (i) => (i.startDate && newDueDate < i.startDate ? 'Target date cannot be before start date' : null),
        apply: (i) => ({ ...i, targetDate: newDueDate, targetDateResolution: null }),
        fields: (i) => ({ targetDate: i.targetDate, targetDateResolution: i.targetDateResolution }),
        persist: () =>
          updateInitiativeSchedule(linearTokenRef.current, row.uuid, {
            targetDate: newDueDate,
            targetDateResolution: null,
          }),
        undoPersist: (i) =>
          updateInitiativeSchedule(linearTokenRef.current, row.uuid, {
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
          undoPersist: (p) =>
            updateProjectSchedule(linearTokenRef.current, row.uuid, {
              startDate: p.startDate,
              startDateResolution: p.startDateResolution,
            }),
          successMessage: newStartDate ? 'Start date updated' : 'Start date cleared',
          undoLabel: 'start date',
          failureMessage: 'Failed to update project start date',
          onRetry: () => rescheduleNodeStart(row, newStartDate),
        });
      }
      return mutateInitiativeField({
        initiativeId: row.uuid,
        validate: (i) =>
          newStartDate && i.targetDate && newStartDate > i.targetDate ? 'Start date cannot be after target date' : null,
        apply: (i) => ({ ...i, startDate: newStartDate }),
        fields: (i) => ({ startDate: i.startDate }),
        persist: () => updateInitiativeSchedule(linearTokenRef.current, row.uuid, { startDate: newStartDate }),
        undoPersist: (i) => updateInitiativeSchedule(linearTokenRef.current, row.uuid, { startDate: i.startDate }),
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
      const applySnap = (t: Task, p: ScheduleSnap): Task => ({
        ...t,
        ...(p.startDate ? { startDate: p.startDate } : {}),
        ...(p.due ? { due: p.due, isDueImplicit: undefined } : {}),
      });

      updateAllCachedTasks((loaded) => {
        if (!loaded.tasks.some((t) => planByUuid.has(t.uuid))) return loaded;
        return {
          ...loaded,
          tasks: loaded.tasks.map((t) => (planByUuid.has(t.uuid) ? applySnap(t, planByUuid.get(t.uuid)!) : t)),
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
          updateAllCachedTasks((loaded) => ({
            ...loaded,
            tasks: loaded.tasks.map((t) => {
              const applied = failedByUuid.get(t.uuid);
              if (!applied) return t;
              const original = applied.task;
              const snap = planByUuid.get(t.uuid)!;
              return {
                ...t,
                ...(snap.startDate && !applied.startDate ? { startDate: original.startDate } : {}),
                ...(snap.due && !applied.due ? { due: original.due, isDueImplicit: original.isDueImplicit } : {}),
              };
            }),
          }));
          toastError(
            `Could not fully move ${failed.length} ${failed.length === 1 ? 'task' : 'tasks'} off ${added.label}`,
          );
        }
        if (scopeKeyString(activeScopeRef.current) !== originScopeKey) return [];
        if (saved.length === 0) return [];

        const undoId = nextUndoId();
        const savedByUuid = new Map(saved.map((p) => [p.task.uuid, p]));
        pushUndoCommand({
          id: undoId,
          targetKey: `snap:${added.label}`,
          label: `${saved.length} ${saved.length === 1 ? 'task' : 'tasks'} moved off ${added.label}`,
          revertLocal: () => {
            updateAllCachedTasks((loaded) => ({
              ...loaded,
              tasks: loaded.tasks.map((t) => {
                const p = savedByUuid.get(t.uuid);
                if (!p) return t;
                const original = p.task;
                return {
                  ...t,
                  ...(p.startDate ? { startDate: original.startDate } : {}),
                  ...(p.due ? { due: original.due, isDueImplicit: original.isDueImplicit } : {}),
                };
              }),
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
              tasks: loaded.tasks.map((t) => {
                const p = savedByUuid.get(t.uuid);
                if (!p) return t;
                return {
                  ...t,
                  ...(p.startDate ? { startDate: p.startDate } : {}),
                  ...(p.due ? { due: p.due, isDueImplicit: undefined } : {}),
                };
              }),
            }));
          },
        });
        toast(
          `${added.label} added: moved ${saved.length} ${saved.length === 1 ? 'task' : 'tasks'} to the next workday`,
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

  // Optimistic milestone move (works across single-project and multi-project initiative views)
  const updateMilestoneDate = useCallback(
    async (milestoneId: string, newTargetDate: string) => {
      const token = linearTokenRef.current;
      if (!token) return;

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
      if (!ownerProjectId || !milestone) return;

      const prevTargetDate = milestone.targetDate;
      const setLocalMilestone = (targetDate: string | null) => {
        setProjectsById((prev) => {
          const cur = prev.get(ownerProjectId!);
          if (!cur) return prev;
          const next = new Map(prev);
          next.set(ownerProjectId!, {
            ...cur,
            milestones: cur.milestones.map((m) => (m.id === milestoneId ? { ...m, targetDate } : m)),
          });
          return next;
        });
      };

      setLocalMilestone(newTargetDate);

      const originScopeKey = scopeKeyString(activeScopeRef.current);
      pendingMutations.current++;
      try {
        await updateMilestoneTargetDate(token, milestoneId, newTargetDate);
        if (scopeKeyString(activeScopeRef.current) !== originScopeKey) return;
        const undoId = nextUndoId();
        pushUndoCommand({
          id: undoId,
          targetKey: `milestone:${milestoneId}`,
          label: `${milestone.name} moved`,
          revertLocal: () => setLocalMilestone(prevTargetDate),
          revertPersist: () => updateMilestoneTargetDate(linearTokenRef.current, milestoneId, prevTargetDate ?? null),
          rollbackRevert: () => setLocalMilestone(newTargetDate),
        });
        toast(`${milestone.name} moved`, 'success', {
          label: 'Undo',
          onClick: () => void executeUndo(undoId),
        });
      } catch (e) {
        if (e instanceof DebounceCancelled) return;
        setLocalMilestone(prevTargetDate);
        const msg = (e as Error).message || '';
        if (msg.includes('authentication expired')) {
          toastError('Linear session expired. Reconnecting...');
          onAuthErrorRef.current?.();
        } else {
          toastError(`Failed to move milestone: ${msg}`, () => updateMilestoneDate(milestoneId, newTargetDate));
        }
      } finally {
        pendingMutations.current--;
      }
    },
    [pushUndoCommand, executeUndo],
  );

  const editTaskField = useCallback(
    (params: {
      taskUuid: string;
      apply: (task: Task) => Task;
      fields: (task: Task) => Partial<Task>;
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

  const setProjectStatus = useCallback(
    async (projectId: string, nextStatus: ProjectStatus): Promise<boolean> => {
      const proj = projectsByIdRef.current.get(projectId);
      if (!proj || proj.statusId === nextStatus.id) return false;
      const nextType = normalizeProjectStatusType(nextStatus.type);
      const completedAt = nextType === 'completed' ? proj.completedAt || new Date().toISOString() : undefined;
      return mutateProjectField({
        projectId,
        apply: (p) => ({ ...p, status: nextStatus.name, statusId: nextStatus.id, statusType: nextType, completedAt }),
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

  const setInitiativeStatus = useCallback(
    async (initiativeId: string, nextStatus: InitiativeStatus): Promise<boolean> => {
      const init = initiativesByIdRef.current.get(initiativeId);
      if (!init || init.status === nextStatus) return false;
      const nextType = normalizeInitiativeStatusType(nextStatus);
      const completedAt = nextType === 'completed' ? init.completedAt || new Date().toISOString() : undefined;
      return mutateInitiativeField({
        initiativeId,
        apply: (i) => ({ ...i, status: nextStatus, statusType: nextType, completedAt }),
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
          const nextTasks = applyAdd(loaded.tasks);
          const nextUnsched = applyAdd(loaded.unscheduledTasks);
          let nextExt = applyAdd(loaded.externalTasks);
          const extUuids = new Set(nextExt.map((t) => t.uuid));
          const toAddExt: Task[] = [];
          if (sourceWasExternal && !sourceTask.isUnscheduledExternal && !extUuids.has(sourceTask.uuid)) {
            toAddExt.push(sourceTask);
          }
          if (targetWasExternal && !targetTask.isUnscheduledExternal && !extUuids.has(targetTask.uuid)) {
            toAddExt.push(targetTask);
          }
          if (toAddExt.length > 0) nextExt = applyAdd([...nextExt, ...toAddExt]);

          let nextExtUnsched = applyAdd(loaded.externalUnscheduledTasks);
          const extUnschedUuids = new Set(nextExtUnsched.map((t) => t.uuid));
          const toAddExtU: Task[] = [];
          if (sourceWasExternal && sourceTask.isUnscheduledExternal && !extUnschedUuids.has(sourceTask.uuid)) {
            toAddExtU.push(sourceTask);
          }
          if (targetWasExternal && targetTask.isUnscheduledExternal && !extUnschedUuids.has(targetTask.uuid)) {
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
          let nextExt = applyAdd(loaded.externalTasks);
          const extUuids = new Set(nextExt.map((t) => t.uuid));
          const toAddExt: Task[] = [];
          if (sourceWasExternal && !sourceTask.isUnscheduledExternal && !extUuids.has(sourceTask.uuid)) {
            toAddExt.push(sourceTask);
          }
          if (targetWasExternal && !targetTask.isUnscheduledExternal && !extUuids.has(targetTask.uuid)) {
            toAddExt.push(targetTask);
          }
          if (toAddExt.length > 0) nextExt = applyAdd([...nextExt, ...toAddExt]);

          let nextExtUnsched = applyAdd(loaded.externalUnscheduledTasks);
          const extUnschedUuids = new Set(nextExtUnsched.map((t) => t.uuid));
          const toAddExtU: Task[] = [];
          if (sourceWasExternal && sourceTask.isUnscheduledExternal && !extUnschedUuids.has(sourceTask.uuid)) {
            toAddExtU.push(sourceTask);
          }
          if (targetWasExternal && targetTask.isUnscheduledExternal && !extUnschedUuids.has(targetTask.uuid)) {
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

      const targetProjectIdForCache = anchorTask.projectId || activeScopeRef.current.id || '';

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
        fetchResults.forEach((res, idx) => {
          const requestedId = toFetch[idx];
          if (res.status === 'rejected') {
            const msg = (res.reason as Error)?.message || String(res.reason || 'Failed to load issue');
            if (msg.includes('authentication expired')) {
              authExpiredDuringLookup = true;
            }
            failed.push({ id: requestedId, reason: msg });
            return;
          }

          const { task, projectSummary } = res.value;
          const accepted = tryValidateCandidate(task, true);
          if (!accepted) return;

          const latestPair = validPairs[validPairs.length - 1];
          if (latestPair.addedTask) {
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
        });

        if (authExpiredDuringLookup) {
          toastError('Linear session expired. Reconnecting...');
          onAuthErrorRef.current?.();
        }
      }

      if (validPairs.length === 0) {
        return { added: [], failed };
      }

      const addedProjectSummaries = [...addedProjectSummariesMap.values()];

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
          };
        });
      }

      if (addedProjectSummaries.length > 0) {
        setExternalProjects((prev) => {
          const existingIds = new Set(prev.map((p) => p.id));
          const toAdd = addedProjectSummaries.filter((p) => !existingIds.has(p.id));
          if (toAdd.length === 0) return prev;
          return [...prev, ...toAdd].sort(
            (a, b) => a.name.localeCompare(b.name, undefined, { sensitivity: 'base' }) || a.id.localeCompare(b.id),
          );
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

        persistResults.forEach((res, idx) => {
          const pair = validPairs[idx];
          if (res.status === 'fulfilled') {
            succeededPairs.push(pair);
          } else {
            failedPairs.push(pair);
            const msg = (res.reason as Error)?.message || String(res.reason || 'Failed to create relation');
            if (msg.includes('authentication expired')) {
              authExpiredDuringPersist = true;
            }
            failed.push({ id: pair.counterpartyId, reason: msg });
          }
        });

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

        if (succeededPairs.length > 0) {
          const undoId = nextUndoId();
          const targetKey =
            succeededPairs.length === 1
              ? `relation:${succeededPairs[0].sourceTask.id}:${succeededPairs[0].targetTask.id}`
              : `relations-batch:${undoId}`;
          const label =
            succeededPairs.length === 1
              ? `${succeededPairs[0].sourceTask.id} blocks ${succeededPairs[0].targetTask.id}`
              : `${succeededPairs.length} dependencies on ${anchorTask.id}`;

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
              ? `${succeededPairs[0].sourceTask.id} now blocks ${succeededPairs[0].targetTask.id}${hiddenSuffix}`
              : `Added ${succeededPairs.length} dependencies to ${anchorTask.id}${hiddenSuffix}`;

          toast(toastMsg, 'success', {
            label: 'Undo',
            onClick: () => void executeUndo(undoId),
          });
        }

        return { added: succeededPairs.map((p) => p.counterpartyId), failed };
      } finally {
        pendingMutations.current--;
      }
    },
    [updateAllCachedTasks, updateProjectTasksInCache, pushUndoCommand, executeUndo],
  );

  // Initial load when token is available
  useEffect(() => {
    if (!linearToken || initialLoadDone.current) return;
    initialLoadDone.current = true;

    (async () => {
      try {
        const { initiatives: loadedInits, projects: loadedProjs } = await loadDirectory();
        if (!loadedInits.length && !loadedProjs.length) return;

        const searchStr = buildInitialSearchString(requestedScopeOrProjectId);
        const savedScope = loadSavedScope();
        let savedProjectId: string | null = null;
        try {
          savedProjectId = localStorage.getItem(SELECTED_PROJECT_STORAGE_KEY);
        } catch {
          // ignore
        }

        const resolved = resolveActiveScope(loadedInits, loadedProjs, searchStr, savedScope, savedProjectId);
        activeScopeRef.current = resolved;
        setActiveScope(resolved);
        setDayWidthState(loadDayWidthForScope(resolved.kind));
        saveSelectedScope(resolved);

        void loadScopeLinks(resolved);
        if (resolved.kind === 'project' && resolved.id) {
          await loadProjectIssuesIntoCache(resolved.id, { showSpinner: true });
        } else {
          const directProjectIds = loadedProjs
            .filter((p) =>
              resolved.kind === 'workspace' ? p.initiativeIds.length === 0 : p.initiativeIds.includes(resolved.id),
            )
            .map((p) => p.id);
          await loadMilestonesForProjects(directProjectIds);
        }
      } catch (e) {
        setError((e as Error).message);
      }
    })();
  }, [
    linearToken,
    requestedScopeOrProjectId,
    loadDirectory,
    loadScopeLinks,
    loadProjectIssuesIntoCache,
    loadMilestonesForProjects,
  ]);

  const currentOrigin = typeof window !== 'undefined' ? window.location.origin : '';

  const isLinkedInLinear = useMemo(() => {
    if (activeScope.kind === 'workspace' || !activeScope.id || !currentOrigin) return false;
    const targetUrl = buildEntityDeepLink(currentOrigin, { kind: activeScope.kind, id: activeScope.id });
    return Boolean(findActiveExternalLink(projectExternalLinks, targetUrl));
  }, [activeScope, currentOrigin, projectExternalLinks]);

  const addProjectLinkToLinear = useCallback(async () => {
    const scope = activeScopeRef.current;
    if (!linearToken || scope.kind === 'workspace' || !scope.id || !currentOrigin) return;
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
    if (!linearToken || (activeScope.kind !== 'workspace' && !activeScope.id)) return;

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
      if ((e.ctrlKey || e.metaKey) && e.key === 'z' && !e.shiftKey) {
        const tag = (e.target as HTMLElement).tagName;
        if (tag === 'INPUT' || tag === 'TEXTAREA') return;
        e.preventDefault();
        void undo();
      }
    };
    document.addEventListener('keydown', handler);
    return () => document.removeEventListener('keydown', handler);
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
    renameTask,
    // Unified & Project/Initiative mutations
    rescheduleNode,
    rescheduleNodeStart,
    rescheduleNodeRange,
    setProjectStatus,
    setProjectLead,
    renameProject,
    setInitiativeStatus,
    setInitiativeOwner,
    renameInitiative,
    createRelation,
    createRelationsByIdentifiers,
    removeRelation,
    reorderTask,
    undo,
  };
}
