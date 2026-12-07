import { useEffect, useRef, useState } from 'react';
import type { DateResolution, DetailPanelItem, InitiativeHealth, InitiativeNode, ProjectNode, Task } from '@/types';
import { stripScheduleBlockFromMarkdown } from '@/api/linear';
import { Avatar } from '@/utils/avatar';
import { isSafeUrl } from '@/utils/url';
import { priorityBadgeStyle, statusDotColorFor } from '@/utils/colors';
import { countWorkdaysInclusive, formatDateShort } from '@/utils/date';
import { stripMarkdown } from '@/utils/markdown';
import { calendarFor } from '@/utils/daysOff';
import { isTaskDone } from '@/utils/tasks';
import PriorityIcon from './PriorityIcon';
import InfoTooltip from './InfoTooltip';
import StatusIcon from './StatusIcon';
import { openMilestonePanel } from './milestonePanelStore';
import {
  closeDetailPanel,
  getDetailPanelAllInitiatives,
  getDetailPanelAllProjects,
  getDetailPanelAllTasks,
  getDetailPanelDaysOff,
  getDetailPanelExternalEditState,
  getDetailPanelInitiative,
  getDetailPanelProject,
  getDetailPanelProjectSelectHandler,
  getDetailPanelScopeSelectHandler,
  getDetailPanelTask,
  getRemoveRelationHandler,
  registerDetailPanelHandlers,
  subscribeDetailPanelContext,
} from './detailPanelStore';

function formatResolutionLabel(resolution: DateResolution): string {
  switch (resolution) {
    case 'halfYear':
      return 'half year';
    case 'month':
    case 'quarter':
    case 'year':
      return resolution;
  }
}

function initiativeHealthMeta(health: InitiativeHealth): {
  label: string;
  dotClass: string;
  pillClass: string;
} {
  switch (health) {
    case 'onTrack':
      return {
        label: 'On track',
        dotClass: 'bg-success',
        pillClass: 'bg-success/15 text-success border border-success/25',
      };
    case 'atRisk':
      return {
        label: 'At risk',
        dotClass: 'bg-medium',
        pillClass: 'bg-medium/15 text-medium border border-medium/25',
      };
    case 'offTrack':
      return {
        label: 'Off track',
        dotClass: 'bg-urgent',
        pillClass: 'bg-urgent/15 text-urgent border border-urgent/25',
      };
  }
}

function HeaderActions({ url }: { url: string }) {
  return (
    <div className="flex items-center gap-1 shrink-0">
      {isSafeUrl(url) && (
        <a
          href={url}
          target="_blank"
          rel="noopener noreferrer"
          className="p-1.5 rounded-md hover:bg-bg-hover text-text-muted hover:text-accent transition-colors"
          title="Open in Linear"
        >
          <svg
            width="14"
            height="14"
            viewBox="0 0 24 24"
            fill="none"
            stroke="currentColor"
            strokeWidth="1.5"
            strokeLinecap="round"
            strokeLinejoin="round"
          >
            <path d="M18 13v6a2 2 0 01-2 2H5a2 2 0 01-2-2V8a2 2 0 012-2h6" />
            <polyline points="15 3 21 3 21 9" />
            <line x1="10" y1="14" x2="21" y2="3" />
          </svg>
        </a>
      )}
      <button
        type="button"
        onClick={() => {
          closeDetailPanel();
        }}
        aria-label="Close"
        className="p-1.5 rounded-md hover:bg-bg-hover text-text-muted hover:text-text-primary transition-colors cursor-pointer"
      >
        <svg
          width="16"
          height="16"
          viewBox="0 0 24 24"
          fill="none"
          stroke="currentColor"
          strokeWidth="1.5"
          strokeLinecap="round"
        >
          <line x1="18" y1="6" x2="6" y2="18" />
          <line x1="6" y1="6" x2="18" y2="18" />
        </svg>
      </button>
    </div>
  );
}

