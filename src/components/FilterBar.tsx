import { useId, useRef, useState } from 'react';
import AnchoredPopover from '@/components/AnchoredPopover';
import type { Filters } from '@/types';
import Legend from './Legend';

interface Props {
  filters: Filters;
  onFiltersChange: (f: Filters) => void;
  externalCount?: number;
  showExternal?: boolean;
  onShowExternalChange?: (show: boolean) => void;
  allowExternalEdits?: boolean;
  onAllowExternalEditsChange?: (allow: boolean) => void;
  statusColumnHidden?: boolean;
  showLegendButton?: boolean;
  unloadedProjectCount?: number;
  loadingAllProjects?: boolean;
  onLoadAllProjects?: () => void;
  searchPlaceholder?: string;
}

// Icons
function SearchIcon() {
  return (
    <svg
      className="absolute left-2.5 text-text-muted pointer-events-none"
      width="14"
      height="14"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.5"
      strokeLinecap="round"
      strokeLinejoin="round"
    >
      <circle cx="11" cy="11" r="8" />
      <line x1="21" y1="21" x2="16.65" y2="16.65" />
    </svg>
  );
}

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

function HelpCircleIcon() {
  return (
    <svg
      width="12"
      height="12"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.75"
      strokeLinecap="round"
      strokeLinejoin="round"
      className="shrink-0"
    >
      <circle cx="12" cy="12" r="10" />
      <path d="M9.09 9a3 3 0 015.83 1c0 2-3 3-3 3" />
      <line x1="12" y1="17" x2="12.01" y2="17" />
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
  showLegendButton = false,
  unloadedProjectCount,
  loadingAllProjects = false,
  onLoadAllProjects,
  searchPlaceholder,
}: Props) {
  const [legendOpen, setLegendOpen] = useState(false);
  const rootRef = useRef<HTMLDivElement>(null);
  const legendTriggerRef = useRef<HTMLButtonElement>(null);
  const chipRowRef = useRef<HTMLDivElement>(null);
  const legendPanelId = useId();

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
      className="shrink-0 border-b border-border-primary bg-bg-header print:hidden relative z-20"
    >
      {/* Main filter row */}
      <div className="min-h-12 py-1.5 flex flex-wrap items-center gap-2 px-4">
        {/* Search */}
        <div className="relative flex items-center shrink-0">
          <SearchIcon />
          <input
            type="text"
            value={filters.search}
            onChange={(e) => onFiltersChange({ ...filters, search: e.target.value })}
            placeholder={searchPlaceholder ?? 'Search tasks…'}
            className="h-8 pl-8 pr-3 bg-bg-card border border-border-primary rounded-md text-text-primary text-xs outline-none transition-colors w-[155px] xl:w-[200px] hover:border-border-secondary focus:border-accent placeholder:text-text-muted"
          />
        </div>

        {/* Inline prompt to load remaining projects when filtering/searching in Initiative or Workspace view */}
        {showLoadAllProjects && (
          <button
            type="button"
            data-testid="load-all-projects-btn"
            disabled={loadingAllProjects}
            onClick={onLoadAllProjects}
            className="h-7 px-2.5 rounded-[5px] text-[11px] font-medium border border-accent/40 bg-accent/10 text-accent hover:bg-accent/20 transition-colors cursor-pointer disabled:opacity-50 disabled:cursor-wait inline-flex items-center gap-1.5 shrink-0"
          >
            {loadingAllProjects ? 'Loading projects…' : `Load all ${unloadedProjectCount} projects to search issues`}
          </button>
        )}

        {/* If Status column is hidden, provide compact Completed toggle */}
        {statusColumnHidden && (
          <>
            <div className="w-px h-5 bg-border-primary shrink-0" />
            <button
              type="button"
              onClick={() => onFiltersChange({ ...filters, showCompleted: !filters.showCompleted })}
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
        {onShowExternalChange && externalCount > 0 && (
          <>
            <div className="w-px h-5 bg-border-primary shrink-0" />
            <button
              type="button"
              onClick={() => onShowExternalChange(!showExternal)}
              aria-pressed={showExternal}
              title={
                showExternal ? 'Hide cross-project dependency ghost rows' : 'Show cross-project dependency ghost rows'
              }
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
            {showExternal && onAllowExternalEditsChange && (
              <button
                type="button"
                onClick={() => onAllowExternalEditsChange(!allowExternalEdits)}
                aria-pressed={allowExternalEdits}
                title={
                  allowExternalEdits
                    ? 'External issues are editable — click to lock read-only'
                    : 'External issues are read-only — click to enable inline editing'
                }
                className={`h-7 px-2.5 rounded-[5px] text-[11px] font-medium cursor-pointer transition-all border select-none active:scale-95 inline-flex items-center gap-1.5 shrink-0 ${
                  allowExternalEdits
                    ? 'border-amber-500/60 text-amber-500 bg-amber-500/10'
                    : 'bg-bg-card border-border-primary text-text-muted hover:border-border-secondary hover:text-text-secondary'
                }`}
              >
                <LockIcon unlocked={allowExternalEdits} />
                {allowExternalEdits ? 'Editing external' : 'Edit external'}
              </button>
            )}
          </>
        )}

        {/* Chart legend pop-up */}
        {showLegendButton && (
          <div className="ml-auto shrink-0">
            <button
              ref={legendTriggerRef}
              type="button"
              data-testid="legend-button"
              data-export-hide
              onClick={() => setLegendOpen((v) => !v)}
              aria-expanded={legendOpen}
              aria-haspopup="dialog"
              aria-controls={legendOpen ? legendPanelId : undefined}
              aria-label="Legend"
              title="Show chart legend"
              className={`h-7 px-2 rounded-[5px] text-[11px] font-medium cursor-pointer transition-all border select-none active:scale-95 inline-flex items-center gap-1 shrink-0 ${
                legendOpen
                  ? 'border-accent/60 text-accent bg-accent/10'
                  : 'bg-bg-card border-border-primary text-text-muted hover:border-border-secondary hover:text-text-secondary'
              }`}
            >
              <HelpCircleIcon />
              <span>Legend</span>
            </button>

            {legendOpen && (
              <AnchoredPopover
                anchorRef={legendTriggerRef}
                open={legendOpen}
                onClose={(restoreFocus) => {
                  setLegendOpen(false);
                  if (restoreFocus) legendTriggerRef.current?.focus();
                }}
                align="end"
                gap={6}
                viewportMargin={8}
                id={legendPanelId}
                role="dialog"
                aria-label="Chart legend"
                className="z-50 w-[230px] max-w-[calc(100vw-16px)] bg-bg-card border border-border-secondary rounded-lg shadow-xl p-3"
              >
                <Legend />
              </AnchoredPopover>
            )}
          </div>
        )}
      </div>

      {/* Active filter chips row */}
      {anyActiveChip && (
        <div
          ref={chipRowRef}
          className="flex items-center gap-1.5 px-4 py-1.5 border-t border-border-primary/50 bg-bg-primary/40 flex-wrap"
        >
          <span className="text-[10.5px] uppercase tracking-wider text-text-muted font-semibold mr-1">Filters</span>
          {hasSearch && (
            <ActiveChip label={`"${filters.search}"`} onClear={() => onFiltersChange({ ...filters, search: '' })} />
          )}
          {hasAssignee && (
            <ActiveChip label={filters.assignee} onClear={() => onFiltersChange({ ...filters, assignee: '' })} />
          )}
          {hasStatus && (
            <ActiveChip label={filters.status} onClear={() => onFiltersChange({ ...filters, status: '' })} />
          )}
          {hasDateRange && (
            <ActiveChip
              label={`${filters.dateFrom || '…'} → ${filters.dateTo || '…'}`}
              onClear={() => onFiltersChange({ ...filters, dateFrom: '', dateTo: '' })}
            />
          )}
          {hasHiddenCompleted && (
            <ActiveChip label="Completed hidden" onClear={() => onFiltersChange({ ...filters, showCompleted: true })} />
          )}
          <button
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

function ActiveChip({ label, onClear }: { label: string; onClear: () => void }) {
  return (
    <span className="inline-flex items-center gap-1 h-6 pl-2 pr-1 rounded-[5px] bg-accent/10 border border-accent/30 text-[11px] font-medium text-accent">
      <span className="truncate max-w-[180px]">{label}</span>
      <button
        onClick={onClear}
        className="flex items-center justify-center w-4 h-4 rounded hover:bg-accent/20 cursor-pointer"
        title="Clear filter"
      >
        <XIcon />
      </button>
    </span>
  );
}
