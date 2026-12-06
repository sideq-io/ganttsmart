import { useCallback, useEffect, useId, useMemo, useRef, useState } from 'react';
import AnchoredPopover from '@/components/AnchoredPopover';
import StatusIcon from '@/components/StatusIcon';
import type { Filters, Task } from '@/types';
import { Avatar } from '@/utils/avatar';
import { statusDotColorFor } from '@/utils/colors';
import { MOBILE_BREAKPOINT } from '@/utils/scheduleColumns';
import CustomDropdown from './CustomDropdown';
import type { DropdownOption } from './CustomDropdown';
import DateRangePicker from './DateRangePicker';
import Legend from './Legend';

interface Props {
  assignees: string[];
  statuses: string[];
  statusTypeByStatus?: Map<string, string> | Record<string, string>;
  tasks?: Task[];
  filters: Filters;
  onFiltersChange: (f: Filters) => void;
  showBaselines?: boolean;
  onShowBaselinesChange?: (show: boolean) => void;
  externalCount?: number;
  showExternal?: boolean;
  onShowExternalChange?: (show: boolean) => void;
  allowExternalEdits?: boolean;
  onAllowExternalEditsChange?: (allow: boolean) => void;
  statusColumnHidden?: boolean;
  isNarrow?: boolean;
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

function UsersIcon() {
  return (
    <svg
      width="13"
      height="13"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.5"
      strokeLinecap="round"
      strokeLinejoin="round"
      className="text-text-muted shrink-0"
    >
      <path d="M17 21v-2a4 4 0 00-4-4H5a4 4 0 00-4 4v2" />
      <circle cx="9" cy="7" r="4" />
      <path d="M23 21v-2a4 4 0 00-3-3.87" />
      <path d="M16 3.13a4 4 0 010 7.75" />
    </svg>
  );
}

function FilterIcon() {
  return (
    <svg
      width="13"
      height="13"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.5"
      strokeLinecap="round"
      strokeLinejoin="round"
      className="shrink-0"
    >
      <polygon points="22 3 2 3 10 12.46 10 19 14 21 14 12.46 22 3" />
    </svg>
  );
}

function BaselineIcon() {
  return (
    <svg width="14" height="10" viewBox="0 0 20 12" fill="none" className="shrink-0">
      <rect x="1" y="1" width="18" height="10" rx="2" stroke="currentColor" strokeWidth="1.5" strokeDasharray="3 2.4" />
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
  assignees,
  statuses,
  statusTypeByStatus,
  tasks,
  filters,
  onFiltersChange,
  showBaselines,
  onShowBaselinesChange,
  externalCount = 0,
  showExternal = true,
  onShowExternalChange,
  allowExternalEdits = false,
  onAllowExternalEditsChange,
  statusColumnHidden = false,
  isNarrow: isNarrowProp,
  showLegendButton = false,
  unloadedProjectCount,
  loadingAllProjects = false,
  onLoadAllProjects,
  searchPlaceholder,
}: Props) {
  const [internalIsNarrow, setInternalIsNarrow] = useState(() =>
    typeof window !== 'undefined' ? window.innerWidth < MOBILE_BREAKPOINT : false,
  );

  useEffect(() => {
    if (typeof window === 'undefined') return;
    const mq = window.matchMedia(`(min-width: ${MOBILE_BREAKPOINT}px)`);
    const update = () => setInternalIsNarrow(!mq.matches);
    update();
    mq.addEventListener('change', update);
    window.addEventListener('resize', update);
    return () => {
      mq.removeEventListener('change', update);
      window.removeEventListener('resize', update);
    };
  }, []);

  const isNarrow = isNarrowProp ?? internalIsNarrow;

  const [filterOpen, setFilterOpen] = useState(false);
  const [legendOpen, setLegendOpen] = useState(false);

  useEffect(() => {
    if (!isNarrow) {
      setFilterOpen(false);
    }
  }, [isNarrow]);
  const rootRef = useRef<HTMLDivElement>(null);
  const triggerRef = useRef<HTMLButtonElement>(null);
  const legendTriggerRef = useRef<HTMLButtonElement>(null);
  const chipRowRef = useRef<HTMLDivElement>(null);
  const panelId = useId();
  const legendPanelId = useId();

  const hasSearch = !!filters.search;
  const hasAssignee = !!filters.assignee;
  const hasStatus = !!filters.status;
  const hasDateRange = !!filters.dateFrom || !!filters.dateTo;
  const hasHiddenCompleted = !filters.showCompleted;
  // Search has its own box in the bar, so it isn't counted on the Filter button
  const activeFilterCount = [hasAssignee, hasStatus, hasDateRange, hasHiddenCompleted].filter(Boolean).length;
  const anyActiveChip = hasSearch || activeFilterCount > 0;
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

  const resolveStatusType = useCallback(
    (name: string): string => {
      if (statusTypeByStatus instanceof Map) {
        return statusTypeByStatus.get(name) ?? name;
      }
      if (statusTypeByStatus) {
        return statusTypeByStatus[name] ?? name;
      }
      if (tasks) {
        const found = tasks.find((t) => t.status === name);
        if (found?.statusType) return found.statusType;
      }
      return name;
    },
    [statusTypeByStatus, tasks],
  );

  // Build dropdown options
  const assigneeOptions: DropdownOption[] = useMemo(
    () => assignees.map((a) => ({ value: a, label: a, icon: <Avatar name={a} size="sm" /> })),
    [assignees],
  );

  const statusOptions: DropdownOption[] = useMemo(
    () =>
      statuses.map((s) => {
        const sType = resolveStatusType(s);
        return {
          value: s,
          label: s,
          icon: <StatusIcon type={sType} color={statusDotColorFor(sType)} size={13} />,
        };
      }),
    [statuses, resolveStatusType],
  );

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

        {/* Compact Filter button on narrow screens (< 768px) */}
        {isNarrow && (
          <>
            <div className="w-px h-5 bg-border-primary shrink-0" />
            <button
              ref={triggerRef}
              type="button"
              onClick={() => setFilterOpen((v) => !v)}
              aria-expanded={filterOpen}
              aria-controls={filterOpen ? panelId : undefined}
              title={
                activeFilterCount > 0
                  ? `Filter tasks — ${activeFilterCount} active`
                  : 'Filter tasks by assignee, status, date range and completion'
              }
              className={`shrink-0 inline-flex items-center gap-1.5 py-[7px] px-3 bg-bg-card border rounded-md text-xs font-medium cursor-pointer outline-none transition-colors hover:border-text-muted ${
                activeFilterCount > 0 || filterOpen
                  ? 'border-accent text-accent'
                  : 'border-border-secondary text-text-secondary'
              }`}
            >
              <FilterIcon />
              Filter
              {activeFilterCount > 0 && (
                <span
                  aria-hidden="true"
                  className="ml-0.5 min-w-[16px] h-4 px-1 rounded-full bg-accent text-white text-[10px] font-bold font-mono tabular-nums flex items-center justify-center"
                >
                  {activeFilterCount}
                </span>
              )}
            </button>

            {filterOpen && (
              <AnchoredPopover
                anchorRef={triggerRef}
                open={filterOpen}
                onClose={(restoreFocus) => {
                  setFilterOpen(false);
                  if (restoreFocus) triggerRef.current?.focus();
                }}
                closeOnScroll={false}
                gap={6}
                viewportMargin={8}
                id={panelId}
                role="group"
                aria-label="Filters"
                className="z-50 w-[240px] max-w-[calc(100vw-16px)] bg-bg-card border border-border-secondary rounded-lg shadow-xl p-3 flex flex-col gap-3"
              >
                <FilterField label="Assignee">
                  <CustomDropdown
                    value={filters.assignee}
                    options={assigneeOptions}
                    placeholder="Any assignee"
                    placeholderIcon={<UsersIcon />}
                    onChange={(v) => onFiltersChange({ ...filters, assignee: v })}
                    className="w-full"
                    ariaLabel="Assignee"
                  />
                </FilterField>

                <FilterField label="Status">
                  <CustomDropdown
                    value={filters.status}
                    options={statusOptions}
                    placeholder="Any status"
                    placeholderIcon={<StatusIcon type="unstarted" color={statusDotColorFor('unstarted')} size={13} />}
                    onChange={(v) => onFiltersChange({ ...filters, status: v })}
                    className="w-full"
                    ariaLabel="Status"
                  />
                </FilterField>

                <FilterField label="Date range">
                  <DateRangePicker
                    from={filters.dateFrom}
                    to={filters.dateTo}
                    onChange={(dateFrom, dateTo) => onFiltersChange({ ...filters, dateFrom, dateTo })}
                  />
                </FilterField>

                <button
                  type="button"
                  onClick={() => onFiltersChange({ ...filters, showCompleted: !filters.showCompleted })}
                  aria-pressed={filters.showCompleted}
                  title={filters.showCompleted ? 'Hide completed tasks' : 'Show completed tasks'}
                  className={`h-7 px-2.5 self-start rounded-[5px] text-[11px] font-medium cursor-pointer transition-all border select-none active:scale-95 inline-flex items-center gap-1.5 ${
                    filters.showCompleted
                      ? 'border-low/60 text-low bg-low/10'
                      : 'bg-bg-card border-border-primary text-text-muted hover:border-border-secondary hover:text-text-secondary'
                  }`}
                >
                  <CheckIcon />
                  Completed
                </button>
              </AnchoredPopover>
            )}
          </>
        )}

        {/* On desktop (>= 768px): if Status column is hidden, provide compact Completed toggle */}
        {!isNarrow && statusColumnHidden && (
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

        {/* Plan vs Actual — toggles the dashed baseline ghost bars */}
        {onShowBaselinesChange && (
          <>
            <div className="w-px h-5 bg-border-primary shrink-0" />
            <button
              onClick={() => onShowBaselinesChange(!showBaselines)}
              aria-pressed={showBaselines}
              title={
                showBaselines ? 'Hide original plan overlay (dashed bars)' : 'Show original plan overlay (dashed bars)'
              }
              className={`h-7 px-2.5 rounded-[5px] text-[11px] font-medium cursor-pointer transition-all border select-none active:scale-95 inline-flex items-center gap-1.5 shrink-0 ${
                showBaselines
                  ? 'border-accent/60 text-accent bg-accent/10'
                  : 'bg-bg-card border-border-primary text-text-muted hover:border-border-secondary hover:text-text-secondary'
              }`}
            >
              <BaselineIcon />
              Plan vs Actual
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
              <span className="hidden sm:inline">Legend</span>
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
                <Legend variant="popover" />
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

function FilterField({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div className="flex flex-col gap-1">
      <span className="text-[10.5px] uppercase tracking-wider text-text-muted font-semibold">{label}</span>
      {children}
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