export default function DetailPanel() {
  const [item, setItem] = useState<DetailPanelItem | null>(null);
  const [visible, setVisible] = useState(false);
  const [, setContextVersion] = useState(0);
  const panelRef = useRef<HTMLDivElement>(null);
  const closeTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const rafRef = useRef<number | null>(null);
  const previousFocusRef = useRef<HTMLElement | null>(null);
  const isOpenRef = useRef(false);

  const restoreFocus = () => {
    const prev = previousFocusRef.current;
    previousFocusRef.current = null;
    if (!prev || !prev.isConnected) return;
    const active = document.activeElement;
    if (!active || active === document.body || panelRef.current?.contains(active)) {
      prev.focus();
    }
  };

  useEffect(() => {
    const cancelRaf = () => {
      if (rafRef.current !== null) {
        cancelAnimationFrame(rafRef.current);
        rafRef.current = null;
      }
    };

    registerDetailPanelHandlers(
      (nextItem: DetailPanelItem) => {
        if (closeTimerRef.current) {
          clearTimeout(closeTimerRef.current);
          closeTimerRef.current = null;
        }
        cancelRaf();
        if (!isOpenRef.current) {
          previousFocusRef.current = document.activeElement instanceof HTMLElement ? document.activeElement : null;
          isOpenRef.current = true;
        }
        setItem(nextItem);
        // Trigger animation on next frame
        rafRef.current = requestAnimationFrame(() => {
          rafRef.current = null;
          setVisible(true);
        });
      },
      () => {
        cancelRaf();
        isOpenRef.current = false;
        setVisible(false);
        restoreFocus();
        if (closeTimerRef.current) {
          clearTimeout(closeTimerRef.current);
        }
        closeTimerRef.current = setTimeout(() => {
          closeTimerRef.current = null;
          setItem(null);
        }, 250); // Wait for slide-out animation
      },
    );
    const unsubscribe = subscribeDetailPanelContext(() => {
      setContextVersion((v) => v + 1);
    });
    return () => {
      cancelRaf();
      if (closeTimerRef.current) {
        clearTimeout(closeTimerRef.current);
        closeTimerRef.current = null;
      }
      if (isOpenRef.current) {
        isOpenRef.current = false;
        restoreFocus();
      }
      unsubscribe();
      registerDetailPanelHandlers(null, null);
    };
  }, []);

  const isOpen = Boolean(item);

  // Move focus into the panel when opened
  useEffect(() => {
    if (!isOpen) return;
    if (!panelRef.current?.contains(document.activeElement)) {
      panelRef.current?.focus();
    }
  }, [isOpen]);

  // Close on Escape (capture so global shortcuts / search-clear in App never see it while open)
  useEffect(() => {
    if (!item) return;
    const handler = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !e.defaultPrevented) {
        e.preventDefault();
        e.stopPropagation();
        closeDetailPanel();
      }
    };
    document.addEventListener('keydown', handler, true);
    return () => {
      document.removeEventListener('keydown', handler, true);
    };
  }, [item]);

  // Close on click outside
  useEffect(() => {
    if (!item) return;
    const handler = (e: MouseEvent) => {
      if (panelRef.current && !panelRef.current.contains(e.target as Node)) {
        closeDetailPanel();
      }
    };
    // Delay to prevent the click that opened the panel from closing it
    const timer = setTimeout(() => {
      document.addEventListener('mousedown', handler);
    }, 50);
    return () => {
      clearTimeout(timer);
      document.removeEventListener('mousedown', handler);
    };
  }, [item]);

  if (!item) return null;

  const selectProject = getDetailPanelProjectSelectHandler();
  const selectScope = getDetailPanelScopeSelectHandler();
  const jumpToProject = selectScope
    ? (projectId: string) => {
        selectScope({ kind: 'project', id: projectId });
      }
    : selectProject;

  const renderIssueContent = (taskData: Task) => {
    const currentTask = getDetailPanelTask(taskData.id) ?? taskData;
    const { allowExternalEdits, onToggleExternalEdits } = getDetailPanelExternalEditState();

    const parsedDue = currentTask.due ? new Date(currentTask.due + 'T00:00:00') : null;
    const dueDate = parsedDue && !Number.isNaN(parsedDue.getTime()) ? parsedDue : null;
    const today = new Date();
    today.setHours(0, 0, 0, 0);
    const daysLeft = dueDate ? Math.round((dueDate.getTime() - today.getTime()) / 86400000) : 0;
    const isDone = isTaskDone(currentTask);
    const hasNoDueDate = Boolean(currentTask.isUnscheduledExternal || currentTask.isUnscheduled) || !dueDate;
    const overdue = !isDone && !hasNoDueDate && daysLeft < 0;
    const desc = currentTask.description ? stripMarkdown(currentTask.description) : '';
    const statusDotColor = statusDotColorFor(currentTask.statusType);

    return (
      <>
        {/* Header */}
        <div className="flex items-center justify-between px-5 py-4 border-b border-border-primary shrink-0">
          <div className="flex items-center gap-2 min-w-0">
            <span className="text-xs font-mono tabular-nums font-medium tracking-wide text-text-muted">
              {currentTask.id}
            </span>
            <span className="text-[10px] text-text-muted">·</span>
            <span
              className="inline-flex items-center gap-1 text-[10px] font-medium px-1.5 py-0.5 rounded-[4px]"
              style={priorityBadgeStyle(currentTask.priority)}
            >
              <PriorityIcon priority={currentTask.priority} size={11} className="shrink-0" />
              <span>{currentTask.priority}</span>
            </span>
            {currentTask.isExternal && (
              <span className="text-[10px] font-medium px-1.5 py-0.5 rounded-[4px] bg-accent/10 text-accent border border-accent/25 truncate max-w-[140px]">
                {currentTask.projectName || 'External'}
              </span>
            )}
          </div>
          <HeaderActions url={currentTask.url} />
        </div>

        {/* Content — scrollable */}
        <div className="flex-1 overflow-y-auto">
          {currentTask.isExternal && (
            <div className="mx-5 mt-4 p-3 rounded-lg bg-accent/[0.06] border border-accent/20 flex flex-col gap-2">
              <div className="flex items-center justify-between gap-2 text-xs">
                <span className="text-text-secondary font-medium">
                  Cross-project issue ·{' '}
                  <span className="text-text-primary font-semibold">{currentTask.projectName || 'No Project'}</span>
                </span>
                <span className="text-[10px] font-medium text-text-muted">
                  {allowExternalEdits ? 'Write mode' : 'Read-only'}
                </span>
              </div>
              <div className="flex items-center gap-2 flex-wrap">
                {currentTask.projectId && jumpToProject && (
                  <button
                    type="button"
                    onClick={() => {
                      if (currentTask.projectId) jumpToProject(currentTask.projectId);
                      closeDetailPanel();
                    }}
                    className="px-2.5 py-1 rounded-md bg-accent text-white text-[11px] font-medium hover:bg-accent-light transition-colors cursor-pointer"
                  >
                    Open {currentTask.projectName || 'project'}
                  </button>
                )}
                {onToggleExternalEdits && (
                  <InfoTooltip content="Allows dragging and inline editing cross-project issues directly in Linear, or locks them back to read-only.">
                    {(tipProps) => (
                      <button
                        type="button"
                        onClick={() => {
                          onToggleExternalEdits(!allowExternalEdits);
                        }}
                        {...tipProps}
                        className={`px-2.5 py-1 rounded-md text-[11px] font-medium border transition-colors cursor-pointer ${
                          allowExternalEdits
                            ? 'bg-medium/15 border-medium/40 text-medium'
                            : 'bg-bg-card border-border-secondary text-text-secondary hover:text-text-primary'
                        }`}
                      >
                        {allowExternalEdits ? 'Lock external edits' : 'Unlock editing'}
                      </button>
                    )}
                  </InfoTooltip>
                )}
              </div>
            </div>
          )}

          {/* Title section */}
          <div className="px-5 pt-5 pb-4">
            <h2 id="detail-panel-title" className="text-base font-semibold text-text-primary leading-snug mb-4">
              {currentTask.title}
            </h2>

            {/* Metadata */}
            <div className="space-y-3">
              {/* Status */}
              <div className="flex items-center justify-between">
                <span className="text-xs text-text-muted">Status</span>
                <span className="inline-flex items-center gap-1.5 text-xs font-medium text-text-primary">
                  <StatusIcon type={currentTask.statusType} color={statusDotColor} size={14} />
                  {currentTask.status}
                </span>
              </div>

              {/* Priority */}
              <div className="flex items-center justify-between">
                <span className="text-xs text-text-muted">Priority</span>
                <span
                  data-priority-badge
                  className="inline-flex items-center gap-1.5 text-[11px] font-medium px-2 py-0.5 rounded-[4px]"
                  style={priorityBadgeStyle(currentTask.priority)}
                >
                  <PriorityIcon priority={currentTask.priority} size={13} className="shrink-0" />
                  <span>{currentTask.priority}</span>
                </span>
              </div>

              {/* Assignee */}
              <div className="flex items-center justify-between">
                <span className="text-xs text-text-muted">Assignee</span>
                <div className="flex items-center gap-2">
                  <Avatar name={currentTask.assignee} size="sm" />
                  <span className="text-xs font-medium text-text-primary">{currentTask.assignee}</span>
                </div>
              </div>

              {/* Dates */}
              {currentTask.startDate && (
                <div className="flex items-center justify-between">
                  <span className="text-xs text-text-muted">Start Date</span>
                  <span className="text-xs font-medium text-text-primary tabular-nums">
                    {formatDateShort(currentTask.startDate)}
                  </span>
                </div>
              )}
              <div className="flex items-center justify-between">
                <span className="text-xs text-text-muted">Due Date</span>
                {hasNoDueDate ? (
                  <span className="text-xs font-medium text-text-muted italic">No due date</span>
                ) : (
                  <span
                    className="text-xs font-medium tabular-nums"
                    style={{
                      color: isDone
                        ? 'var(--color-success)'
                        : overdue
                          ? 'var(--color-urgent)'
                          : daysLeft <= 7
                            ? 'var(--color-high)'
                            : undefined,
                    }}
                  >
                    {formatDateShort(currentTask.due)}
                    <span className="ml-1.5 text-[11px]">
                      (
                      {isDone
                        ? 'Completed'
                        : overdue
                          ? `${String(Math.abs(daysLeft))}d overdue`
                          : `${String(daysLeft)}d left`}
                      )
                    </span>
                  </span>
                )}
              </div>
              {currentTask.startDate &&
                !hasNoDueDate &&
                (() => {
                  const workdays = countWorkdaysInclusive(
                    new Date(currentTask.startDate + 'T00:00:00'),
                    dueDate,
                    calendarFor(getDetailPanelDaysOff(), currentTask.assignee),
                  );
                  if (workdays <= 0) return null;
                  return (
                    <div className="flex items-center justify-between">
                      <span className="text-xs text-text-muted">Duration</span>
                      <InfoTooltip content="Workdays between start and due dates, excluding weekends and this assignee's Days Off.">
                        {(tipProps) => (
                          <span
                            className="text-xs font-medium text-text-primary tabular-nums cursor-help"
                            {...tipProps}
                          >
                            {workdays} {workdays === 1 ? 'workday' : 'workdays'}
                          </span>
                        )}
                      </InfoTooltip>
                    </div>
                  );
                })()}
            </div>
          </div>

          {/* Progress */}
          {currentTask.totalChildren > 0 && (
            <div className="px-5 pb-4">
              <div className="p-3 rounded-lg bg-bg-primary border border-border-primary">
                <div className="flex items-center justify-between text-[11px] mb-2">
                  <span className="text-text-muted font-medium">Sub-issue Progress</span>
                  <span className="text-text-secondary font-semibold">
                    {currentTask.completedChildren}/{currentTask.totalChildren} ({currentTask.progress}%)
                  </span>
                </div>
                <div className="h-2 rounded-full bg-border-primary overflow-hidden">
                  <div
                    className="h-full rounded-full transition-all"
                    style={{
                      width: `${String(currentTask.progress)}%`,
                      background: currentTask.progress === 100 ? 'var(--color-success)' : 'var(--color-accent)',
                    }}
                  />
                </div>
              </div>
            </div>
          )}

          {/* Dependencies */}
          {(currentTask.blocks.length > 0 || currentTask.blockedBy.length > 0) && (
            <div className="px-5 pb-4">
              <div className="text-[11px] font-medium text-text-muted mb-2">Dependencies</div>
              <div className="flex flex-wrap gap-1.5">
                {currentTask.blockedBy.map((blockerId) => {
                  const dep = getDetailPanelTask(blockerId);
                  return (
                    <span
                      key={`by-${blockerId}`}
                      title={
                        dep
                          ? `${dep.title}${dep.isExternal ? ` (${dep.projectName || 'External'})` : ''} · ${dep.isUnscheduledExternal || dep.isUnscheduled || !dep.due ? 'No due date' : formatDateShort(dep.due)}`
                          : undefined
                      }
                      className="inline-flex items-center gap-1 text-[11px] px-2 py-1 rounded-md bg-urgent/10 text-urgent border border-urgent/20 font-medium"
                    >
                      Blocked by {blockerId}
                      {dep?.isExternal && (
                        <>
                          {dep.projectId && jumpToProject ? (
                            <button
                              type="button"
                              onClick={() => {
                                if (dep.projectId) jumpToProject(dep.projectId);
                                closeDetailPanel();
                              }}
                              className="px-1 py-0.2 rounded bg-urgent/15 hover:bg-urgent/25 text-[10px] underline underline-offset-2 cursor-pointer"
                              title={`Open ${dep.projectName ?? 'External'} project`}
                            >
                              {dep.projectName}
                            </button>
                          ) : (
                            <span className="text-[10px] opacity-80">· {dep.projectName}</span>
                          )}
                          {dep.isUnscheduledExternal && <span className="text-[10px] opacity-75">(unscheduled)</span>}
                        </>
                      )}
                      {getRemoveRelationHandler() && (
                        <button
                          className="ml-0.5 p-0.5 rounded hover:bg-urgent/20 transition-colors cursor-pointer"
                          title={`Remove dependency: ${blockerId} → ${currentTask.id}`}
                          onClick={() => {
                            void getRemoveRelationHandler()?.(blockerId, currentTask.id);
                            closeDetailPanel();
                          }}
                        >
                          <svg
                            width="10"
                            height="10"
                            viewBox="0 0 24 24"
                            fill="none"
                            stroke="currentColor"
                            strokeWidth="1.5"
                            strokeLinecap="round"
                          >
                            <line x1="18" y1="6" x2="6" y2="18" />
                            <line x1="6" y1="6" x2="18" y2="18" />
                          </svg>
                        </button>
                      )}
                    </span>
                  );
                })}
                {currentTask.blocks.map((blockedId) => {
                  const dep = getDetailPanelTask(blockedId);
                  return (
                    <span
                      key={`blocks-${blockedId}`}
                      title={
                        dep
                          ? `${dep.title}${dep.isExternal ? ` (${dep.projectName || 'External'})` : ''} · ${dep.isUnscheduledExternal || dep.isUnscheduled || !dep.due ? 'No due date' : formatDateShort(dep.due)}`
                          : undefined
                      }
                      className="inline-flex items-center gap-1 text-[11px] px-2 py-1 rounded-md bg-high/10 text-high border border-high/20 font-medium"
                    >
                      Blocks {blockedId}
                      {dep?.isExternal && (
                        <>
                          {dep.projectId && jumpToProject ? (
                            <button
                              type="button"
                              onClick={() => {
                                if (dep.projectId) jumpToProject(dep.projectId);
                                closeDetailPanel();
                              }}
                              className="px-1 py-0.2 rounded bg-high/15 hover:bg-high/25 text-[10px] underline underline-offset-2 cursor-pointer"
                              title={`Open ${dep.projectName ?? 'External'} project`}
                            >
                              {dep.projectName}
                            </button>
                          ) : (
                            <span className="text-[10px] opacity-80">· {dep.projectName}</span>
                          )}
                          {dep.isUnscheduledExternal && <span className="text-[10px] opacity-75">(unscheduled)</span>}
                        </>
                      )}
                      {getRemoveRelationHandler() && (
                        <button
                          className="ml-0.5 p-0.5 rounded hover:bg-high/20 transition-colors cursor-pointer"
                          title={`Remove dependency: ${currentTask.id} → ${blockedId}`}
                          onClick={() => {
                            void getRemoveRelationHandler()?.(currentTask.id, blockedId);
                            closeDetailPanel();
                          }}
                        >
                          <svg
                            width="10"
                            height="10"
                            viewBox="0 0 24 24"
                            fill="none"
                            stroke="currentColor"
                            strokeWidth="1.5"
                            strokeLinecap="round"
                          >
                            <line x1="18" y1="6" x2="6" y2="18" />
                            <line x1="6" y1="6" x2="18" y2="18" />
                          </svg>
                        </button>
                      )}
                    </span>
                  );
                })}
              </div>
            </div>
          )}

          {/* Divider */}
          <div className="mx-5 border-t border-border-primary" />

          {/* Description */}
          <div className="px-5 py-4">
            <div className="text-[11px] font-medium text-text-muted mb-2.5">Description</div>
            {desc ? (
              <div className="text-sm text-text-secondary leading-relaxed whitespace-pre-wrap break-words">{desc}</div>
            ) : (
              <p className="text-xs text-text-muted italic">No description</p>
            )}
          </div>
        </div>
      </>
    );
  };

  const renderProjectContent = (projData: ProjectNode) => {
    const proj = getDetailPanelProject(projData.id) ?? projData;
    const statusDotColor = statusDotColorFor(proj.statusType);
    const desc = proj.description ? stripMarkdown(proj.description) : '';
    const leadDisplay = proj.leadName || 'Unassigned';
    const projectIssues = getDetailPanelAllTasks().filter((t) => !t.isExternal && t.projectId === proj.id);
    const completedProjectIssues = projectIssues.filter((t) => isTaskDone(t)).length;
    const projectProgressPct =
      projectIssues.length > 0 ? Math.round((completedProjectIssues / projectIssues.length) * 100) : 0;

    return (
      <>
        {/* Header */}
        <div className="flex items-center justify-between px-5 py-4 border-b border-border-primary shrink-0">
          <div className="flex items-center gap-2 min-w-0">
            <span className="text-[10px] font-mono tabular-nums font-bold tracking-wider uppercase px-1.5 py-0.5 rounded-[4px] bg-accent/15 text-accent border border-accent/25">
              {proj.slugId?.toUpperCase() || 'PROJ'}
            </span>
            <span className="text-[10px] text-text-muted">·</span>
            <span
              className="inline-flex items-center gap-1 text-[10px] font-medium px-1.5 py-0.5 rounded-[4px]"
              style={priorityBadgeStyle(proj.priority)}
            >
              <PriorityIcon priority={proj.priority} size={11} className="shrink-0" />
              <span>{proj.priority}</span>
            </span>
          </div>
          <HeaderActions url={proj.url} />
        </div>

        {/* Content — scrollable */}
        <div className="flex-1 overflow-y-auto">
          <div className="px-5 pt-5 pb-4">
            <h2 id="detail-panel-title" className="text-base font-semibold text-text-primary leading-snug mb-3">
              {proj.name}
            </h2>

            {jumpToProject && (
              <div className="mb-4">
                <button
                  type="button"
                  onClick={() => {
                    jumpToProject(proj.id);
                    closeDetailPanel();
                  }}
                  className="px-3 py-1.5 rounded-md bg-accent text-white text-xs font-medium hover:bg-accent-light transition-colors cursor-pointer"
                >
                  Open Project
                </button>
              </div>
            )}

            {/* Metadata */}
            <div className="space-y-3">
              {/* Lead */}
              <div className="flex items-center justify-between">
                <span className="text-xs text-text-muted">Lead</span>
                <div className="flex items-center gap-2">
                  <Avatar name={leadDisplay} size="sm" />
                  <span className="text-xs font-medium text-text-primary">{leadDisplay}</span>
                </div>
              </div>

              {/* Status */}
              <div className="flex items-center justify-between">
                <span className="text-xs text-text-muted">Status</span>
                <span className="inline-flex items-center gap-1.5 text-xs font-medium text-text-primary">
                  <StatusIcon type={proj.statusType} color={statusDotColor} size={14} />
                  {proj.status}
                </span>
              </div>

              {/* Priority */}
              <div className="flex items-center justify-between">
                <span className="text-xs text-text-muted">Priority</span>
                <span
                  data-priority-badge
                  className="inline-flex items-center gap-1.5 text-[11px] font-medium px-2 py-0.5 rounded-[4px]"
                  style={priorityBadgeStyle(proj.priority)}
                >
                  <PriorityIcon priority={proj.priority} size={13} className="shrink-0" />
                  <span>{proj.priority}</span>
                </span>
              </div>

              {/* Start Date */}
              {proj.startDate && (
                <div className="flex items-center justify-between">
                  <span className="text-xs text-text-muted">Start Date</span>
                  <span className="text-xs font-medium text-text-primary tabular-nums">
                    {formatDateShort(proj.startDate)}
                    {proj.startDateResolution && (
                      <InfoTooltip content="Linear fuzzy date precision; the timeline bar spans through the end of this period.">
                        {(tipProps) => (
                          <span className="ml-1.5 text-[10px] font-normal text-text-muted cursor-help" {...tipProps}>
                            ({proj.startDateResolution ? formatResolutionLabel(proj.startDateResolution) : ''})
                          </span>
                        )}
                      </InfoTooltip>
                    )}
                  </span>
                </div>
              )}

              {/* Target Date */}
              <div className="flex items-center justify-between">
                <span className="text-xs text-text-muted">Target Date</span>
                {proj.targetDate ? (
                  <span className="text-xs font-medium text-text-primary tabular-nums">
                    {formatDateShort(proj.targetDate)}
                    {proj.targetDateResolution && (
                      <InfoTooltip content="Linear fuzzy date precision; the timeline bar spans through the end of this period.">
                        {(tipProps) => (
                          <span className="ml-1.5 text-[10px] font-normal text-text-muted cursor-help" {...tipProps}>
                            ({proj.targetDateResolution ? formatResolutionLabel(proj.targetDateResolution) : ''})
                          </span>
                        )}
                      </InfoTooltip>
                    )}
                  </span>
                ) : (
                  <span className="text-xs font-medium text-text-muted italic">No target date</span>
                )}
              </div>

              {/* Issue Progress */}
              {projectIssues.length > 0 && (
                <div className="pt-1">
                  <div className="flex items-center justify-between mb-1.5">
                    <span className="text-xs text-text-muted">Issue Progress</span>
                    <span className="text-xs font-medium text-text-primary tabular-nums">
                      {completedProjectIssues} of {projectIssues.length} completed ({projectProgressPct}%)
                    </span>
                  </div>
                  <div className="w-full h-1.5 rounded-full bg-bg-hover overflow-hidden">
                    <div
                      className="h-full rounded-full bg-accent transition-all duration-300"
                      style={{ width: `${String(projectProgressPct)}%` }}
                    />
                  </div>
                </div>
              )}
            </div>
          </div>

          {/* Milestones */}
          {proj.milestones.length > 0 && (
            <>
              <div className="mx-5 border-t border-border-primary" />
              <div className="px-5 py-4">
                <div className="text-[11px] font-medium text-text-muted mb-2.5">
                  Milestones ({proj.milestones.length})
                </div>
                <div className="space-y-1.5">
                  {proj.milestones.map((m) => (
                    <button
                      key={m.id}
                      type="button"
                      onClick={() => {
                        const milestoneIssues = projectIssues.filter((t) => t.milestoneId === m.id);
                        openMilestonePanel(
                          {
                            ...m,
                            effectiveTargetDate: m.effectiveTargetDate || m.targetDate || '',
                          },
                          milestoneIssues,
                        );
                        closeDetailPanel();
                      }}
                      className="w-full flex items-center justify-between gap-2 p-2 rounded-md border border-border-primary hover:border-border-secondary hover:bg-bg-hover transition-colors cursor-pointer text-left"
                    >
                      <span className="flex items-center gap-2 min-w-0">
                        <span className="w-2.5 h-2.5 rotate-45 rounded-[2px] border-2 border-milestone bg-milestone/30 shrink-0" />
                        <span className="text-xs font-medium text-text-primary truncate">{m.name}</span>
                      </span>
                      <span className="text-[11px] text-text-muted tabular-nums shrink-0">
                        {m.targetDate
                          ? formatDateShort(m.targetDate)
                          : m.effectiveTargetDate
                            ? `~${formatDateShort(m.effectiveTargetDate)}`
                            : 'Unscheduled'}
                      </span>
                    </button>
                  ))}
                </div>
              </div>
            </>
          )}

          {/* Divider */}
          <div className="mx-5 border-t border-border-primary" />

          {/* Description */}
          <div className="px-5 py-4">
            <div className="text-[11px] font-medium text-text-muted mb-2.5">Description</div>
            {desc ? (
              <div className="text-sm text-text-secondary leading-relaxed whitespace-pre-wrap break-words">{desc}</div>
            ) : (
              <p className="text-xs text-text-muted italic">No description</p>
            )}
          </div>
        </div>
      </>
    );
  };

  const renderInitiativeContent = (initData: InitiativeNode) => {
    const init = getDetailPanelInitiative(initData.id) ?? initData;
    const statusDotColor = statusDotColorFor(init.statusType);
    const healthMeta = init.health ? initiativeHealthMeta(init.health) : null;
    const ownerDisplay = init.ownerName || 'Unassigned';
    const cleanedContent = stripScheduleBlockFromMarkdown(init.content);
    const overview =
      (cleanedContent ? stripMarkdown(cleanedContent) : '') ||
      (init.description ? stripMarkdown(init.description) : '');
    const childInits = getDetailPanelAllInitiatives().filter((c) => c.parentInitiativeId === init.id);
    const childProjs = getDetailPanelAllProjects().filter((p) => p.initiativeIds.includes(init.id));
    const totalChildItems = childInits.length + childProjs.length;
    const completedChildItems =
      childInits.filter((c) => c.statusType === 'completed').length +
      childProjs.filter((p) => p.statusType === 'completed').length;
    const initRollupPct = totalChildItems > 0 ? Math.round((completedChildItems / totalChildItems) * 100) : 0;

    return (
      <>
        {/* Header */}
        <div className="flex items-center justify-between px-5 py-4 border-b border-border-primary shrink-0">
          <div className="flex items-center gap-2 min-w-0 flex-wrap">
            <span className="text-[10px] font-mono tabular-nums font-bold tracking-wider uppercase px-1.5 py-0.5 rounded-[4px] bg-accent/15 text-accent border border-accent/25">
              {init.slugId?.toUpperCase() || 'INIT'}
            </span>
            {healthMeta && (
              <span
                className={`inline-flex items-center gap-1.5 text-[10px] font-medium px-1.5 py-0.5 rounded-[4px] ${healthMeta.pillClass}`}
              >
                <span className={`w-1.5 h-1.5 rounded-full ${healthMeta.dotClass}`} />
                <span>{healthMeta.label}</span>
              </span>
            )}
            <span className="text-[10px] text-text-muted">·</span>
            <span
              className="inline-flex items-center gap-1 text-[10px] font-medium px-1.5 py-0.5 rounded-[4px]"
              style={priorityBadgeStyle(init.priority)}
            >
              <PriorityIcon priority={init.priority} size={11} className="shrink-0" />
              <span>{init.priority}</span>
            </span>
          </div>
          <HeaderActions url={init.url} />
        </div>

        {/* Content — scrollable */}
        <div className="flex-1 overflow-y-auto">
          <div className="px-5 pt-5 pb-4">
            <h2 id="detail-panel-title" className="text-base font-semibold text-text-primary leading-snug mb-3">
              {init.name}
            </h2>

            {selectScope && (
              <div className="mb-4">
                <button
                  type="button"
                  onClick={() => {
                    selectScope({ kind: 'initiative', id: init.id });
                    closeDetailPanel();
                  }}
                  className="px-3 py-1.5 rounded-md bg-accent text-white text-xs font-medium hover:bg-accent-light transition-colors cursor-pointer"
                >
                  Open Initiative
                </button>
              </div>
            )}

            {/* Metadata */}
            <div className="space-y-3">
              {/* Owner */}
              <div className="flex items-center justify-between">
                <span className="text-xs text-text-muted">Owner</span>
                <div className="flex items-center gap-2">
                  <Avatar name={ownerDisplay} size="sm" />
                  <span className="text-xs font-medium text-text-primary">{ownerDisplay}</span>
                </div>
              </div>

              {/* Status */}
              <div className="flex items-center justify-between">
                <span className="text-xs text-text-muted">Status</span>
                <span className="inline-flex items-center gap-1.5 text-xs font-medium text-text-primary">
                  <StatusIcon type={init.statusType} color={statusDotColor} size={14} />
                  {init.status}
                </span>
              </div>

              {/* Priority */}
              <div className="flex items-center justify-between">
                <span className="text-xs text-text-muted">Priority</span>
                <span
                  data-priority-badge
                  className="inline-flex items-center gap-1.5 text-[11px] font-medium px-2 py-0.5 rounded-[4px]"
                  style={priorityBadgeStyle(init.priority)}
                >
                  <PriorityIcon priority={init.priority} size={13} className="shrink-0" />
                  <span>{init.priority}</span>
                </span>
              </div>

              {/* Start Date */}
              {init.startDate && (
                <div className="flex items-center justify-between">
                  <span className="text-xs text-text-muted">Start Date</span>
                  <span className="text-xs font-medium text-text-primary tabular-nums">
                    {formatDateShort(init.startDate)}
                  </span>
                </div>
              )}

              {/* Target Date */}
              <div className="flex items-center justify-between">
                <span className="text-xs text-text-muted">Target Date</span>
                {init.targetDate ? (
                  <span className="text-xs font-medium text-text-primary tabular-nums">
                    {formatDateShort(init.targetDate)}
                    {init.targetDateResolution && (
                      <InfoTooltip content="Linear fuzzy date precision; the timeline bar spans through the end of this period.">
                        {(tipProps) => (
                          <span className="ml-1.5 text-[10px] font-normal text-text-muted cursor-help" {...tipProps}>
                            ({init.targetDateResolution ? formatResolutionLabel(init.targetDateResolution) : ''})
                          </span>
                        )}
                      </InfoTooltip>
                    )}
                  </span>
                ) : (
                  <span className="text-xs font-medium text-text-muted italic">No target date</span>
                )}
              </div>

              {/* Child Rollup */}
              {totalChildItems > 0 && (
                <div className="pt-1">
                  <div className="flex items-center justify-between mb-1.5">
                    <span className="text-xs text-text-muted">Child Rollup</span>
                    <span className="text-xs font-medium text-text-primary tabular-nums">
                      {completedChildItems} of {totalChildItems} completed ({initRollupPct}%)
                    </span>
                  </div>
                  <div className="w-full h-1.5 rounded-full bg-bg-hover overflow-hidden">
                    <div
                      className="h-full rounded-full bg-accent transition-all duration-300"
                      style={{ width: `${String(initRollupPct)}%` }}
                    />
                  </div>
                </div>
              )}
            </div>
          </div>

          {/* Divider */}
          <div className="mx-5 border-t border-border-primary" />

          {/* Overview */}
          <div className="px-5 py-4">
            <div className="text-[11px] font-medium text-text-muted mb-2.5">Overview</div>
            {overview ? (
              <div className="text-sm text-text-secondary leading-relaxed whitespace-pre-wrap break-words">
                {overview}
              </div>
            ) : (
              <p className="text-xs text-text-muted italic">No overview</p>
            )}
          </div>
        </div>
      </>
    );
  };

  return (
    <>
      {/* Backdrop */}
      <div
        role="presentation"
        className={`fixed inset-0 z-[150] transition-opacity duration-250 ${visible ? 'bg-black/20 backdrop-blur-[2px]' : 'opacity-0 pointer-events-none'}`}
        onClick={() => {
          closeDetailPanel();
        }}
      />

      {/* Panel — bottom sheet on mobile, side panel on desktop */}
      <div
        ref={panelRef}
        role="dialog"
        aria-modal="true"
        aria-labelledby="detail-panel-title"
        tabIndex={-1}
        className={`fixed z-[151] bg-bg-card shadow-2xl flex flex-col transition-transform duration-250 ease-out print:hidden outline-none
          inset-x-0 bottom-0 max-h-[75vh] rounded-t-lg border-t border-border-secondary
          md:inset-x-auto md:right-0 md:top-0 md:bottom-0 md:max-h-none md:rounded-none md:border-t-0 md:border-l md:w-[420px] md:max-w-[90vw]
          ${visible ? 'translate-y-0 md:translate-x-0' : 'translate-y-full md:translate-y-0 md:translate-x-full'}`}
      >
        {item.kind === 'issue' && renderIssueContent(item.data)}
        {item.kind === 'project' && renderProjectContent(item.data)}
        {item.kind === 'initiative' && renderInitiativeContent(item.data)}
      </div>
    </>
  );
}
