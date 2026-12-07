import { lazy, memo, Suspense, useCallback, useEffect, useId, useRef, useState } from 'react';
import type { ThemePreference } from '@/hooks/useTheme';
import type { ActiveScope, InitiativeNode, ProjectNode } from '@/types';
import { Avatar } from '@/utils/avatar';
import { exportAsPng, exportAsPdf } from '@/utils/export';
import { isSafeUrl } from '@/utils/url';
import AnchoredPopover from './AnchoredPopover';
import ErrorBoundary from './ErrorBoundary';
import FolderBreadcrumb from './FolderBreadcrumb';
import InfoTooltip from './InfoTooltip';
import Legend from './Legend';
import Logo from './Logo';
import ThemeToggle from './ThemeToggle';
import { toastError, toastReload, toastSuccess } from './toastStore';

const FeedbackDialog = lazy(() => import('./FeedbackDialog'));

interface Props {
  projectName: string;
  loading: boolean;
  lastSynced: string;
  onRefresh: () => void;
  onDisconnectLinear: () => void | Promise<void>;
  onSignOut: () => void;
  theme: ThemePreference;
  onThemeChange: (theme: ThemePreference) => void;
  activeScope: ActiveScope;
  initiatives: InitiativeNode[];
  projectNodes: ProjectNode[];
  preferredInitiativePath?: string[];
  onSelectScope: (scope: ActiveScope, initiativePath?: string[]) => void;
  entityName?: string;
  userName?: string;
  linearToken?: string;
  linearProjectUrl?: string | null;
  isLinkedInLinear?: boolean;
  linkingToLinear?: boolean;
  onAddToLinear?: () => void;
  /** Opens the Days Off manager; the menu entry is hidden when omitted */
  onOpenDaysOff?: () => void;
  daysOffCount?: number;
}

const iconBtn =
  'flex items-center justify-center w-8 h-8 rounded-md text-text-secondary hover:bg-bg-hover hover:text-text-primary transition-colors cursor-pointer';

const ghostBtn =
  'flex items-center gap-1.5 px-2.5 h-8 rounded-md text-xs font-medium text-text-secondary hover:bg-bg-hover hover:text-text-primary transition-colors cursor-pointer whitespace-nowrap shrink-0';

function FeedbackIcon() {
  return (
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
      <path d="M21 15a2 2 0 0 1-2 2H7l-4 4V5a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2z" />
      <path d="M12 7v6" />
      <path d="M9 10h6" />
    </svg>
  );
}

function HelpCircleIcon() {
  return (
    <svg
      width="14"
      height="14"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.5"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      <circle cx="12" cy="12" r="10" />
      <path d="M9.09 9a3 3 0 015.83 1c0 2-3 3-3 3" />
      <line x1="12" y1="17" x2="12.01" y2="17" />
    </svg>
  );
}

function LinkPlusIcon() {
  return (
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
      <path d="M10 13a5 5 0 0 0 7.54.54l3-3a5 5 0 0 0-7.07-7.07l-1.72 1.71" />
      <path d="M14 11a5 5 0 0 0-7.54-.54l-3 3a5 5 0 0 0 7.07 7.07l1.71-1.71" />
    </svg>
  );
}

function ExternalLinkIcon({ className = 'shrink-0' }: { className?: string }) {
  return (
    <svg
      width="12"
      height="12"
      className={className}
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.5"
      strokeLinecap="round"
      strokeLinejoin="round"
    >
      <path d="M18 13v6a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2h6" />
      <polyline points="15 3 21 3 21 9" />
      <line x1="10" y1="14" x2="21" y2="3" />
    </svg>
  );
}

function CalendarOffIcon() {
  return (
    <svg
      width="14"
      height="14"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.5"
      strokeLinecap="round"
      strokeLinejoin="round"
      className="shrink-0"
    >
      <rect x="3" y="4" width="18" height="18" rx="2" ry="2" />
      <line x1="16" y1="2" x2="16" y2="6" />
      <line x1="8" y1="2" x2="8" y2="6" />
      <line x1="3" y1="10" x2="21" y2="10" />
      <path d="M9 15l6 4M15 15l-6 4" />
    </svg>
  );
}

function CheckCircleIcon() {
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
    >
      <path d="M22 11.08V12a10 10 0 1 1-5.93-9.14" />
      <polyline points="22 4 12 14.01 9 11.01" />
    </svg>
  );
}

