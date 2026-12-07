import { useRef } from 'react';
import type { Filters } from '@/types';
import InfoTooltip from './InfoTooltip';

interface Props {
  filters: Filters;
  onFiltersChange: (f: Filters) => void;
  externalCount?: number;
  showExternal?: boolean;
  onShowExternalChange?: (show: boolean) => void;
  allowExternalEdits?: boolean;
  onAllowExternalEditsChange?: (allow: boolean) => void;
  statusColumnHidden?: boolean;
  unloadedProjectCount?: number;
  loadingAllProjects?: boolean;
  onLoadAllProjects?: () => void;
}

// Icons
function CrossProjectIcon() {
  return (
    <svg
      width="12"
      height="12"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.5"
      strokeLinecap="round"
      strokeLinejoin="round"
      className="shrink-0"
    >
      <path d="M10 13a5 5 0 007.54.54l3-3a5 5 0 00-7.07-7.07l-1.72 1.71" />
      <path d="M14 11a5 5 0 00-7.54-.54l-3 3a5 5 0 007.07 7.07l1.71-1.71" />
    </svg>
  );
}

function LockIcon({ unlocked }: { unlocked?: boolean }) {
  return unlocked ? (
    <svg
      width="11"
      height="11"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.5"
      strokeLinecap="round"
      strokeLinejoin="round"
      className="shrink-0"
    >
      <rect x="3" y="11" width="18" height="11" rx="2" ry="2" />
      <path d="M7 11V7a5 5 0 019.9-1" />
    </svg>
  ) : (
    <svg
      width="11"
      height="11"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.5"
      strokeLinecap="round"
      strokeLinejoin="round"
      className="shrink-0"
    >
      <rect x="3" y="11" width="18" height="11" rx="2" ry="2" />
      <path d="M7 11V7a5 5 0 0110 0v4" />
    </svg>
  );
}

function CheckIcon() {
  return (
    <svg
      width="12"
      height="12"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.5"
      strokeLinecap="round"
      strokeLinejoin="round"
      className="shrink-0"
    >
      <polyline points="20 6 9 17 4 12" />
    </svg>
  );
}

function XIcon() {
  return (
    <svg
      width="11"
      height="11"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.5"
      strokeLinecap="round"
      aria-hidden="true"
    >
      <line x1="18" y1="6" x2="6" y2="18" />
      <line x1="6" y1="6" x2="18" y2="18" />
    </svg>
  );
}

