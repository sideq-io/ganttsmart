import { lazy, Suspense, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import AuthPage from '@/components/AuthPage';
import ErrorBoundary from '@/components/ErrorBoundary';
import KeycloakAuthPage from '@/components/KeycloakAuthPage';
import FilterBar from '@/components/FilterBar';
import GanttChart from '@/components/GanttChart';
import Header from '@/components/Header';
import LinearConnect from '@/components/LinearConnect';
import Onboarding from '@/components/Onboarding';
import StatsRow from '@/components/StatsRow';
import SessionExpired from '@/components/SessionExpired';
import ToastContainer from '@/components/Toast';
import { toastError, toastSuccess } from '@/components/toastStore';
import {
  closeDetailPanel,
  mountDetailPanelHost,
  openDetailPanel,
  setBaselinesForPanel,
  setDetailPanelExternalEditState,
  setDetailPanelDaysOff,
  setDetailPanelInitiativeMap,
  setDetailPanelProjectMap,
  setDetailPanelProjectSelectHandler,
  setDetailPanelScopeSelectHandler,
  setDetailPanelTaskMap,
  setRemoveRelationHandler,
} from '@/components/detailPanelStore';
import {
  closeMilestonePanel,
  mountMilestonePanelHost,
  setMilestoneDateHandler,
} from '@/components/milestonePanelStore';
import { classifyMilestones } from '@/utils/milestones';
import { backend } from '@/backend';
import { fetchViewer } from '@/api/linear';
import { useAuth } from '@/hooks/useAuth';
import { useLinearData } from '@/hooks/useLinearData';
import { useDaysOff } from '@/hooks/useDaysOff';
import { usePlanningHistory } from '@/hooks/usePlanningHistory';
import { useTheme } from '@/hooks/useTheme';
import type {
  GanttRowItem,
  InitiativeStatus,
  InlineEditHandlers,
  NewDayOff,
  ProjectStatus,
  ProjectSummary,
  RowInlineEditHandlers,
  Task,
  WorkflowState,
} from '@/types';
import {
  clearPendingOAuthProject,
  peekPendingOAuthProject,
  readRequestedScope,
  syncScopeQueryParam,
} from '@/utils/projectDeepLink';
import { loadVisibleColumns, type ColumnKey } from '@/utils/scheduleColumns';
import { hasActiveRowFilters } from '@/utils/tasks';

const DetailPanel = lazy(() => import('@/components/DetailPanel'));
const MilestonePanel = lazy(() => import('@/components/MilestonePanel'));
const DaysOffDialog = lazy(() => import('@/components/DaysOffDialog'));

const EMPTY_EXTERNAL_PROJECTS: ProjectSummary[] = [];
const EMPTY_TASKS: Task[] = [];

function GanttView({
  linearToken,
  onDisconnectLinear,
  onLinearAuthError,
  onSignOut,
}: {
  linearToken: string;
  onDisconnectLinear: () => void | Promise<void>;
  onLinearAuthError: () => Promise<void>;
  onSignOut: () => void;
}) {
  const { theme, setTheme } = useTheme();
  const [searchParams, setSearchParams] = useSearchParams();
  const [initialRequestedScope] = useState(() => {
    const req = readRequestedScope(searchParams.toString());
    if (req) return req;
    const pendingProj = peekPendingOAuthProject();
    return pendingProj ? { kind: 'project' as const, value: pendingProj } : null;
  });

  useEffect(() => {
    clearPendingOAuthProject();
  }, []);

  const [showOnboarding, setShowOnboarding] = useState(() => {
    return !localStorage.getItem('gantt_onboarding_done');
  });

  const [userName, setUserName] = useState<string>('');

  useEffect(() => {
    setUserName('');
    if (!linearToken) {
      return;
    }
    let cancelled = false;
    fetchViewer(linearToken)
      .then((viewer) => {
        if (!cancelled) {
          setUserName(viewer?.name ?? '');
        }
      })
      .catch(() => {
        if (!cancelled) {
          setUserName('');
        }
      });
    return () => {
      cancelled = true;
    };
  }, [linearToken]);

  const {
    initiatives,
    initiativesById,
    projectNodes,
    projectsById,
    activeScope,
    preferredInitiativePath,
    selectScope,
    toggleExpanded,
    rows,
    unscheduledRows,
    hiddenInto,
    memberProjectIds,
    unloadedProjectIds,
    loadedPrimaryTasks,
    loadingAllProjects,
    loadAllScopeProjects,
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
    reschedule,
    rescheduleStart,
    rescheduleRange,
    rescheduleNode,
    rescheduleNodeStart,
    rescheduleNodeRange,
    snapTasksToDaysOff,
    updateMilestoneDate,
    loadTeamWorkflowStates,
    loadAssignableUsers,
    loadProjectStatusList,
    setTaskStatus,
    setTaskAssignee,
    setTaskPriority,
    renameTask,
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
  } = useLinearData(linearToken, onLinearAuthError, initialRequestedScope);

  // Keep ?project= / ?initiative= / ?scope=workspace synchronized in the URL
  const searchParamsRef = useRef(searchParams);
  searchParamsRef.current = searchParams;

  useEffect(() => {
    if (activeScope.kind !== 'workspace' && !activeScope.id) return;
    const next = syncScopeQueryParam(activeScope, searchParamsRef.current);
    if (next) setSearchParams(next, { replace: true });
  }, [activeScope, setSearchParams]);

  // Planning history: track baselines keyed by each issue's own task.projectId
  const historyProjectIds = useMemo(
    () => (activeScope.kind === 'project' ? (selectedProjectId ? [selectedProjectId] : []) : [...memberProjectIds]),
    [activeScope.kind, selectedProjectId, memberProjectIds],
  );
  const { baselines, syncBaselines, logChange, logStatusTransition } = usePlanningHistory(historyProjectIds);

  // Plan vs Actual overlay (dashed baseline ghost bars) — user preference, persisted
  const [showBaselines, setShowBaselines] = useState(() => localStorage.getItem('gantt_show_baselines') !== '0');
  const [selectedColumns, setSelectedColumns] = useState<ColumnKey[]>(loadVisibleColumns);
  const handleShowBaselinesChange = useCallback((show: boolean) => {
    setShowBaselines(show);
    localStorage.setItem('gantt_show_baselines', show ? '1' : '0');
  }, []);

  // Sync baselines whenever primary tasks load
  useEffect(() => {
    if (loadedPrimaryTasks.length > 0) syncBaselines(loadedPrimaryTasks);
  }, [loadedPrimaryTasks, syncBaselines]);

  // Wrap reschedule to log due date changes
  const rescheduleWithHistory = useCallback(
    async (taskUuid: string, newDueDate: string) => {
      const task = allKnownTasks.find((t) => t.uuid === taskUuid);
      const success = await reschedule(taskUuid, newDueDate);
      if (success && task) logChange(task.id, 'due_date', task.due, newDueDate, task.projectId);
    },
    [reschedule, allKnownTasks, logChange],
  );

  // Wrap rescheduleStart to log start date changes
  const rescheduleStartWithHistory = useCallback(
    async (taskUuid: string, newStartDate: string | null) => {
      const task = allKnownTasks.find((t) => t.uuid === taskUuid);
      const success = await rescheduleStart(taskUuid, newStartDate);
      if (success && task) logChange(task.id, 'start_date', task.startDate, newStartDate, task.projectId);
    },
    [rescheduleStart, allKnownTasks, logChange],
  );

  // Wrap rescheduleRange to log both date changes on whole-bar moves
  const rescheduleRangeWithHistory = useCallback(
    async (taskUuid: string, newDueDate: string, newStartDate: string | null) => {
      const task = allKnownTasks.find((t) => t.uuid === taskUuid);
      const success = await rescheduleRange(taskUuid, newDueDate, newStartDate);
      if (success && task) {
        if (task.due !== newDueDate) logChange(task.id, 'due_date', task.due, newDueDate, task.projectId);
        if (task.startDate !== newStartDate)
          logChange(task.id, 'start_date', task.startDate, newStartDate, task.projectId);
      }
    },
    [rescheduleRange, allKnownTasks, logChange],
  );

  const rescheduleRowWithHistory = useCallback(
    async (row: GanttRowItem, newDueDate: string) => {
      if (row.kind === 'issue') {
        await rescheduleWithHistory(row.uuid, newDueDate);
      } else {
        await rescheduleNode(row, newDueDate);
      }
    },
    [rescheduleWithHistory, rescheduleNode],
  );

  const rescheduleStartRowWithHistory = useCallback(
    async (row: GanttRowItem, newStartDate: string | null) => {
      if (row.kind === 'issue') {
        await rescheduleStartWithHistory(row.uuid, newStartDate);
      } else {
        await rescheduleNodeStart(row, newStartDate);
      }
    },
    [rescheduleStartWithHistory, rescheduleNodeStart],
  );

  const rescheduleRangeRowWithHistory = useCallback(
    async (row: GanttRowItem, newDueDate: string, newStartDate: string | null) => {
      if (row.kind === 'issue') {
        await rescheduleRangeWithHistory(row.uuid, newDueDate, newStartDate);
      } else {
        await rescheduleNodeRange(row, newDueDate, newStartDate);
      }
    },
    [rescheduleRangeWithHistory, rescheduleNodeRange],
  );

  // Shared days off calendar. Adding an entry snaps affected tasks off the new days.
  const daysOff = useDaysOff();
  const [showDaysOff, setShowDaysOff] = useState(false);
  const openDaysOff = useCallback(() => setShowDaysOff(true), []);
  const closeDaysOff = useCallback(() => setShowDaysOff(false), []);

  const handleAddDayOff = useCallback(
    async (input: NewDayOff) => {
      const added = await daysOff.add(input);
      void snapTasksToDaysOff([...daysOff.entries, added], added)
        .then((snapped) => {
          if (snapped.length === 0) toastSuccess(`Added ${added.label}`);
          for (const { task, startDate, due } of snapped) {
            if (due) logChange(task.id, 'due_date', task.due, due, task.projectId);
            if (startDate) logChange(task.id, 'start_date', task.startDate, startDate, task.projectId);
          }
        })
        .catch(() => {});
    },
    [daysOff, snapTasksToDaysOff, logChange],
  );

  useEffect(() => {
    setDetailPanelDaysOff(daysOff.entries);
    return () => setDetailPanelDaysOff([]);
  }, [daysOff.entries]);

  // Inline cell edits (status dropdown, assignee dropdown, title rename) log to planning history on success
  const inlineEdit = useMemo<InlineEditHandlers>(
    () => ({
      loadWorkflowStates: loadTeamWorkflowStates,
      loadAssignableUsers,
      setStatus: async (taskUuid, state) => {
        const task = allKnownTasks.find((t) => t.uuid === taskUuid);
        const saved = await setTaskStatus(taskUuid, state);
        if (task && saved) logStatusTransition(task.id, task.status, state.name, task.projectId);
      },
      setAssignee: async (taskUuid, user) => {
        const task = allKnownTasks.find((t) => t.uuid === taskUuid);
        const saved = await setTaskAssignee(taskUuid, user);
        if (task && saved) logChange(task.id, 'assignee', task.assignee, user?.name ?? 'Unassigned', task.projectId);
      },
      setPriority: async (taskUuid, priorityVal) => {
        const task = allKnownTasks.find((t) => t.uuid === taskUuid);
        const saved = await setTaskPriority(taskUuid, priorityVal);
        if (task && saved)
          logChange(task.id, 'priority', String(task.priorityVal), String(priorityVal), task.projectId);
      },
      renameTask: async (taskUuid, title) => {
        const task = allKnownTasks.find((t) => t.uuid === taskUuid);
        const saved = await renameTask(taskUuid, title);
        if (task && saved) logChange(task.id, 'title', task.title, title.trim(), task.projectId);
      },
    }),
    [
      allKnownTasks,
      loadTeamWorkflowStates,
      loadAssignableUsers,
      setTaskStatus,
      setTaskAssignee,
      setTaskPriority,
      renameTask,
      logStatusTransition,
      logChange,
    ],
  );

  const rowInlineEdit = useMemo<RowInlineEditHandlers>(
    () => ({
      loadWorkflowStates: loadTeamWorkflowStates,
      loadAssignableUsers,
      loadProjectStatuses: loadProjectStatusList,
      setStatus: async (row, stateOrStatus) => {
        if (row.kind === 'issue') {
          await inlineEdit.setStatus(row.uuid, stateOrStatus as WorkflowState);
        } else if (row.kind === 'project') {
          await setProjectStatus(row.uuid, stateOrStatus as ProjectStatus);
        } else {
          await setInitiativeStatus(row.uuid, stateOrStatus as InitiativeStatus);
        }
      },
      setAssignee: async (row, user) => {
        if (row.kind === 'issue') {
          await inlineEdit.setAssignee(row.uuid, user);
        } else if (row.kind === 'project') {
          await setProjectLead(row.uuid, user);
        } else {
          await setInitiativeOwner(row.uuid, user);
        }
      },
      setPriority: async (row, priorityVal) => {
        if (row.kind === 'issue') {
          await inlineEdit.setPriority?.(row.uuid, priorityVal);
        } else if (row.kind === 'project') {
          await setProjectPriority(row.uuid, priorityVal);
        } else {
          await setInitiativePriority(row.uuid, priorityVal);
        }
      },
      renameRow: async (row, title) => {
        if (row.kind === 'issue') {
          await inlineEdit.renameTask(row.uuid, title);
        } else if (row.kind === 'project') {
          await renameProject(row.uuid, title);
        } else {
          await renameInitiative(row.uuid, title);
        }
      },
    }),
    [
      loadTeamWorkflowStates,
      loadAssignableUsers,
      loadProjectStatusList,
      inlineEdit,
      setProjectStatus,
      setInitiativeStatus,
      setProjectLead,
      setInitiativeOwner,
      setProjectPriority,
      setInitiativePriority,
      renameProject,
      renameInitiative,
    ],
  );

  const handleOpenRowDetail = useCallback(
    (row: GanttRowItem) => {
      if (row.kind === 'issue') {
        const task = allKnownTasks.find((t) => t.uuid === row.uuid);
        if (task) openDetailPanel({ kind: 'issue', data: task });
        return;
      }
      if (row.kind === 'project') {
        const proj = projectsById.get(row.uuid);
        if (proj) openDetailPanel({ kind: 'project', data: proj });
        return;
      }
      const init = initiativesById.get(row.uuid);
      if (init) openDetailPanel({ kind: 'initiative', data: init });
    },
    [allKnownTasks, projectsById, initiativesById],
  );

  // Register host mounts for lazy DetailPanel and MilestonePanel so clicks before chunk load are buffered
  useEffect(() => mountDetailPanelHost(), []);
  useEffect(() => mountMilestonePanelHost(), []);

  // Register the remove handler for DetailPanel's × buttons
  useEffect(() => {
    setRemoveRelationHandler(removeRelation);
    return () => setRemoveRelationHandler(null);
  }, [removeRelation]);

  // Register the date handler for MilestonePanel's date picker
  useEffect(() => {
    setMilestoneDateHandler(updateMilestoneDate);
    return () => setMilestoneDateHandler(null);
  }, [updateMilestoneDate]);

  // Keep DetailPanel's baselines, task/project/initiative lookup, scope jump, and external edit toggle in sync
  useEffect(() => {
    setBaselinesForPanel(baselines);
  }, [baselines]);

  useEffect(() => {
    setDetailPanelTaskMap(allKnownTasks);
  }, [allKnownTasks]);

  useEffect(() => {
    setDetailPanelProjectMap(projectNodes);
  }, [projectNodes]);

  useEffect(() => {
    setDetailPanelInitiativeMap(initiatives);
  }, [initiatives]);

  const classifiedMilestones = useMemo(
    () =>
      classifyMilestones({
        milestones,
        tasks,
        unscheduledTasks,
        projectTargetDate,
      }),
    [milestones, tasks, unscheduledTasks, projectTargetDate],
  );

  const statusTypeByStatus = useMemo(() => {
    const map = new Map<string, string>();
    for (const t of allKnownTasks) {
      if (t.status && t.statusType) {
        map.set(t.status, t.statusType);
      }
    }
    for (const r of rows) {
      if (r.status && r.statusType && !map.has(r.status)) {
        map.set(r.status, r.statusType);
      }
    }
    return map;
  }, [allKnownTasks, rows]);

  useEffect(() => {
    setDetailPanelProjectSelectHandler(selectProject);
    setDetailPanelScopeSelectHandler(selectScope);
    return () => {
      setDetailPanelProjectSelectHandler(null);
      setDetailPanelScopeSelectHandler(null);
    };
  }, [selectProject, selectScope]);

  useEffect(() => {
    closeDetailPanel();
    closeMilestonePanel();
  }, [activeScope.kind, activeScope.id]);

  useEffect(() => {
    setDetailPanelExternalEditState(allowExternalEdits, setAllowExternalEdits);
    return () => setDetailPanelExternalEditState(false, null);
  }, [allowExternalEdits, setAllowExternalEdits]);

  // Keyboard shortcuts
  useEffect(() => {
    const handler = (e: KeyboardEvent) => {
      if (e.defaultPrevented) return;
      const target = e.target as HTMLElement | null;
      if (target?.closest('[role="dialog"]') || document.querySelector('[role="dialog"]')) return;
      // Inline cell editors (title input, status/assignee menus) own the keyboard while open
      if (target?.closest('[data-inline-edit], [data-inline-menu]') || document.querySelector('[data-inline-menu]')) {
        return;
      }
      const tag = target?.tagName;
      if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT' || target?.isContentEditable) {
        if (e.key === 'Escape' && tag === 'INPUT') {
          setFilters({ ...filters, search: '' });
          target?.blur();
        }
        return;
      }
      if (e.key === 'r' && !e.ctrlKey && !e.metaKey) refresh();
      if (e.key === '+' || e.key === '=') zoomIn();
      if (e.key === '-' || e.key === '_') zoomOut();
    };
    document.addEventListener('keydown', handler);
    return () => document.removeEventListener('keydown', handler);
  }, [refresh, filters, setFilters, zoomIn, zoomOut]);

  const ganttTasks = useMemo(
    () =>
      activeScope.kind === 'project'
        ? displayTasks
        : [...loadedPrimaryTasks, ...(showExternal ? externalTasks : EMPTY_TASKS)],
    [activeScope.kind, displayTasks, loadedPrimaryTasks, showExternal, externalTasks],
  );

  const completeOnboarding = () => {
    setShowOnboarding(false);
    localStorage.setItem('gantt_onboarding_done', '1');
  };

  return (
    <div className="h-screen flex flex-col bg-bg-primary overflow-hidden print:h-auto print:block print:overflow-visible">
      {showOnboarding && <Onboarding onComplete={completeOnboarding} />}

      <Header
        projectName={projectName}
        entityName={projectName}
        loading={loading}
        lastSynced={lastSynced}
        userName={userName}
        onRefresh={refresh}
        onDisconnectLinear={onDisconnectLinear}
        onSignOut={onSignOut}
        theme={theme}
        onThemeChange={setTheme}
        projectId={selectedProjectId}
        projects={projects}
        onSelectProject={selectProject}
        activeScope={activeScope}
        initiatives={initiatives}
        projectNodes={projectNodes}
        preferredInitiativePath={preferredInitiativePath}
        onSelectScope={selectScope}
        linearToken={linearToken}
        linearProjectUrl={linearProjectUrl}
        isLinkedInLinear={isLinkedInLinear}
        linkingToLinear={linkingToLinear}
        onAddToLinear={addProjectLinkToLinear}
        onOpenDaysOff={openDaysOff}
        daysOffCount={daysOff.entries.length}
      />

      <FilterBar
        assignees={assignees}
        statuses={statuses}
        statusTypeByStatus={statusTypeByStatus}
        filters={filters}
        onFiltersChange={setFilters}
        showBaselines={showBaselines}
        onShowBaselinesChange={handleShowBaselinesChange}
        externalCount={externalTasks.length}
        showExternal={showExternal}
        onShowExternalChange={setShowExternal}
        allowExternalEdits={allowExternalEdits}
        onAllowExternalEditsChange={setAllowExternalEdits}
        statusColumnHidden={!selectedColumns.includes('status')}
        showLegendButton
        unloadedProjectCount={activeScope.kind !== 'project' ? unloadedProjectIds.length : 0}
        loadingAllProjects={loadingAllProjects}
        onLoadAllProjects={loadAllScopeProjects}
        searchPlaceholder={activeScope.kind === 'project' ? 'Search tasks…' : 'Search items…'}
      />

      <StatsRow
        tasks={filteredTasks}
        unscheduledTasks={unscheduledTasks}
        classifiedMilestones={classifiedMilestones}
        rows={activeScope.kind !== 'project' ? rows : undefined}
        unscheduledRows={activeScope.kind !== 'project' ? unscheduledRows : undefined}
      />

      <div className="flex-1 min-h-0 overflow-hidden print:overflow-visible">
        <GanttChart
          tasks={ganttTasks}
          unscheduledTasks={unscheduledTasks}
          milestones={milestones}
          milestoneTasks={tasks}
          projectId={selectedProjectId}
          projectName={projectName}
          projectStartDate={projectStartDate}
          projectTargetDate={projectTargetDate}
          classifiedMilestones={classifiedMilestones}
          externalProjects={showExternal ? externalProjects : EMPTY_EXTERNAL_PROJECTS}
          externalUnscheduledTasks={showExternal ? externalUnscheduledTasks : EMPTY_TASKS}
          loading={loading}
          error={error}
          dayWidth={dayWidth}
          onDayWidthChange={setDayWidth}
          timeScale={timeScale}
          onReschedule={rescheduleWithHistory}
          onRescheduleStart={rescheduleStartWithHistory}
          onRescheduleRange={rescheduleRangeWithHistory}
          inlineEdit={inlineEdit}
          allKnownTasks={allKnownTasks}
          onCreateRelation={createRelation}
          onCreateRelationsByIdentifiers={createRelationsByIdentifiers}
          onRemoveRelation={removeRelation}
          onReorder={reorderTask}
          onUpdateMilestoneDate={updateMilestoneDate}
          baselines={showBaselines ? baselines : undefined}
          dateFrom={filters.dateFrom}
          dateTo={filters.dateTo}
          externalTasksForViolations={externalTasks}
          allowExternalEdits={allowExternalEdits}
          ignoreCollapsed={hasActiveRowFilters(filters)}
          daysOff={daysOff.entries}
          filters={filters}
          onFiltersChange={setFilters}
          assignees={assignees}
          statuses={statuses}
          statusTypeByStatus={statusTypeByStatus}
          selectedColumns={selectedColumns}
          onVisibleColumnsChange={setSelectedColumns}
          activeScope={activeScope}
          rows={rows}
          unscheduledRows={unscheduledRows}
          hiddenInto={hiddenInto}
          onToggleExpand={toggleExpanded}
          onRescheduleRow={rescheduleRowWithHistory}
          onRescheduleStartRow={rescheduleStartRowWithHistory}
          onRescheduleRangeRow={rescheduleRangeRowWithHistory}
          rowInlineEdit={rowInlineEdit}
          onOpenRowDetail={handleOpenRowDetail}
          unloadedProjectCount={activeScope.kind !== 'project' ? unloadedProjectIds.length : 0}
          loadingAllProjects={loadingAllProjects}
          onLoadAllProjects={loadAllScopeProjects}
        />
      </div>

      <ErrorBoundary fallback={null}>
        <Suspense fallback={null}>
          <DetailPanel />
        </Suspense>
      </ErrorBoundary>
      <ErrorBoundary fallback={null}>
        <Suspense fallback={null}>
          <MilestonePanel />
        </Suspense>
      </ErrorBoundary>
      {showDaysOff && (
        <ErrorBoundary fallback={null}>
          <Suspense fallback={null}>
            <DaysOffDialog
              entries={daysOff.entries}
              assignees={assignees}
              loaded={daysOff.loaded}
              shared={backend.capabilities.sharedDaysOff}
              onAdd={handleAddDayOff}
              onRemove={daysOff.remove}
              onClose={closeDaysOff}
            />
          </Suspense>
        </ErrorBoundary>
      )}
      <ToastContainer />
    </div>
  );
}

