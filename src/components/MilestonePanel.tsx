import { useEffect, useRef, useState } from 'react';
import type { Milestone, Task } from '@/types';
import { formatDateShort } from '@/utils/date';
import { stripMarkdown } from '@/utils/markdown';
import { isTaskDone } from '@/utils/tasks';
import SingleDatePicker from './SingleDatePicker';
import InfoTooltip from './InfoTooltip';
import { openDetailPanel } from './detailPanelStore';
import {
  closeMilestonePanel,
  getMilestoneDateHandler,
  getMilestonePanelEntry,
  getMilestonePanelExternalEditState,
  getMilestonePanelIssues,
  registerMilestoneDetailTimerCancel,
  registerMilestonePanelHandlers,
  subscribeMilestonePanelContext,
  type OpenMilestonePanelOptions,
} from './milestonePanelStore';

export default function MilestonePanel() {
  const [milestone, setMilestone] = useState<Milestone | null>(null);
  const [issues, setIssues] = useState<Task[]>([]);
  const [openIsExternal, setOpenIsExternal] = useState(false);
  const [visible, setVisible] = useState(false);
  const [savingMilestoneId, setSavingMilestoneId] = useState<string | null>(null);
  const [, setContextVersion] = useState(0);
  const panelRef = useRef<HTMLDivElement>(null);
  const closeTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const detailOpenTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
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
    const clearDetailOpenTimer = () => {
      if (detailOpenTimerRef.current) {
        clearTimeout(detailOpenTimerRef.current);
        detailOpenTimerRef.current = null;
      }
    };
    const cancelRaf = () => {
      if (rafRef.current !== null) {
        cancelAnimationFrame(rafRef.current);
        rafRef.current = null;
      }
    };

    registerMilestoneDetailTimerCancel(clearDetailOpenTimer);
    registerMilestonePanelHandlers(
      (m: Milestone, list: Task[], options?: OpenMilestonePanelOptions) => {
        if (closeTimerRef.current) {
          clearTimeout(closeTimerRef.current);
          closeTimerRef.current = null;
        }
        clearDetailOpenTimer();
        cancelRaf();
        if (!isOpenRef.current) {
          previousFocusRef.current = document.activeElement instanceof HTMLElement ? document.activeElement : null;
          isOpenRef.current = true;
        }
        setMilestone(m);
        setIssues(list);
        setOpenIsExternal(Boolean(options?.isExternal));
        setSavingMilestoneId(null);
        rafRef.current = requestAnimationFrame(() => {
          rafRef.current = null;
          setVisible(true);
        });
      },
      () => {
        clearDetailOpenTimer();
        cancelRaf();
        isOpenRef.current = false;
        setVisible(false);
        restoreFocus();
        if (closeTimerRef.current) {
          clearTimeout(closeTimerRef.current);
        }
        closeTimerRef.current = setTimeout(() => {
          closeTimerRef.current = null;
          setMilestone(null);
        }, 250); // wait for slide-out
      },
    );
    const unsubscribe = subscribeMilestonePanelContext(() => {
      setContextVersion((v) => v + 1);
    });
    return () => {
      clearDetailOpenTimer();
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
      registerMilestoneDetailTimerCancel(null);
      registerMilestonePanelHandlers(null, null);
    };
  }, []);

  const isOpen = Boolean(milestone);

  // Move focus into the panel when opened
  useEffect(() => {
    if (!isOpen) return;
    if (!panelRef.current?.contains(document.activeElement)) {
      panelRef.current?.focus();
    }
  }, [isOpen]);

  // Close on Escape (capture so global shortcuts / search-clear in App never see it while open)
  useEffect(() => {
    if (!milestone) return;
    const handler = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !e.defaultPrevented) {
        e.preventDefault();
        e.stopPropagation();
        closeMilestonePanel();
      }
    };
    document.addEventListener('keydown', handler, true);
    return () => {
      document.removeEventListener('keydown', handler, true);
    };
  }, [milestone]);

  // Close on click outside (ignoring portalled popovers such as SingleDatePicker)
  useEffect(() => {
    if (!milestone) return;
    const handler = (e: MouseEvent) => {
      const target = e.target as Node | null;
      const targetEl = target instanceof Element ? target : target?.parentElement;
      if (targetEl?.closest('[data-popover]')) return;
      if (panelRef.current && !panelRef.current.contains(target)) {
        closeMilestonePanel();
      }
    };
    const timer = setTimeout(() => {
      document.addEventListener('mousedown', handler);
    }, 50);
    return () => {
      clearTimeout(timer);
      document.removeEventListener('mousedown', handler);
    };
  }, [milestone]);

  if (!milestone) return null;

  const liveEntry = getMilestonePanelEntry(milestone.id);
  const resolvedEffectiveTarget =
    liveEntry?.milestone.effectiveTargetDate ?? liveEntry?.milestone.targetDate ?? milestone.effectiveTargetDate;
  const resolvedIsImplicit =
    liveEntry?.milestone.isTargetImplicit ?? (liveEntry?.milestone.targetDate ? false : milestone.isTargetImplicit);
  const resolvedDerivedCount = liveEntry?.milestone.derivedIssueCount ?? milestone.derivedIssueCount;
  const currentMilestone: Milestone = liveEntry
    ? {
        ...milestone,
        ...liveEntry.milestone,
        ...(resolvedEffectiveTarget !== undefined ? { effectiveTargetDate: resolvedEffectiveTarget } : {}),
        ...(resolvedIsImplicit !== undefined ? { isTargetImplicit: resolvedIsImplicit } : {}),
        ...(resolvedDerivedCount !== undefined ? { derivedIssueCount: resolvedDerivedCount } : {}),
      }
    : milestone;

  const currentIssues = getMilestonePanelIssues(currentMilestone.id) ?? issues;
  const { allowExternalEdits } = getMilestonePanelExternalEditState();
  const isExternal = liveEntry?.isExternal ?? openIsExternal;
  const isLockedExternal = isExternal && !allowExternalEdits;
  const dateHandler = getMilestoneDateHandler();
  const canEditDate = Boolean(dateHandler) && !isLockedExternal;
  const saving = savingMilestoneId === currentMilestone.id;

  const resolvedDateStr = currentMilestone.targetDate ?? currentMilestone.effectiveTargetDate ?? null;
  const targetDate = resolvedDateStr ? new Date(resolvedDateStr + 'T00:00:00') : null;
  const today = new Date();
  today.setHours(0, 0, 0, 0);
  const daysLeft = targetDate ? Math.round((targetDate.getTime() - today.getTime()) / 86400000) : null;
  const overdue = daysLeft !== null && daysLeft < 0;
  const desc = currentMilestone.description ? stripMarkdown(currentMilestone.description) : '';

  const completed = currentIssues.filter((t) => isTaskDone(t)).length;
  const progress = currentIssues.length > 0 ? Math.round((completed / currentIssues.length) * 100) : 0;

  const targetId = currentMilestone.id;
  const handleDateChange = async (value: string) => {
    const updateDate = getMilestoneDateHandler();
    if (!value || !updateDate || isLockedExternal) return;
    setSavingMilestoneId(targetId);
    try {
      const ok = await updateDate(targetId, value);
      if (ok === false) return;
      setMilestone((prev) =>
        prev && prev.id === targetId
          ? { ...prev, targetDate: value, isTargetImplicit: false, effectiveTargetDate: value }
          : prev,
      );
    } catch {
      // Handler rejected; keep previous confirmed state
    } finally {
      setSavingMilestoneId((prev) => (prev === targetId ? null : prev));
    }
  };

  return (
    <>
      {/* Backdrop */}
      <div
        role="presentation"
        className={`fixed inset-0 z-[150] transition-opacity duration-250 ${visible ? 'bg-black/20 backdrop-blur-[2px]' : 'opacity-0 pointer-events-none'}`}
        onClick={() => {
          closeMilestonePanel();
        }}
      />

      {/* Panel — bottom sheet on mobile, side panel on desktop */}
      <div
        ref={panelRef}
        role="dialog"
        aria-modal="true"
        aria-labelledby="milestone-panel-title"
        tabIndex={-1}
        className={`fixed z-[151] bg-bg-card shadow-2xl flex flex-col transition-transform duration-250 ease-out print:hidden outline-none
          inset-x-0 bottom-0 max-h-[75vh] rounded-t-lg border-t border-border-secondary
          md:inset-x-auto md:right-0 md:top-0 md:bottom-0 md:max-h-none md:rounded-none md:border-t-0 md:border-l md:w-[420px] md:max-w-[90vw]
          ${visible ? 'translate-y-0 md:translate-x-0' : 'translate-y-full md:translate-y-0 md:translate-x-full'}`}
      >
        {/* Header */}
        <div className="flex items-center justify-between px-5 py-4 border-b border-border-primary shrink-0">
          <div className="flex items-center gap-2 min-w-0">
            <span className="w-3 h-3 rotate-45 rounded-[2px] border-2 border-milestone bg-milestone/30 shrink-0" />
            <span className="text-[10px] font-bold uppercase tracking-wider text-milestone">Milestone</span>
            {isLockedExternal && (
              <span className="text-[10px] font-medium px-1.5 py-0.5 rounded-[4px] bg-bg-hover text-text-muted">
                Read-only
              </span>
            )}
          </div>
          <button
            type="button"
            onClick={() => {
              closeMilestonePanel();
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

        {/* Content — scrollable */}
        <div className="flex-1 overflow-y-auto">
          <div className="px-5 pt-5 pb-4">
            <h2 id="milestone-panel-title" className="text-base font-semibold text-text-primary leading-snug mb-4">
              {currentMilestone.name}
            </h2>

            <div className="space-y-3">
              {/* Target date — editable when a handler is registered and external edits are allowed */}
              <div className="flex items-center justify-between gap-3">
                <span className="text-xs text-text-muted shrink-0">Target Date</span>
                {canEditDate ? (
                  <SingleDatePicker
                    taskId={currentMilestone.id}
                    kind="due"
                    value={currentMilestone.targetDate}
                    title={
                      currentMilestone.targetDate
                        ? formatDateShort(currentMilestone.targetDate)
                        : currentMilestone.isTargetImplicit && currentMilestone.effectiveTargetDate
                          ? `Estimated ~${formatDateShort(currentMilestone.effectiveTargetDate)}`
                          : 'Not set'
                    }
                    disabled={saving}
                    ariaLabel={`Edit target date for ${currentMilestone.name}`}
                    popoverLabel={`Target date for ${currentMilestone.name}`}
                    onChange={(iso) => {
                      if (iso === currentMilestone.targetDate) return;
                      void handleDateChange(iso);
                    }}
                  >
                    {currentMilestone.targetDate ? (
                      formatDateShort(currentMilestone.targetDate)
                    ) : currentMilestone.isTargetImplicit && currentMilestone.effectiveTargetDate ? (
                      <span className="italic opacity-75">
                        ~{formatDateShort(currentMilestone.effectiveTargetDate)}
                      </span>
                    ) : (
                      <span className="text-text-muted">Not set</span>
                    )}
                  </SingleDatePicker>
                ) : (
                  <span className="text-xs font-medium text-text-primary tabular-nums">
                    {currentMilestone.targetDate
                      ? formatDateShort(currentMilestone.targetDate)
                      : currentMilestone.isTargetImplicit && currentMilestone.effectiveTargetDate
                        ? `~${formatDateShort(currentMilestone.effectiveTargetDate)}`
                        : 'Not set'}
                  </span>
                )}
              </div>

              {currentMilestone.isTargetImplicit && currentMilestone.effectiveTargetDate && (
                <div className="flex items-center justify-between gap-3">
                  <span className="text-xs text-text-muted shrink-0">Estimated</span>
                  <InfoTooltip content="Estimated from the latest due date of assigned issues because no explicit target date is set in Linear.">
                    {(tipProps) => (
                      <span
                        className="text-xs text-text-secondary tabular-nums cursor-help"
                        data-testid="milestone-estimated-date"
                        {...tipProps}
                      >
                        ~{formatDateShort(currentMilestone.effectiveTargetDate ?? '')} (from{' '}
                        {String(currentMilestone.derivedIssueCount ?? currentIssues.length)}{' '}
                        {(currentMilestone.derivedIssueCount ?? currentIssues.length) === 1 ? 'issue' : 'issues'})
                      </span>
                    )}
                  </InfoTooltip>
                </div>
              )}

              {daysLeft !== null && (
                <div className="flex items-center justify-between">
                  <span className="text-xs text-text-muted">Status</span>
                  <span
                    className="text-xs font-medium tabular-nums"
                    style={{
                      color: overdue
                        ? 'var(--color-urgent)'
                        : daysLeft <= 7
                          ? 'var(--color-high)'
                          : 'var(--color-text-secondary)',
                    }}
                  >
                    {overdue
                      ? `${String(Math.abs(daysLeft))}d overdue`
                      : daysLeft === 0
                        ? 'Due today'
                        : `${String(daysLeft)}d remaining`}
                  </span>
                </div>
              )}

              {currentMilestone.updatedAt && (
                <div className="flex items-center justify-between">
                  <span className="text-xs text-text-muted">Last updated</span>
                  <span className="text-xs text-text-secondary tabular-nums">
                    {new Date(currentMilestone.updatedAt).toLocaleDateString('en-US', {
                      month: 'short',
                      day: 'numeric',
                      year: 'numeric',
                    })}
                  </span>
                </div>
              )}
            </div>
          </div>

          {/* Progress across linked issues */}
          {currentIssues.length > 0 && (
            <div className="px-5 pb-4">
              <div className="p-3 rounded-lg bg-bg-primary border border-border-primary">
                <div className="flex items-center justify-between text-[11px] mb-2">
                  <span className="text-text-muted font-medium">Issue Progress</span>
                  <span className="text-text-secondary font-semibold">
                    {completed}/{currentIssues.length} ({progress}%)
                  </span>
                </div>
                <div className="h-2 rounded-full bg-border-primary overflow-hidden">
                  <div
                    className="h-full rounded-full transition-all"
                    style={{
                      width: `${String(progress)}%`,
                      background: progress === 100 ? 'var(--color-success)' : 'var(--color-accent)',
                    }}
                  />
                </div>
              </div>
            </div>
          )}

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

          {/* Linked issues */}
          {currentIssues.length > 0 && (
            <>
              <div className="mx-5 border-t border-border-primary" />
              <div className="px-5 py-4">
                <div className="text-[11px] font-medium text-text-muted mb-2.5">Issues ({currentIssues.length})</div>
                <div className="space-y-1.5">
                  {currentIssues.map((t) => {
                    const done = isTaskDone(t);
                    const hasNoDueDate = Boolean(t.isUnscheduledExternal || t.isUnscheduled) || !t.due;
                    return (
                      <button
                        key={t.id}
                        type="button"
                        onClick={() => {
                          if (detailOpenTimerRef.current) {
                            clearTimeout(detailOpenTimerRef.current);
                            detailOpenTimerRef.current = null;
                          }
                          closeMilestonePanel();
                          detailOpenTimerRef.current = setTimeout(() => {
                            detailOpenTimerRef.current = null;
                            openDetailPanel(t);
                          }, 260);
                        }}
                        className="w-full flex items-center gap-2 p-2 rounded-md border border-border-primary hover:border-border-secondary hover:bg-bg-hover transition-colors cursor-pointer text-left"
                      >
                        <span className="font-mono tabular-nums text-[10px] text-text-muted shrink-0">{t.id}</span>
                        <span
                          className={`text-[12px] text-text-primary truncate flex-1 ${done ? 'line-through opacity-60' : ''}`}
                        >
                          {t.title}
                        </span>
                        <span className="text-[10px] text-text-muted tabular-nums shrink-0">
                          {hasNoDueDate ? 'No due date' : formatDateShort(t.due)}
                        </span>
                      </button>
                    );
                  })}
                </div>
              </div>
            </>
          )}
        </div>
      </div>
    </>
  );
}
