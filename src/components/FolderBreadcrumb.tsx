import { Fragment, useCallback, useEffect, useId, useMemo, useRef, useState } from 'react';
import type { ActiveScope, InitiativeHealth, InitiativeNode, ProjectNode } from '@/types';
import {
  buildBreadcrumbSegments,
  getInitiativeAncestorChain,
  getInitiativeSearchSubtitle,
  getProjectSearchSubtitle,
} from '@/utils/workspaceTree';

interface Props {
  activeScope: ActiveScope;
  initiatives: InitiativeNode[];
  projects: ProjectNode[];
  preferredInitiativePath?: string[];
  onSelectScope: (scope: ActiveScope, initiativePath?: string[]) => void;
  placeholder?: string;
}

type ExplorerItem =
  | {
      kind: 'initiative';
      id: string;
      name: string;
      subtitle?: string;
      health?: InitiativeHealth | null;
      childCount: number;
      initiativePath: string[];
    }
  | {
      kind: 'project';
      id: string;
      name: string;
      subtitle?: string;
      targetDate?: string | null;
      initiativePath: string[];
    };

function FolderIcon({ className = 'text-text-muted shrink-0' }: { className?: string }) {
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
      className={className}
      aria-hidden="true"
    >
      <path d="M22 19a2 2 0 01-2 2H4a2 2 0 01-2-2V5a2 2 0 012-2h5l2 3h9a2 2 0 012 2z" />
    </svg>
  );
}

function LayersIcon({ className = 'text-text-muted shrink-0' }: { className?: string }) {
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
      className={className}
      aria-hidden="true"
    >
      <polygon points="12 2 2 7 12 12 22 7 12 2" />
      <polyline points="2 17 12 22 22 17" />
      <polyline points="2 12 12 17 22 12" />
    </svg>
  );
}

function HomeIcon({ className = 'text-text-muted shrink-0' }: { className?: string }) {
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
      className={className}
      aria-hidden="true"
    >
      <path d="M3 9l9-7 9 7v11a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z" />
      <polyline points="9 22 9 12 15 12 15 22" />
    </svg>
  );
}

function healthDotClass(health?: InitiativeHealth | null): string | null {
  if (health === 'onTrack') return 'bg-emerald-500';
  if (health === 'atRisk') return 'bg-amber-500';
  if (health === 'offTrack') return 'bg-red-500';
  return null;
}