export default function App() {
  const {
    user,
    loading,
    linearToken,
    linearError,
    signedOutMessage,
    connectLinear,
    signUp,
    signIn,
    signInWithGoogle,
    signInWithKeycloak,
    signOut,
    refreshLinearToken,
    disconnectLinear,
  } = useAuth();

  // Linear rejected the access token: try a refresh first, and only disconnect
  // if the server says the user has to reconnect. A transient refresh failure
  // keeps the connection (a retry is scheduled in useAuth).
  const handleLinearAuthError = useCallback(async () => {
    let newToken: string | null;
    try {
      newToken = await refreshLinearToken();
    } catch {
      toastError('Could not refresh the Linear connection. Retrying shortly.');
      return;
    }
    if (newToken === null) await disconnectLinear();
  }, [refreshLinearToken, disconnectLinear]);

  // Initialize theme on app load (applies class to <html> even on auth pages)
  useTheme();

  if (loading) {
    return (
      <div className="fixed inset-0 bg-bg-primary flex items-center justify-center">
        <div className="w-10 h-10 border-3 border-border-primary border-t-accent rounded-full animate-spin" />
      </div>
    );
  }

  if (!user) {
    if (backend.capabilities.keycloakLogin && signInWithKeycloak) {
      return <KeycloakAuthPage onSignIn={signInWithKeycloak} />;
    }
    if (backend.capabilities.passwordLogin && signIn && signUp && signInWithGoogle) {
      return <AuthPage onSignIn={signIn} onSignUp={signUp} onGoogleSignIn={signInWithGoogle} />;
    }
    return <SessionExpired message={signedOutMessage ?? undefined} />;
  }

  if (!linearToken) {
    return <LinearConnect userEmail={user.email} error={linearError} onConnect={connectLinear} onSignOut={signOut} />;
  }

  return (
    <GanttView
      linearToken={linearToken}
      onDisconnectLinear={disconnectLinear}
      onLinearAuthError={handleLinearAuthError}
      onSignOut={signOut}
    />
  );
}