function ChevronDownIcon({ className }: { className?: string }) {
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
      className={className}
      aria-hidden="true"
    >
      <polyline points="6 9 12 15 18 9" />
    </svg>
  );
}

export default memo(function Header({
  projectName,
  loading,
  lastSynced,
  onRefresh,
  onDisconnectLinear,
  onSignOut,
  theme,
  onThemeChange,
  activeScope,
  initiatives,
  projectNodes,
  preferredInitiativePath,
  onSelectScope,
  entityName,
  userName,
  linearToken,
  linearProjectUrl,
  isLinkedInLinear,
  linkingToLinear,
  onAddToLinear,
  onOpenDaysOff,
  daysOffCount = 0,
}: Props) {
  const [showAccountMenu, setShowAccountMenu] = useState(false);
  const [showExportSubmenu, setShowExportSubmenu] = useState(false);
  const [confirmDisconnect, setConfirmDisconnect] = useState(false);
  const [showFeedbackDialog, setShowFeedbackDialog] = useState(false);
  const [showLegend, setShowLegend] = useState(false);
  const [exportingFormat, setExportingFormat] = useState<'png' | 'pdf' | null>(null);
  const accountRef = useRef<HTMLDivElement>(null);
  const accountBtnRef = useRef<HTMLButtonElement>(null);
  const exportBtnRef = useRef<HTMLButtonElement>(null);
  const disconnectBtnRef = useRef<HTMLButtonElement>(null);
  const cancelDisconnectBtnRef = useRef<HTMLButtonElement>(null);
  const legendBtnRef = useRef<HTMLButtonElement>(null);
  const exportSubmenuId = useId();
  const legendPanelId = useId();

  const closeAccountMenu = useCallback((opts?: { returnFocus?: boolean }) => {
    setShowAccountMenu(false);
    setShowExportSubmenu(false);
    setConfirmDisconnect(false);
    if (opts?.returnFocus) {
      accountBtnRef.current?.focus();
    }
  }, []);

  // Close menus on outside click or Escape
  useEffect(() => {
    if (!showAccountMenu) return;
    const onMouseDown = (e: MouseEvent) => {
      if (accountRef.current && !accountRef.current.contains(e.target as Node)) {
        closeAccountMenu();
      }
    };
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        e.stopPropagation();
        if (showExportSubmenu) {
          setShowExportSubmenu(false);
          exportBtnRef.current?.focus();
        } else if (confirmDisconnect) {
          setConfirmDisconnect(false);
          requestAnimationFrame(() => disconnectBtnRef.current?.focus());
        } else {
          closeAccountMenu({ returnFocus: true });
        }
      }
    };
    document.addEventListener('mousedown', onMouseDown);
    window.addEventListener('keydown', onKeyDown, true);
    return () => {
      document.removeEventListener('mousedown', onMouseDown);
      window.removeEventListener('keydown', onKeyDown, true);
    };
  }, [showAccountMenu, showExportSubmenu, confirmDisconnect, closeAccountMenu]);

  useEffect(() => {
    if (confirmDisconnect) {
      cancelDisconnectBtnRef.current?.focus();
    }
  }, [confirmDisconnect]);

  const handleExport = async (format: 'png' | 'pdf') => {
    if (exportingFormat !== null) return;
    closeAccountMenu();
    setExportingFormat(format);
    try {
      const el = document.getElementById('gantt-export-target');
      if (!el) {
        toastError('Nothing to export — load a project first.');
        return;
      }
      if (format === 'png') await exportAsPng(el);
      else await exportAsPdf(el);
      toastSuccess(`Exported as ${format.toUpperCase()}`);
    } catch (e) {
      toastError(`Export failed: ${(e as Error).message}`);
    } finally {
      setExportingFormat(null);
    }
  };

  const canLinkToLinear = Boolean(
    onAddToLinear && (activeScope.kind === 'initiative' || activeScope.kind === 'project') && Boolean(activeScope.id),
  );
  const linearEntityLabel = activeScope.kind === 'initiative' ? 'initiative' : 'project';

  return (
    <header className="h-[52px] shrink-0 border-b border-border-primary bg-bg-header flex items-center px-4 gap-3 print:hidden">
      {/* Left: brand + breadcrumb */}
      <div className="flex items-center gap-2 min-w-0">
        <Logo />
        <span className="text-sm font-semibold text-text-primary tracking-tight whitespace-nowrap">GanttSmart</span>
        <span className="text-text-muted text-sm">/</span>
        <FolderBreadcrumb
          activeScope={activeScope}
          initiatives={initiatives}
          projects={projectNodes}
          {...(preferredInitiativePath !== undefined ? { preferredInitiativePath } : {})}
          onSelectScope={onSelectScope}
          placeholder={entityName || projectName || 'Select scope'}
        />
      </div>

      {/* Spacer */}
      <div className="flex-1" />

      {/* Right: actions */}
      <div className="flex items-center gap-1 shrink-0">
        {lastSynced && (
          <span className="hidden xl:inline text-[11px] text-text-muted mr-1 whitespace-nowrap shrink-0">
            Synced <span className="font-mono tabular-nums">{lastSynced}</span>
          </span>
        )}

        {/* Refresh */}
        <button onClick={onRefresh} className={ghostBtn} title="Refresh (R)">
          {loading ? (
            <span className="inline-block w-3.5 h-3.5 border-2 border-text-muted border-t-accent rounded-full animate-spin" />
          ) : (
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
              <polyline points="23 4 23 10 17 10" />
              <polyline points="1 20 1 14 7 14" />
              <path d="M3.51 9a9 9 0 0114.85-3.36L23 10M1 14l4.64 4.36A9 9 0 0020.49 15" />
            </svg>
          )}
          <span>Sync</span>
        </button>

        {/* Divider */}
        <div className="w-px h-5 bg-border-primary mx-1" />

        {/* Feedback */}
        <button
          type="button"
          onClick={() => {
            setShowLegend(false);
            closeAccountMenu();
            setShowFeedbackDialog(true);
          }}
          className={ghostBtn}
          aria-label="Feedback"
          title="Feedback"
        >
          <FeedbackIcon />
          <span>Feedback</span>
        </button>

        {showFeedbackDialog && (
          <ErrorBoundary
            fallback={null}
            onError={() => {
              setShowFeedbackDialog(false);
              toastReload('Failed to load feedback dialog — reload to get the latest version.');
            }}
          >
            <Suspense fallback={null}>
              <FeedbackDialog
                initialType="feature"
                linearToken={linearToken ?? ''}
                projectName={projectName}
                onClose={() => {
                  setShowFeedbackDialog(false);
                }}
              />
            </Suspense>
          </ErrorBoundary>
        )}

        {/* Chart legend */}
        <button
          ref={legendBtnRef}
          type="button"
          data-testid="legend-button"
          data-export-hide
          onClick={() => {
            const next = !showLegend;
            if (next) closeAccountMenu();
            setShowLegend(next);
          }}
          aria-expanded={showLegend}
          aria-haspopup="dialog"
          aria-controls={showLegend ? legendPanelId : undefined}
          aria-label="Legend"
          title="Show chart legend"
          className={showLegend ? `${ghostBtn} bg-bg-hover text-text-primary` : ghostBtn}
        >
          <HelpCircleIcon />
          <span className="hidden sm:inline">Legend</span>
        </button>

        {showLegend && (
          <AnchoredPopover
            anchorRef={legendBtnRef}
            open={showLegend}
            onClose={(restoreFocus) => {
              setShowLegend(false);
              if (restoreFocus) legendBtnRef.current?.focus();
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

        {exportingFormat && (
          <span
            role="status"
            aria-live="polite"
            data-testid="export-progress-indicator"
            className="inline-flex items-center gap-1.5 px-2 py-1 rounded-md bg-bg-hover text-xs text-text-secondary whitespace-nowrap shrink-0"
          >
            <span
              className="inline-block w-3 h-3 border-2 border-text-muted border-t-accent rounded-full animate-spin shrink-0"
              aria-hidden="true"
            />
            <span>Exporting {exportingFormat.toUpperCase()}…</span>
          </span>
        )}

        {/* Account menu */}
        <div className="relative" ref={accountRef}>
          <button
            ref={accountBtnRef}
            type="button"
            onClick={() => {
              if (showAccountMenu) {
                closeAccountMenu();
              } else {
                setShowLegend(false);
                setShowAccountMenu(true);
              }
            }}
            className={iconBtn}
            title="Account"
            aria-label="Account"
            aria-expanded={showAccountMenu}
          >
            <Avatar name={userName?.trim() || ''} size="sm" className="pointer-events-none" />
          </button>
          {showAccountMenu && (
            <div className="absolute top-full mt-1 right-0 bg-bg-card border border-border-secondary rounded-lg shadow-xl z-50 min-w-[220px] max-w-[calc(100vw-1rem)] p-1">
              {/* Linear project/initiative resource link */}
              {canLinkToLinear && onAddToLinear && (
                <>
                  {isLinkedInLinear ? (
                    linearProjectUrl && isSafeUrl(linearProjectUrl) ? (
                      <a
                        href={linearProjectUrl}
                        target="_blank"
                        rel="noopener noreferrer"
                        onClick={() => {
                          closeAccountMenu();
                        }}
                        className="w-full text-left px-2.5 py-1.5 text-xs text-low hover:bg-bg-hover rounded-[5px] transition-colors cursor-pointer flex items-center justify-between"
                        aria-label="Open in Linear"
                        title={`Linked in Linear — open ${linearEntityLabel} in Linear`}
                      >
                        <span className="flex items-center gap-2">
                          <CheckCircleIcon />
                          <span>Open in Linear</span>
                        </span>
                        <ExternalLinkIcon className="shrink-0" />
                      </a>
                    ) : (
                      <span
                        className="w-full text-left px-2.5 py-1.5 text-xs text-low rounded-[5px] flex items-center gap-2"
                        aria-label="Linked in Linear"
                        title={`Open in GanttSmart link is on this ${linearEntityLabel}'s Linear page`}
                      >
                        <CheckCircleIcon />
                        <span>Linked in Linear</span>
                      </span>
                    )
                  ) : (
                    <button
                      type="button"
                      onClick={() => {
                        closeAccountMenu();
                        onAddToLinear();
                      }}
                      disabled={linkingToLinear || loading}
                      className="w-full text-left px-2.5 py-1.5 text-xs text-text-primary hover:bg-bg-hover rounded-[5px] transition-colors cursor-pointer flex items-center gap-2 disabled:opacity-50 disabled:cursor-not-allowed"
                      aria-label={linkingToLinear ? 'Linking to Linear' : 'Add to Linear'}
                      title={`Add an 'Open in GanttSmart' link to this ${linearEntityLabel}'s Linear page`}
                    >
                      {linkingToLinear ? (
                        <span className="inline-block w-3.5 h-3.5 border-2 border-text-muted border-t-accent rounded-full animate-spin shrink-0" />
                      ) : (
                        <LinkPlusIcon />
                      )}
                      <span>{linkingToLinear ? 'Linking…' : 'Add to Linear'}</span>
                    </button>
                  )}
                  <div className="border-t border-border-primary my-1" />
                </>
              )}

              {/* Days Off calendar manager */}
              {onOpenDaysOff && (
                <>
                  <InfoTooltip
                    content="Manage company closures and individual time off. Days off are shaded on the timeline and excluded from workday duration."
                    align="end"
                  >
                    {(tipProps) => (
                      <button
                        type="button"
                        onClick={() => {
                          closeAccountMenu();
                          onOpenDaysOff();
                        }}
                        className="w-full text-left px-2.5 py-1.5 text-xs text-text-primary hover:bg-bg-hover rounded-[5px] transition-colors cursor-pointer flex items-center justify-between"
                        {...tipProps}
                      >
                        <span className="flex items-center gap-2">
                          <CalendarOffIcon />
                          <span>Days Off</span>
                        </span>
                        {daysOffCount > 0 && (
                          <span className="font-mono tabular-nums text-[11px] text-text-muted">{daysOffCount}</span>
                        )}
                      </button>
                    )}
                  </InfoTooltip>
                  <div className="border-t border-border-primary my-1" />
                </>
              )}

              {/* Export */}
              <button
                ref={exportBtnRef}
                type="button"
                onClick={() => {
                  setShowExportSubmenu((v) => !v);
                }}
                aria-expanded={showExportSubmenu}
                aria-controls={showExportSubmenu ? exportSubmenuId : undefined}
                className="w-full text-left px-2.5 py-1.5 text-xs text-text-primary hover:bg-bg-hover rounded-[5px] transition-colors cursor-pointer flex items-center justify-between"
              >
                <span className="flex items-center gap-2">
                  <span>Export</span>
                  {exportingFormat && (
                    <span className="text-[11px] text-text-muted font-normal">
                      Exporting {exportingFormat.toUpperCase()}…
                    </span>
                  )}
                </span>
                <span className="flex items-center gap-1.5 text-text-muted">
                  {exportingFormat && !showExportSubmenu && (
                    <span
                      className="inline-block w-3 h-3 border-2 border-text-muted border-t-accent rounded-full animate-spin shrink-0"
                      aria-hidden="true"
                    />
                  )}
                  <ChevronDownIcon
                    className={`shrink-0 transition-transform ${showExportSubmenu ? 'rotate-180' : ''}`}
                  />
                </span>
              </button>
              {showExportSubmenu && (
                <div
                  id={exportSubmenuId}
                  role="group"
                  aria-label="Export options"
                  className="bg-bg-hover/30 border-y border-border-primary/50 py-0.5 rounded-[5px]"
                >
                  <button
                    type="button"
                    onClick={() => {
                      void handleExport('png');
                    }}
                    disabled={exportingFormat !== null}
                    className="w-full text-left pl-6 pr-2.5 py-1.5 text-xs text-text-primary hover:bg-bg-hover rounded-[5px] transition-colors cursor-pointer flex items-center justify-between disabled:opacity-50 disabled:cursor-not-allowed"
                  >
                    <span>Export as PNG</span>
                    {exportingFormat === 'png' && (
                      <span
                        className="inline-block w-3 h-3 border-2 border-text-muted border-t-accent rounded-full animate-spin shrink-0"
                        aria-hidden="true"
                      />
                    )}
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      void handleExport('pdf');
                    }}
                    disabled={exportingFormat !== null}
                    className="w-full text-left pl-6 pr-2.5 py-1.5 text-xs text-text-primary hover:bg-bg-hover rounded-[5px] transition-colors cursor-pointer flex items-center justify-between disabled:opacity-50 disabled:cursor-not-allowed"
                  >
                    <span>Export as PDF</span>
                    {exportingFormat === 'pdf' && (
                      <span
                        className="inline-block w-3 h-3 border-2 border-text-muted border-t-accent rounded-full animate-spin shrink-0"
                        aria-hidden="true"
                      />
                    )}
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      closeAccountMenu();
                      window.print();
                    }}
                    disabled={exportingFormat !== null}
                    className="w-full text-left pl-6 pr-2.5 py-1.5 text-xs text-text-primary hover:bg-bg-hover rounded-[5px] transition-colors cursor-pointer disabled:opacity-50 disabled:cursor-not-allowed"
                  >
                    Print
                  </button>
                </div>
              )}

              <div className="border-t border-border-primary my-1" />

              {/* Theme */}
              <div className="px-2.5 py-1.5 flex flex-col gap-1.5">
                <span className="text-[10.5px] font-medium text-text-muted">Theme</span>
                <ThemeToggle theme={theme} onThemeChange={onThemeChange} />
              </div>

              <div className="border-t border-border-primary my-1" />

              {/* Account management */}
              {!confirmDisconnect ? (
                <button
                  ref={disconnectBtnRef}
                  type="button"
                  onClick={() => {
                    setConfirmDisconnect(true);
                  }}
                  className="w-full text-left px-2.5 py-1.5 text-xs text-text-primary hover:bg-bg-hover rounded-[5px] transition-colors cursor-pointer"
                >
                  Disconnect Linear
                </button>
              ) : (
                <div
                  role="group"
                  aria-label="Confirm disconnect Linear"
                  className="px-2.5 py-2 rounded-[5px] bg-bg-hover/40 border border-border-primary/60 flex flex-col gap-1.5"
                >
                  <span className="text-[11px] font-medium text-text-primary">Disconnect Linear account?</span>
                  <div className="flex items-center gap-1.5">
                    <button
                      type="button"
                      onClick={() => {
                        closeAccountMenu();
                        void onDisconnectLinear();
                      }}
                      className="flex-1 px-2 py-1 rounded bg-urgent text-white text-[11px] font-semibold hover:opacity-90 transition-opacity cursor-pointer"
                    >
                      Disconnect
                    </button>
                    <button
                      ref={cancelDisconnectBtnRef}
                      type="button"
                      onClick={() => {
                        setConfirmDisconnect(false);
                        requestAnimationFrame(() => disconnectBtnRef.current?.focus());
                      }}
                      className="px-2 py-1 rounded text-[11px] font-medium text-text-secondary hover:text-text-primary hover:bg-bg-hover transition-colors cursor-pointer"
                    >
                      Cancel
                    </button>
                  </div>
                </div>
              )}
              <div className="border-t border-border-primary my-1" />
              <button
                type="button"
                onClick={() => {
                  closeAccountMenu();
                  onSignOut();
                }}
                className="w-full text-left px-2.5 py-1.5 text-xs text-urgent hover:bg-bg-hover rounded-[5px] transition-colors cursor-pointer"
              >
                Sign out of GanttSmart
              </button>
            </div>
          )}
        </div>
      </div>
    </header>
  );
});