export default function FilterBar({
  filters,
  onFiltersChange,
  externalCount = 0,
  showExternal = true,
  onShowExternalChange,
  allowExternalEdits = false,
  onAllowExternalEditsChange,
  statusColumnHidden = false,
  unloadedProjectCount,
  loadingAllProjects = false,
  onLoadAllProjects,
}: Props) {
  const rootRef = useRef<HTMLDivElement>(null);
  const chipRowRef = useRef<HTMLDivElement>(null);

  const hasSearch = !!filters.search;
  const hasAssignee = !!filters.assignee;
  const hasStatus = !!filters.status;
  const hasDateRange = !!filters.dateFrom || !!filters.dateTo;
  const hasHiddenCompleted = !filters.showCompleted;
  const anyActiveChip = hasSearch || hasAssignee || hasStatus || hasDateRange || hasHiddenCompleted;
  const showLoadAllProjects =
    Boolean(filters.search.trim() || filters.assignee || filters.status) &&
    (unloadedProjectCount ?? 0) > 0 &&
    Boolean(onLoadAllProjects);
  const showCrossProject = Boolean(onShowExternalChange && externalCount > 0);
  const hasMainRow = showLoadAllProjects || statusColumnHidden || showCrossProject;
  const hasContent = hasMainRow || anyActiveChip;

  const clearAll = () => {
    onFiltersChange({
      ...filters,
      search: '',
      assignee: '',
      status: '',
      dateFrom: '',
      dateTo: '',
      showCompleted: true,
    });
  };

  return (
    <div
      ref={rootRef}
      data-testid="filter-bar"
      className={`shrink-0 bg-bg-header print:hidden relative z-20 ${hasContent ? 'border-b border-border-primary' : ''}`}
    >
      {/* Main controls row (rendered only when secondary controls or unloaded-project prompt are needed) */}
      {hasMainRow && (
        <div className="min-h-10 py-1.5 flex flex-wrap items-center gap-2 px-4">
          {/* Inline prompt to load remaining projects when filtering/searching in Initiative or Workspace view */}
          {showLoadAllProjects && (
            <button
              type="button"
              data-testid="load-all-projects-btn"
              disabled={loadingAllProjects}
              onClick={onLoadAllProjects}
              className="h-7 px-2.5 rounded-[5px] text-[11px] font-medium border border-accent/40 bg-accent/10 text-accent hover:bg-accent/20 transition-colors cursor-pointer disabled:opacity-50 disabled:cursor-wait inline-flex items-center gap-1.5 shrink-0"
            >
              {loadingAllProjects
                ? 'Loading projects…'
                : `Load all ${String(unloadedProjectCount ?? 0)} projects to search issues`}
            </button>
          )}

          {/* If Status column is hidden, provide compact Completed toggle */}
          {statusColumnHidden && (
            <>
              {showLoadAllProjects && <div className="w-px h-5 bg-border-primary shrink-0" />}
              <button
                type="button"
                onClick={() => {
                  onFiltersChange({ ...filters, showCompleted: !filters.showCompleted });
                }}
                aria-pressed={filters.showCompleted}
                title={filters.showCompleted ? 'Hide completed tasks' : 'Show completed tasks'}
                className={`h-7 px-2.5 rounded-[5px] text-[11px] font-medium cursor-pointer transition-all border select-none active:scale-95 inline-flex items-center gap-1.5 shrink-0 ${
                  filters.showCompleted
                    ? 'border-low/60 text-low bg-low/10'
                    : 'bg-bg-card border-border-primary text-text-muted hover:border-border-secondary hover:text-text-secondary'
                }`}
              >
                <CheckIcon />
                Completed
              </button>
            </>
          )}

          {/* Cross-project dependencies visibility + write mode */}
          {showCrossProject && (
            <>
              {(showLoadAllProjects || statusColumnHidden) && <div className="w-px h-5 bg-border-primary shrink-0" />}
              <InfoTooltip content="Shows or hides linked issues from other projects as read-only rows with cross-project dependency arrows.">
                {(tipProps) => (
                  <button
                    type="button"
                    onClick={() => {
                      onShowExternalChange?.(!showExternal);
                    }}
                    aria-pressed={showExternal}
                    {...tipProps}
                    className={`h-7 px-2.5 rounded-[5px] text-[11px] font-medium cursor-pointer transition-all border select-none active:scale-95 inline-flex items-center gap-1.5 shrink-0 ${
                      showExternal
                        ? 'border-accent/60 text-accent bg-accent/10'
                        : 'bg-bg-card border-border-primary text-text-muted hover:border-border-secondary hover:text-text-secondary'
                    }`}
                  >
                    <CrossProjectIcon />
                    Cross-project
                    <span className="font-mono text-[10px] opacity-80">{externalCount}</span>
                  </button>
                )}
              </InfoTooltip>
              {showExternal && onAllowExternalEditsChange && (
                <InfoTooltip content="Unlocks cross-project issues for dragging and inline editing directly in Linear, or locks them back to read-only.">
                  {(tipProps) => (
                    <button
                      type="button"
                      onClick={() => {
                        onAllowExternalEditsChange(!allowExternalEdits);
                      }}
                      aria-pressed={allowExternalEdits}
                      {...tipProps}
                      className={`h-7 px-2.5 rounded-[5px] text-[11px] font-medium cursor-pointer transition-all border select-none active:scale-95 inline-flex items-center gap-1.5 shrink-0 ${
                        allowExternalEdits
                          ? 'border-medium/60 text-medium bg-medium/10'
                          : 'bg-bg-card border-border-primary text-text-muted hover:border-border-secondary hover:text-text-secondary'
                      }`}
                    >
                      <LockIcon unlocked={allowExternalEdits} />
                      {allowExternalEdits ? 'Editing external' : 'Edit external'}
                    </button>
                  )}
                </InfoTooltip>
              )}
            </>
          )}
        </div>
      )}

      {/* Active filter chips row */}
      {anyActiveChip && (
        <div
          ref={chipRowRef}
          className={`flex items-center gap-1.5 px-4 py-1.5 bg-bg-primary/40 flex-wrap ${
            hasMainRow ? 'border-t border-border-primary/50' : ''
          }`}
        >
          <span className="text-[10.5px] uppercase tracking-wider text-text-muted font-semibold mr-1">Filters</span>
          {hasSearch && (
            <ActiveChip
              label={`"${filters.search}"`}
              clearLabel="Clear search filter"
              onClear={() => {
                onFiltersChange({ ...filters, search: '' });
              }}
            />
          )}
          {hasAssignee && (
            <ActiveChip
              label={filters.assignee}
              clearLabel="Clear assignee filter"
              onClear={() => {
                onFiltersChange({ ...filters, assignee: '' });
              }}
            />
          )}
          {hasStatus && (
            <ActiveChip
              label={filters.status}
              clearLabel="Clear status filter"
              onClear={() => {
                onFiltersChange({ ...filters, status: '' });
              }}
            />
          )}
          {hasDateRange && (
            <ActiveChip
              label={`${filters.dateFrom || '…'} → ${filters.dateTo || '…'}`}
              clearLabel="Clear date range filter"
              onClear={() => {
                onFiltersChange({ ...filters, dateFrom: '', dateTo: '' });
              }}
            />
          )}
          {hasHiddenCompleted && (
            <ActiveChip
              label="Completed hidden"
              clearLabel="Clear completed tasks filter"
              onClear={() => {
                onFiltersChange({ ...filters, showCompleted: true });
              }}
            />
          )}
          <button
            type="button"
            onClick={clearAll}
            className="ml-1 text-[11px] text-text-muted hover:text-text-primary cursor-pointer underline underline-offset-2 decoration-dotted"
          >
            Clear all
          </button>
        </div>
      )}
    </div>
  );
}

function ActiveChip({ label, clearLabel, onClear }: { label: string; clearLabel: string; onClear: () => void }) {
  return (
    <span className="inline-flex items-center gap-1 h-6 pl-2 pr-1 rounded-[5px] bg-accent/10 border border-accent/30 text-[11px] font-medium text-accent">
      <span className="truncate max-w-[180px]">{label}</span>
      <button
        type="button"
        onClick={onClear}
        className="flex items-center justify-center w-4 h-4 rounded hover:bg-accent/20 cursor-pointer"
        aria-label={clearLabel}
        title={clearLabel}
      >
        <XIcon />
      </button>
    </span>
  );
}
