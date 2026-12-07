import { lazy, Suspense, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import ErrorBoundary from '@/components/ErrorBoundary';
import FilterBar from '@/components/FilterBar';
import GanttChart from '@/components/GanttChart';
import Header from '@/components/Header';
import LinearConnect from '@/components/LinearConnect';
import Onboarding from '@/components/Onboarding';
import SessionExpired from '@/components/SessionExpired';
import ToastContainer from '@/components/Toast';
import { toastError, toastReload, toastSuccess } from '@/components/toastStore';
import {
  closeDetailPanel,
  mountDetailPanelHost,
  openDetailPanel,
  resetDetailPanelHost,
  setDetailPanelExternalEditState,
  setDetailPanelDaysOff,
  setDetailPanelHostErrorHandler,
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
  resetMilestonePanelHost,
  setMilestoneDateHandler,
  setMilestonePanelExternalEditState,
  setMilestonePanelHostErrorHandler,
  setMilestonePanelMilestoneMap,
  setMilestonePanelTasks,
} from '@/components/milestonePanelStore';
import { classifyMilestones } from '@/utils/milestones';
import { fetchViewer } from '@/api/linear';
import { useAuth } from '@/hooks/useAuth';
import { useLinearData } from '@/hooks/useLinearData';
import { useDaysOff } from '@/hooks/useDaysOff';
import { useTheme, type ThemePreference } from '@/hooks/useTheme';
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
import { readRequestedScope, syncScopeQueryParam } from '@/utils/projectDeepLink';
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
  theme,
  setTheme,
}: {
  linearToken: string;
  onDisconnectLinear: () => void | Promise<void>;
  onLinearAuthError: () => Promise<void>;
  onSignOut: () => void;
  theme: ThemePreference;
  setTheme: (next: ThemePreference) => void;
}) {
  const [searchParams, setSearchParams] = useSearchParams();
  const [initialRequestedScope] = useState(() => readRequestedScope(searchParams.toString()));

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

  // Keep ?project= / ?initiative= / ?scope=workspace|none synchronized in the URL
  const searchParamsRef = useRef(searchParams);
  searchParamsRef.current = searchParams;

  useEffect(() => {
    if (activeScope.kind !== 'workspace' && activeScope.kind !== 'none' && !activeScope.id) return;
    const next = syncScopeQueryParam(activeScope, searchParamsRef.current);
    if (next) setSearchParams(next, { replace: true });
  }, [activeScope, setSearchParams]);

  const [selectedColumns, setSelectedColumns] = useState<ColumnKey[]>(loadVisibleColumns);

  const handleReschedule = useCallback(
    async (taskUuid: string, newDueDate: string) => {
      await reschedule(taskUuid, newDueDate);
    },
    [reschedule],
  );

  const handleRescheduleStart = useCallback(
    async (taskUuid: string, newStartDate: string | null) => {
      await rescheduleStart(taskUuid, newStartDate);
    },
    [rescheduleStart],
  );

  const handleRescheduleRange = useCallback(
    async (taskUuid: string, newDueDate: string, newStartDate: string | null) => {
      await rescheduleRange(taskUuid, newDueDate, newStartDate);
    },
    [rescheduleRange],
  );

  const handleRescheduleRow = useCallback(
    async (row: GanttRowItem, newDueDate: string) => {
      if (row.kind === 'issue') {
        await reschedule(row.uuid, newDueDate);
      } else {
        await rescheduleNode(row, newDueDate);
      }
    },
    [reschedule, rescheduleNode],
  );

  const handleRescheduleStartRow = useCallback(
    async (row: GanttRowItem, newStartDate: string | null) => {
      if (row.kind === 'issue') {
        await rescheduleStart(row.uuid, newStartDate);
      } else {
        await rescheduleNodeStart(row, newStartDate);
      }
    },
    [rescheduleStart, rescheduleNodeStart],
  );

  const handleRescheduleRangeRow = useCallback(
    async (row: GanttRowItem, newDueDate: string, newStartDate: string | null) => {
      if (row.kind === 'issue') {
        await rescheduleRange(row.uuid, newDueDate, newStartDate);
      } else {
        await rescheduleNodeRange(row, newDueDate, newStartDate);
      }
    },
    [rescheduleRange, rescheduleNodeRange],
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
        })
        .catch((e: unknown) => {
          const message = e instanceof Error ? e.message : String(e);
          toastError(`Added ${added.label}, but failed to adjust tasks: ${message}`);
        });
    },
    [daysOff, snapTasksToDaysOff],
  );

  const handleSwitchScope = useCallback(() => {
    const trigger = document.querySelector<HTMLButtonElement>('[data-testid="folder-breadcrumb-trigger"]');
    if (trigger && trigger.getAttribute('aria-expanded') !== 'true') {
      trigger.click();
    }
  }, []);

  useEffect(() => {
    setDetailPanelDaysOff(daysOff.entries);
    return () => setDetailPanelDaysOff([]);
  }, [daysOff.entries]);

  const inlineEdit = useMemo<InlineEditHandlers>(
    () => ({
      loadWorkflowStates: loadTeamWorkflowStates,
      loadAssignableUsers,
      setStatus: async (taskUuid, state) => {
        await setTaskStatus(taskUuid, state);
      },
      setAssignee: async (taskUuid, user) => {
        await setTaskAssignee(taskUuid, user);
      },
      setPriority: async (taskUuid, priorityVal) => {
        await setTaskPriority(taskUuid, priorityVal);
      },
      renameTask: async (taskUuid, title) => {
        await renameTask(taskUuid, title);
      },
    }),
    [loadTeamWorkflowStates, loadAssignableUsers, setTaskStatus, setTaskAssignee, setTaskPriority, renameTask],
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
  useEffect(() => {
    setDetailPanelHostErrorHandler(() =>
      toastReload('Failed to load detail panel — reload to get the latest version.'),
    );
    setMilestonePanelHostErrorHandler(() =>
      toastReload('Failed to load milestone panel — reload to get the latest version.'),
    );
    return () => {
      setDetailPanelHostErrorHandler(null);
      setMilestonePanelHostErrorHandler(null);
    };
  }, []);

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

  const milestoneTasks = useMemo(
    () => (externalTasks.length > 0 ? [...tasks, ...externalTasks] : tasks),
    [tasks, externalTasks],
  );

  useEffect(() => {
    setMilestonePanelTasks(allKnownTasks);
    return () => setMilestonePanelTasks(null);
  }, [allKnownTasks]);

  useEffect(() => {
    const entries: Array<{ milestone: (typeof milestones)[number]; isExternal: boolean }> = [];
    for (const proj of projectNodes) {
      const isExternal = activeScope.kind === 'project' ? proj.id !== activeScope.id : !memberProjectIds.has(proj.id);
      if (proj.milestones.length === 0) continue;
      const projTasks = allKnownTasks.filter(
        (t) => !t.isUnscheduled && !t.isUnscheduledExternal && t.projectId === proj.id,
      );
      const projUnscheduled = allKnownTasks.filter(
        (t) => (t.isUnscheduled || t.isUnscheduledExternal) && t.projectId === proj.id,
      );
      const classified = classifyMilestones({
        milestones: proj.milestones,
        tasks: projTasks,
        unscheduledTasks: projUnscheduled,
        projectTargetDate: proj.targetDate,
      });
      for (const m of classified.scheduled) entries.push({ milestone: m, isExternal });
      for (const m of classified.unscheduled) entries.push({ milestone: m, isExternal });
    }
    for (const ep of externalProjects) {
      if (ep.milestones.length === 0) continue;
      const epTasks = externalTasks.filter((t) => t.projectId === ep.id);
      const epUnscheduled = externalUnscheduledTasks.filter((t) => t.projectId === ep.id);
      const classified = classifyMilestones({
        milestones: ep.milestones,
        tasks: epTasks,
        unscheduledTasks: epUnscheduled,
        projectTargetDate: ep.targetDate,
      });
      for (const m of classified.scheduled) entries.push({ milestone: m, isExternal: true });
      for (const m of classified.unscheduled) entries.push({ milestone: m, isExternal: true });
    }
    if (activeScope.kind === 'project') {
      for (const m of classifiedMilestones.scheduled) entries.push({ milestone: m, isExternal: false });
      for (const m of classifiedMilestones.unscheduled) entries.push({ milestone: m, isExternal: false });
    }
    setMilestonePanelMilestoneMap(entries);
    return () => setMilestonePanelMilestoneMap([]);
  }, [
    projectNodes,
    activeScope.kind,
    activeScope.id,
    memberProjectIds,
    allKnownTasks,
    externalProjects,
    externalTasks,
    externalUnscheduledTasks,
    classifiedMilestones,
  ]);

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
    setMilestonePanelExternalEditState(allowExternalEdits);
    return () => {
      setDetailPanelExternalEditState(false, null);
      setMilestonePanelExternalEditState(false);
    };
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
        if (e.key === 'Escape' && tag === 'INPUT' && target?.dataset.searchInput === 'true') {
          e.preventDefault();
          if (filters.search) setFilters({ ...filters, search: '' });
          target.blur();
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
        filters={filters}
        onFiltersChange={setFilters}
        externalCount={externalTasks.length}
        showExternal={showExternal}
        onShowExternalChange={setShowExternal}
        allowExternalEdits={allowExternalEdits}
        onAllowExternalEditsChange={setAllowExternalEdits}
        statusColumnHidden={!selectedColumns.includes('status')}
        unloadedProjectCount={activeScope.kind !== 'project' ? unloadedProjectIds.length : 0}
        loadingAllProjects={loadingAllProjects}
        onLoadAllProjects={loadAllScopeProjects}
      />

      <div className="flex-1 min-h-0 overflow-hidden print:overflow-visible">
        <GanttChart
          tasks={ganttTasks}
          unscheduledTasks={unscheduledTasks}
          milestones={milestones}
          milestoneTasks={milestoneTasks}
          projectId={selectedProjectId}
          projectName={projectName}
          projectStartDate={projectStartDate}
          projectTargetDate={projectTargetDate}
          classifiedMilestones={classifiedMilestones}
          externalProjects={showExternal ? externalProjects : EMPTY_EXTERNAL_PROJECTS}
          externalUnscheduledTasks={showExternal ? externalUnscheduledTasks : EMPTY_TASKS}
          loading={loading}
          error={error}
          onRetry={refresh}
          dayWidth={dayWidth}
          onDayWidthChange={setDayWidth}
          timeScale={timeScale}
          onReschedule={handleReschedule}
          onRescheduleStart={handleRescheduleStart}
          onRescheduleRange={handleRescheduleRange}
          inlineEdit={inlineEdit}
          allKnownTasks={allKnownTasks}
          onCreateRelation={createRelation}
          onCreateRelationsByIdentifiers={createRelationsByIdentifiers}
          onRemoveRelation={removeRelation}
          onReorder={reorderTask}
          onUpdateMilestoneDate={updateMilestoneDate}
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
          onRescheduleRow={handleRescheduleRow}
          onRescheduleStartRow={handleRescheduleStartRow}
          onRescheduleRangeRow={handleRescheduleRangeRow}
          rowInlineEdit={rowInlineEdit}
          onOpenRowDetail={handleOpenRowDetail}
          unloadedProjectCount={activeScope.kind !== 'project' ? unloadedProjectIds.length : 0}
          loadingAllProjects={loadingAllProjects}
          onLoadAllProjects={loadAllScopeProjects}
          onSwitchScope={handleSwitchScope}
        />
      </div>

      <ErrorBoundary
        fallback={null}
        onError={() => {
          resetDetailPanelHost({ failed: true });
          toastReload('Failed to load detail panel — reload to get the latest version.');
        }}
      >
        <Suspense fallback={null}>
          <DetailPanel />
        </Suspense>
      </ErrorBoundary>
      <ErrorBoundary
        fallback={null}
        onError={() => {
          resetMilestonePanelHost({ failed: true });
          toastReload('Failed to load milestone panel — reload to get the latest version.');
        }}
      >
        <Suspense fallback={null}>
          <MilestonePanel />
        </Suspense>
      </ErrorBoundary>
      {showDaysOff && (
        <ErrorBoundary
          fallback={null}
          onError={() => {
            setShowDaysOff(false);
            toastReload('Failed to load Days Off dialog — reload to get the latest version.');
          }}
        >
          <Suspense fallback={null}>
            <DaysOffDialog
              entries={daysOff.entries}
              assignees={assignees}
              loaded={daysOff.loaded}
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
  const { theme, setTheme } = useTheme();

  if (loading) {
    return (
      <div className="fixed inset-0 bg-bg-primary flex items-center justify-center">
        <div className="w-10 h-10 border-3 border-border-primary border-t-accent rounded-full animate-spin" />
      </div>
    );
  }

  if (!user) {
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
      theme={theme}
      setTheme={setTheme}
    />
  );
}