export default function FolderBreadcrumb({
  activeScope,
  initiatives,
  projects,
  preferredInitiativePath,
  onSelectScope,
  placeholder = 'Select scope',
}: Props) {
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState('');
  const [browseScope, setBrowseScope] = useState<ActiveScope>(activeScope);
  const [highlightedIndex, setHighlightedIndex] = useState(0);

  const containerRef = useRef<HTMLDivElement>(null);
  const triggerRef = useRef<HTMLButtonElement>(null);
  const searchInputRef = useRef<HTMLInputElement>(null);
  const optionRefs = useRef<Array<HTMLButtonElement | null>>([]);
  const popoverId = useId();
  const listboxId = useId();

  const initiativesById = useMemo(() => new Map(initiatives.map((i) => [i.id, i])), [initiatives]);
  const projectsById = useMemo(() => new Map(projects.map((p) => [p.id, p])), [projects]);

  const segments = useMemo(
    () => buildBreadcrumbSegments(activeScope, initiativesById, projectsById, preferredInitiativePath),
    [activeScope, initiativesById, projectsById, preferredInitiativePath],
  );

  // Derive the initial folder to browse when opening the popover:
  // If currently on a Project, open its parent Initiative (or Workspace root) so siblings are immediately visible.
  const initialBrowseScope = useMemo<ActiveScope>(() => {
    if (activeScope.kind !== 'project') return activeScope;
    const proj = projectsById.get(activeScope.id);
    if (!proj) return { kind: 'workspace', id: '' };
    if (preferredInitiativePath && preferredInitiativePath.length > 0) {
      const lastId = preferredInitiativePath[preferredInitiativePath.length - 1];
      if (proj.initiativeIds.includes(lastId) && initiativesById.has(lastId)) {
        return { kind: 'initiative', id: lastId };
      }
    }
    const parentId = proj.initiativeIds.find((id) => initiativesById.has(id));
    return parentId ? { kind: 'initiative', id: parentId } : { kind: 'workspace', id: '' };
  }, [activeScope, initiativesById, projectsById, preferredInitiativePath]);

  const openPopover = useCallback(() => {
    setQuery('');
    setBrowseScope(initialBrowseScope);
    setHighlightedIndex(0);
    setOpen(true);
  }, [initialBrowseScope]);

  const closePopover = useCallback((opts?: { returnFocus?: boolean }) => {
    setOpen(false);
    setQuery('');
    if (opts?.returnFocus) {
      triggerRef.current?.focus();
    }
  }, []);

  useEffect(() => {
    if (!open) return;
    requestAnimationFrame(() => searchInputRef.current?.focus());
    const onMouseDown = (e: MouseEvent) => {
      if (containerRef.current && !containerRef.current.contains(e.target as Node)) {
        closePopover();
      }
    };
    document.addEventListener('mousedown', onMouseDown);
    return () => document.removeEventListener('mousedown', onMouseDown);
  }, [open, closePopover]);

  const childCountByInitId = useMemo(() => {
    const counts = new Map<string, number>();
    for (const init of initiatives) {
      if (init.parentInitiativeId && initiativesById.has(init.parentInitiativeId)) {
        counts.set(init.parentInitiativeId, (counts.get(init.parentInitiativeId) ?? 0) + 1);
      }
    }
    for (const proj of projects) {
      for (const initId of proj.initiativeIds) {
        if (initiativesById.has(initId)) {
          counts.set(initId, (counts.get(initId) ?? 0) + 1);
        }
      }
    }
    return counts;
  }, [initiatives, projects, initiativesById]);

  const browseInitiativePath = useMemo(() => {
    if (browseScope.kind !== 'initiative') return [];
    return getInitiativeAncestorChain(browseScope.id, initiativesById).map((n) => n.id);
  }, [browseScope, initiativesById]);

  const browseFolderLabel = useMemo(() => {
    if (browseScope.kind === 'workspace') return 'Workspace';
    if (browseScope.kind === 'initiative') {
      return initiativesById.get(browseScope.id)?.name ?? 'Initiative';
    }
    return projectsById.get(browseScope.id)?.name ?? 'Project';
  }, [browseScope, initiativesById, projectsById]);

  const parentBrowseScope = useMemo<ActiveScope | null>(() => {
    if (browseScope.kind === 'workspace') return null;
    if (browseScope.kind === 'initiative') {
      const node = initiativesById.get(browseScope.id);
      if (node?.parentInitiativeId && initiativesById.has(node.parentInitiativeId)) {
        return { kind: 'initiative', id: node.parentInitiativeId };
      }
      return { kind: 'workspace', id: '' };
    }
    return { kind: 'workspace', id: '' };
  }, [browseScope, initiativesById]);

  const { subInitiativeItems, projectItems } = useMemo(() => {
    const trimmed = query.trim().toLowerCase();
    if (trimmed) {
      const matchedInits: ExplorerItem[] = initiatives
        .filter((i) => {
          const hay = `${i.name} ${i.slugId || ''}`.toLowerCase();
          return hay.includes(trimmed);
        })
        .map((i) => ({
          kind: 'initiative' as const,
          id: i.id,
          name: i.name,
          subtitle: getInitiativeSearchSubtitle(i.id, initiativesById),
          health: i.health,
          childCount: childCountByInitId.get(i.id) ?? 0,
          initiativePath: [],
        }));

      const matchedProjs: ExplorerItem[] = projects
        .filter((p) => p.name.toLowerCase().includes(trimmed))
        .map((p) => ({
          kind: 'project' as const,
          id: p.id,
          name: p.name,
          subtitle: getProjectSearchSubtitle(p, initiativesById),
          targetDate: p.targetDate,
          initiativePath: [],
        }));

      return { subInitiativeItems: matchedInits, projectItems: matchedProjs };
    }

    if (browseScope.kind === 'workspace') {
      const topInits: ExplorerItem[] = initiatives
        .filter((i) => !i.parentInitiativeId || !initiativesById.has(i.parentInitiativeId))
        .map((i) => ({
          kind: 'initiative' as const,
          id: i.id,
          name: i.name,
          health: i.health,
          childCount: childCountByInitId.get(i.id) ?? 0,
          initiativePath: [i.id],
        }));

      const standalone = projects.filter((p) => !p.initiativeIds.some((id) => initiativesById.has(id)));
      const listedProjects = standalone.length > 0 ? standalone : projects;
      const rootProjs: ExplorerItem[] = listedProjects.map((p) => ({
        kind: 'project' as const,
        id: p.id,
        name: p.name,
        targetDate: p.targetDate,
        initiativePath: [],
      }));

      return { subInitiativeItems: topInits, projectItems: rootProjs };
    }

    if (browseScope.kind === 'initiative') {
      const childInits: ExplorerItem[] = initiatives
        .filter((i) => i.parentInitiativeId === browseScope.id)
        .map((i) => ({
          kind: 'initiative' as const,
          id: i.id,
          name: i.name,
          health: i.health,
          childCount: childCountByInitId.get(i.id) ?? 0,
          initiativePath: [...browseInitiativePath, i.id],
        }));

      const childProjs: ExplorerItem[] = projects
        .filter((p) => p.initiativeIds.includes(browseScope.id))
        .map((p) => ({
          kind: 'project' as const,
          id: p.id,
          name: p.name,
          targetDate: p.targetDate,
          initiativePath: browseInitiativePath,
        }));

      return { subInitiativeItems: childInits, projectItems: childProjs };
    }

    return { subInitiativeItems: [], projectItems: [] };
  }, [query, initiatives, projects, initiativesById, childCountByInitId, browseScope, browseInitiativePath]);

  const flatItems = useMemo(() => [...subInitiativeItems, ...projectItems], [subInitiativeItems, projectItems]);

  const safeHighlightIndex = flatItems.length === 0 ? -1 : Math.min(highlightedIndex, flatItems.length - 1);
  const activeOptionId = safeHighlightIndex >= 0 ? `${listboxId}-opt-${safeHighlightIndex}` : undefined;

  useEffect(() => {
    if (!open || safeHighlightIndex < 0) return;
    optionRefs.current[safeHighlightIndex]?.scrollIntoView?.({ block: 'nearest' });
  }, [open, safeHighlightIndex]);

  const selectItem = useCallback(
    (item: ExplorerItem) => {
      onSelectScope({ kind: item.kind, id: item.id }, item.initiativePath.length > 0 ? item.initiativePath : undefined);
      closePopover({ returnFocus: true });
    },
    [onSelectScope, closePopover],
  );

  const handleKeyDown = (e: React.KeyboardEvent) => {
    if (!open) return;
    if (e.key === 'Tab') {
      setTimeout(() => {
        if (!containerRef.current?.contains(document.activeElement)) {
          closePopover();
        }
      }, 0);
      return;
    }
    if (e.key === 'Escape') {
      e.preventDefault();
      e.stopPropagation();
      closePopover({ returnFocus: true });
      return;
    }
    const inSearchInput = e.target === searchInputRef.current;
    if (!inSearchInput) return;

    if (e.key === 'ArrowDown') {
      e.preventDefault();
      if (flatItems.length > 0) {
        setHighlightedIndex((prev) => (prev + 1) % flatItems.length);
      }
      return;
    }
    if (e.key === 'ArrowUp') {
      e.preventDefault();
      if (flatItems.length > 0) {
        setHighlightedIndex((prev) => (prev - 1 + flatItems.length) % flatItems.length);
      }
      return;
    }
    if (e.key === 'ArrowRight' && !query.trim() && safeHighlightIndex >= 0) {
      const highlighted = flatItems[safeHighlightIndex];
      if (highlighted?.kind === 'initiative' && highlighted.childCount > 0) {
        e.preventDefault();
        setBrowseScope({ kind: 'initiative', id: highlighted.id });
        setHighlightedIndex(0);
      }
      return;
    }
    if (e.key === 'ArrowLeft' && !query.trim() && parentBrowseScope) {
      e.preventDefault();
      setBrowseScope(parentBrowseScope);
      setHighlightedIndex(0);
      return;
    }
    if (e.key === 'Enter' && safeHighlightIndex >= 0 && flatItems[safeHighlightIndex]) {
      e.preventDefault();
      selectItem(flatItems[safeHighlightIndex]);
    }
  };

  const isUnresolvedScope = activeScope.kind !== 'workspace' && !activeScope.id;
  const terminalSegment = segments[segments.length - 1];
  const ancestorSegments = isUnresolvedScope ? [] : segments.slice(0, -1);
  const currentLabel = isUnresolvedScope ? placeholder : terminalSegment?.label || placeholder;

  return (
    <div ref={containerRef} className="relative flex items-center gap-0.5 min-w-0" onKeyDown={handleKeyDown}>
      <nav aria-label="Workspace navigation" className="flex items-center gap-0.5 min-w-0">
        {ancestorSegments.map((seg, idx) => (
          <Fragment key={`${seg.scope.kind}:${seg.scope.id || 'root'}`}>
            {idx > 0 && <span className="text-text-muted text-xs select-none px-0.5 hidden md:inline">/</span>}
            <button
              type="button"
              onClick={() => onSelectScope(seg.scope)}
              className="hidden md:flex items-center gap-1 h-7 px-1.5 rounded text-xs text-text-secondary hover:bg-bg-hover hover:text-text-primary transition-colors cursor-pointer max-w-[160px] truncate"
              title={seg.label}
            >
              {seg.scope.kind === 'workspace' ? <HomeIcon /> : <LayersIcon />}
              <span className="truncate">{seg.label}</span>
            </button>
          </Fragment>
        ))}

        {ancestorSegments.length > 0 && (
          <span className="text-text-muted text-xs select-none px-0.5 hidden md:inline">/</span>
        )}

        <button
          ref={triggerRef}
          type="button"
          data-testid="folder-breadcrumb-trigger"
          aria-expanded={open}
          aria-controls={open ? popoverId : undefined}
          onClick={() => (open ? closePopover() : openPopover())}
          className="flex items-center gap-1.5 h-8 px-2 rounded-md text-sm font-medium text-text-primary hover:bg-bg-hover transition-colors cursor-pointer max-w-[240px] min-w-0"
          title={currentLabel}
        >
          {activeScope.kind === 'project' ? (
            <FolderIcon />
          ) : activeScope.kind === 'initiative' ? (
            <LayersIcon />
          ) : (
            <HomeIcon />
          )}
          <span className="truncate">{currentLabel}</span>
          <svg
            width="11"
            height="11"
            viewBox="0 0 24 24"
            fill="none"
            stroke="currentColor"
            strokeWidth="1.5"
            strokeLinecap="round"
            strokeLinejoin="round"
            className="text-text-muted shrink-0"
            aria-hidden="true"
          >
            <polyline points="6 9 12 15 18 9" />
          </svg>
        </button>
      </nav>

      {open && (
        <div
          id={popoverId}
          role="dialog"
          aria-label="Browse initiatives and projects"
          className="absolute left-0 top-full mt-1.5 w-[340px] max-w-[calc(100vw-24px)] bg-bg-card border border-border-primary rounded-lg shadow-xl z-50 overflow-hidden"
        >
          {/* Search input */}
          <div className="p-2 border-b border-border-secondary relative">
            <input
              ref={searchInputRef}
              type="text"
              role="combobox"
              aria-label="Search initiatives and projects"
              aria-expanded={open}
              aria-controls={listboxId}
              aria-activedescendant={activeOptionId}
              value={query}
              onChange={(e) => {
                setQuery(e.target.value);
                setHighlightedIndex(0);
              }}
              placeholder="Search initiatives & projects…"
              className="w-full pl-2.5 pr-7 py-1.5 text-xs bg-bg-primary border border-border-secondary rounded-md text-text-primary placeholder:text-text-muted focus:outline-none focus:border-accent"
            />
            {query && (
              <button
                type="button"
                tabIndex={-1}
                aria-label="Clear search"
                onClick={() => {
                  setQuery('');
                  setHighlightedIndex(0);
                  searchInputRef.current?.focus();
                }}
                className="absolute right-3.5 top-1/2 -translate-y-1/2 w-5 h-5 flex items-center justify-center rounded text-text-muted hover:text-text-primary hover:bg-bg-hover cursor-pointer"
              >
                ×
              </button>
            )}
          </div>

          {/* Current folder header when not searching */}
          {!query.trim() && (
            <div className="flex items-center justify-between gap-2 px-2.5 py-1.5 bg-bg-header/60 border-b border-border-secondary text-[11px]">
              <div className="flex items-center gap-1.5 min-w-0">
                {parentBrowseScope && (
                  <button
                    type="button"
                    tabIndex={-1}
                    data-testid="folder-up-btn"
                    onClick={() => {
                      setBrowseScope(parentBrowseScope);
                      setHighlightedIndex(0);
                    }}
                    className="px-1.5 py-0.5 rounded bg-bg-card border border-border-secondary text-text-secondary hover:text-text-primary hover:bg-bg-hover cursor-pointer shrink-0"
                    title="Go up one folder"
                  >
                    ↑ Up
                  </button>
                )}
                <span className="font-medium text-text-primary truncate">{browseFolderLabel}</span>
              </div>
              {(browseScope.kind !== activeScope.kind || browseScope.id !== activeScope.id) && (
                <button
                  type="button"
                  tabIndex={-1}
                  onClick={() => {
                    onSelectScope(browseScope);
                    closePopover({ returnFocus: true });
                  }}
                  className="text-[11px] font-medium text-accent hover:underline cursor-pointer shrink-0"
                >
                  Open folder
                </button>
              )}
            </div>
          )}

          {/* Explorer list */}
          <div id={listboxId} role="listbox" className="max-h-[320px] overflow-y-auto py-1">
            {flatItems.length === 0 ? (
              <div className="px-3 py-4 text-center text-xs text-text-muted">No matching initiatives or projects</div>
            ) : (
              <>
                {subInitiativeItems.length > 0 && (
                  <div>
                    <div className="px-2.5 py-1 text-[10px] font-semibold uppercase tracking-wider text-text-muted">
                      {query.trim()
                        ? 'Initiatives'
                        : browseScope.kind === 'workspace'
                          ? 'Initiatives'
                          : 'Sub-initiatives'}
                    </div>
                    {subInitiativeItems.map((item, idx) => {
                      const isActive = activeScope.kind === 'initiative' && activeScope.id === item.id;
                      const isHighlighted = idx === safeHighlightIndex;
                      const dotClass = item.kind === 'initiative' ? healthDotClass(item.health) : null;
                      return (
                        <div
                          key={`init:${item.id}`}
                          className={`flex items-center gap-1 px-2 mx-1 rounded-md ${
                            isHighlighted ? 'bg-bg-hover' : 'hover:bg-bg-hover/70'
                          }`}
                        >
                          <button
                            ref={(el) => {
                              optionRefs.current[idx] = el;
                            }}
                            id={`${listboxId}-opt-${idx}`}
                            type="button"
                            tabIndex={-1}
                            role="option"
                            aria-selected={isActive}
                            onClick={() => selectItem(item)}
                            className="flex-1 flex items-center gap-2 py-1.5 text-left min-w-0 cursor-pointer"
                          >
                            <LayersIcon className={isActive ? 'text-accent shrink-0' : 'text-text-muted shrink-0'} />
                            <div className="min-w-0 flex-1">
                              <div className="flex items-center gap-1.5 min-w-0">
                                {dotClass && <span className={`w-1.5 h-1.5 rounded-full shrink-0 ${dotClass}`} />}
                                <span
                                  className={`text-xs truncate ${
                                    isActive ? 'font-semibold text-accent' : 'text-text-primary'
                                  }`}
                                >
                                  {item.name}
                                </span>
                              </div>
                              {item.subtitle && (
                                <div className="text-[10px] text-text-muted truncate">{item.subtitle}</div>
                              )}
                            </div>
                            {item.kind === 'initiative' && item.childCount > 0 && (
                              <span className="text-[10px] font-mono text-text-muted shrink-0">{item.childCount}</span>
                            )}
                          </button>
                          {item.kind === 'initiative' && item.childCount > 0 && (
                            <button
                              type="button"
                              tabIndex={-1}
                              aria-label={`Browse inside ${item.name}`}
                              onClick={(e) => {
                                e.stopPropagation();
                                setQuery('');
                                setBrowseScope({ kind: 'initiative', id: item.id });
                                setHighlightedIndex(0);
                              }}
                              className="w-6 h-6 flex items-center justify-center rounded text-text-muted hover:text-text-primary hover:bg-bg-card cursor-pointer shrink-0"
                              title={`Browse inside ${item.name}`}
                            >
                              ›
                            </button>
                          )}
                        </div>
                      );
                    })}
                  </div>
                )}

                {projectItems.length > 0 && (
                  <div className={subInitiativeItems.length > 0 ? 'mt-1 pt-1 border-t border-border-secondary/60' : ''}>
                    <div className="px-2.5 py-1 text-[10px] font-semibold uppercase tracking-wider text-text-muted">
                      {query.trim()
                        ? 'Projects'
                        : browseScope.kind === 'workspace' &&
                            projects.some((p) => !p.initiativeIds.some((id) => initiativesById.has(id)))
                          ? 'Standalone Projects'
                          : 'Projects'}
                    </div>
                    {projectItems.map((item, idx) => {
                      const flatIdx = subInitiativeItems.length + idx;
                      const isActive = activeScope.kind === 'project' && activeScope.id === item.id;
                      const isHighlighted = flatIdx === safeHighlightIndex;
                      return (
                        <button
                          ref={(el) => {
                            optionRefs.current[flatIdx] = el;
                          }}
                          id={`${listboxId}-opt-${flatIdx}`}
                          key={`proj:${item.id}`}
                          type="button"
                          tabIndex={-1}
                          role="option"
                          aria-selected={isActive}
                          onClick={() => selectItem(item)}
                          className={`w-[calc(100%-8px)] mx-1 px-2 py-1.5 rounded-md flex items-center gap-2 text-left cursor-pointer ${
                            isHighlighted ? 'bg-bg-hover' : 'hover:bg-bg-hover/70'
                          }`}
                        >
                          <FolderIcon className={isActive ? 'text-accent shrink-0' : 'text-text-muted shrink-0'} />
                          <div className="min-w-0 flex-1">
                            <div
                              className={`text-xs truncate ${
                                isActive ? 'font-semibold text-accent' : 'text-text-primary'
                              }`}
                            >
                              {item.name}
                            </div>
                            {item.subtitle && (
                              <div className="text-[10px] text-text-muted truncate">{item.subtitle}</div>
                            )}
                          </div>
                          {item.kind === 'project' && item.targetDate && (
                            <span className="text-[10px] font-mono text-text-muted shrink-0">{item.targetDate}</span>
                          )}
                        </button>
                      );
                    })}
                  </div>
                )}
              </>
            )}
          </div>
        </div>
      )}
    </div>
  );
}
