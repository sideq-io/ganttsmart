import { Fragment, useCallback, useEffect, useId, useMemo, useRef, useState } from 'react';
import type { ActiveScope, InitiativeHealth, InitiativeNode, ProjectNode } from '@/types';
import { buildBreadcrumbSegments } from '@/utils/workspaceTree';

interface Props {
  activeScope: ActiveScope;
  initiatives: InitiativeNode[];
  projects: ProjectNode[];
  preferredInitiativePath?: string[];
  onSelectScope: (scope: ActiveScope, initiativePath?: string[]) => void;
  placeholder?: string;
}

type DropdownMode = { kind: 'root' } | { kind: 'none' } | { kind: 'initiative'; id: string; path: string[] };

type DropdownItem =
  | {
      kind: 'none';
      id: '__none__';
      name: string;
    }
  | {
      kind: 'all';
      id: '__all__';
      name: string;
      targetScope: ActiveScope;
      initiativePath?: string[];
    }
  | {
      kind: 'initiative';
      id: string;
      name: string;
      subtitle?: string;
      depth: number;
      health?: InitiativeHealth | null;
      childCount: number;
      initiativePath: string[];
    }
  | {
      kind: 'project';
      id: string;
      name: string;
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

function NoneIcon({ className = 'text-text-muted shrink-0' }: { className?: string }) {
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
      <circle cx="12" cy="12" r="9" />
      <line x1="8" y1="12" x2="16" y2="12" />
    </svg>
  );
}

function healthDotClass(health?: InitiativeHealth | null): string | null {
  if (health === 'onTrack') return 'bg-success';
  if (health === 'atRisk') return 'bg-medium';
  if (health === 'offTrack') return 'bg-urgent';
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
  const [highlightedIndex, setHighlightedIndex] = useState(0);

  const containerRef = useRef<HTMLDivElement>(null);
  const triggerRef = useRef<HTMLButtonElement>(null);
  const searchInputRef = useRef<HTMLInputElement>(null);
  const optionRefs = useRef<Array<HTMLButtonElement | null>>([]);
  const popoverId = useId();
  const listboxId = useId();

  const initiativesById = useMemo(() => new Map(initiatives.map((i) => [i.id, i])), [initiatives]);
  const projectsById = useMemo(() => new Map(projects.map((p) => [p.id, p])), [projects]);

  const standaloneProjects = useMemo(
    () =>
      projects
        .filter((p) => !p.initiativeIds.some((id) => initiativesById.has(id)))
        .sort((a, b) => a.name.localeCompare(b.name)),
    [projects, initiativesById],
  );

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

  const segments = useMemo(
    () => buildBreadcrumbSegments(activeScope, initiativesById, projectsById, preferredInitiativePath),
    [activeScope, initiativesById, projectsById, preferredInitiativePath],
  );

  const isUnresolvedScope = activeScope.kind !== 'workspace' && activeScope.kind !== 'none' && !activeScope.id;

  const { ancestorSegments, triggerLabel, triggerKind, dropdownMode } = useMemo<{
    ancestorSegments: typeof segments;
    triggerLabel: string;
    triggerKind: 'initiative' | 'project' | 'none' | 'all';
    dropdownMode: DropdownMode;
  }>(() => {
    if (isUnresolvedScope || activeScope.kind === 'workspace') {
      return {
        ancestorSegments: [],
        triggerLabel: isUnresolvedScope ? placeholder : 'Initiative',
        triggerKind: 'initiative',
        dropdownMode: { kind: 'root' },
      };
    }

    if (activeScope.kind === 'none') {
      if (standaloneProjects.length > 0) {
        return {
          ancestorSegments: segments,
          triggerLabel: 'All',
          triggerKind: 'all',
          dropdownMode: { kind: 'none' },
        };
      }
      return {
        ancestorSegments: [],
        triggerLabel: 'None',
        triggerKind: 'none',
        dropdownMode: { kind: 'root' },
      };
    }

    const firstSeg = segments[0];
    const lastSeg = segments[segments.length - 1];

    if (activeScope.kind === 'initiative') {
      if (!firstSeg || !lastSeg || firstSeg.scope.kind !== 'initiative') {
        return {
          ancestorSegments: [],
          triggerLabel: placeholder || 'Initiative',
          triggerKind: 'initiative',
          dropdownMode: { kind: 'root' },
        };
      }
      const hasChildren = (childCountByInitId.get(activeScope.id) ?? 0) > 0;
      if (hasChildren) {
        return {
          ancestorSegments: segments,
          triggerLabel: 'All',
          triggerKind: 'all',
          dropdownMode: {
            kind: 'initiative',
            id: activeScope.id,
            path: segments.map((s) => s.scope.id),
          },
        };
      }
      const ancestors = segments.slice(0, -1);
      const leafLabel = lastSeg.label;
      const parentSeg = ancestors[ancestors.length - 1];
      if (!parentSeg) {
        return {
          ancestorSegments: [],
          triggerLabel: leafLabel,
          triggerKind: 'initiative',
          dropdownMode: { kind: 'root' },
        };
      }
      return {
        ancestorSegments: ancestors,
        triggerLabel: leafLabel,
        triggerKind: 'initiative',
        dropdownMode: {
          kind: 'initiative',
          id: parentSeg.scope.id,
          path: ancestors.map((s) => s.scope.id),
        },
      };
    }

    // activeScope.kind === 'project'
    if (!firstSeg || !lastSeg || firstSeg.scope.kind === 'workspace') {
      return {
        ancestorSegments: [],
        triggerLabel: placeholder || 'Initiative',
        triggerKind: 'project',
        dropdownMode: { kind: 'root' },
      };
    }

    const ancestors = segments.slice(0, -1);
    const projLabel = lastSeg.label;
    const parentSeg = ancestors[ancestors.length - 1];
    if (parentSeg?.scope.kind === 'initiative') {
      return {
        ancestorSegments: ancestors,
        triggerLabel: projLabel,
        triggerKind: 'project',
        dropdownMode: {
          kind: 'initiative',
          id: parentSeg.scope.id,
          path: ancestors.filter((s) => s.scope.kind === 'initiative').map((s) => s.scope.id),
        },
      };
    }

    return {
      ancestorSegments: ancestors,
      triggerLabel: projLabel,
      triggerKind: 'project',
      dropdownMode: { kind: 'none' },
    };
  }, [isUnresolvedScope, activeScope, placeholder, standaloneProjects.length, segments, childCountByInitId]);

  const openPopover = useCallback(() => {
    setQuery('');
    setHighlightedIndex(0);
    setOpen(true);
  }, []);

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
    return () => {
      document.removeEventListener('mousedown', onMouseDown);
    };
  }, [open, closePopover]);

  const rootInitiativeTree = useMemo(() => {
    const childrenByParent = new Map<string, InitiativeNode[]>();
    const roots: InitiativeNode[] = [];
    for (const init of initiatives) {
      if (!init.parentInitiativeId || !initiativesById.has(init.parentInitiativeId)) {
        roots.push(init);
      } else {
        let list = childrenByParent.get(init.parentInitiativeId);
        if (!list) {
          list = [];
          childrenByParent.set(init.parentInitiativeId, list);
        }
        list.push(init);
      }
    }
    roots.sort((a, b) => a.name.localeCompare(b.name));
    for (const list of childrenByParent.values()) {
      list.sort((a, b) => a.name.localeCompare(b.name));
    }

    const ordered: Array<{
      init: InitiativeNode;
      depth: number;
      path: string[];
      subtitle?: string;
    }> = [];
    const visited = new Set<string>();
    const visit = (node: InitiativeNode, depth: number, ancestorNames: string[], ancestorIds: string[]) => {
      if (visited.has(node.id)) return;
      visited.add(node.id);
      const path = [...ancestorIds, node.id];
      ordered.push({
        init: node,
        depth,
        path,
        ...(ancestorNames.length > 0 ? { subtitle: ancestorNames.join(' / ') } : {}),
      });
      const nextNames = [...ancestorNames, node.name];
      for (const child of childrenByParent.get(node.id) ?? []) {
        visit(child, depth + 1, nextNames, path);
      }
    };
    for (const r of roots) {
      visit(r, 0, [], []);
    }
    return ordered;
  }, [initiatives, initiativesById]);

  const { specialItems, subInitiativeItems, projectItems } = useMemo(() => {
    const trimmed = query.trim().toLowerCase();

    if (dropdownMode.kind === 'root') {
      const noneItems: DropdownItem[] =
        !trimmed || 'none'.includes(trimmed) ? [{ kind: 'none', id: '__none__', name: 'None' }] : [];

      const matchedInits: DropdownItem[] = rootInitiativeTree
        .filter(({ init }) => {
          if (!trimmed) return true;
          const hay = `${init.name} ${init.slugId || ''}`.toLowerCase();
          return hay.includes(trimmed);
        })
        .map(({ init, depth, path, subtitle }) => ({
          kind: 'initiative' as const,
          id: init.id,
          name: init.name,
          ...(subtitle !== undefined ? { subtitle } : {}),
          depth: trimmed ? 0 : depth,
          health: init.health,
          childCount: childCountByInitId.get(init.id) ?? 0,
          initiativePath: path,
        }));

      return { specialItems: noneItems, subInitiativeItems: matchedInits, projectItems: [] as DropdownItem[] };
    }

    if (dropdownMode.kind === 'none') {
      const allItems: DropdownItem[] =
        !trimmed || trimmed === 'all'
          ? [{ kind: 'all', id: '__all__', name: 'All', targetScope: { kind: 'none', id: '' } }]
          : [];

      const matchedProjs: DropdownItem[] = standaloneProjects
        .filter((p) => !trimmed || p.name.toLowerCase().includes(trimmed))
        .map((p) => ({
          kind: 'project' as const,
          id: p.id,
          name: p.name,
          targetDate: p.targetDate,
          initiativePath: [],
        }));

      return { specialItems: allItems, subInitiativeItems: [] as DropdownItem[], projectItems: matchedProjs };
    }

    // dropdownMode.kind === 'initiative'
    const parentId = dropdownMode.id;
    const parentPath = dropdownMode.path;

    const allItems: DropdownItem[] =
      !trimmed || trimmed === 'all'
        ? [
            {
              kind: 'all',
              id: '__all__',
              name: 'All',
              targetScope: { kind: 'initiative', id: parentId },
              initiativePath: parentPath,
            },
          ]
        : [];

    const childInits: DropdownItem[] = initiatives
      .filter((i) => i.parentInitiativeId === parentId)
      .sort((a, b) => a.name.localeCompare(b.name))
      .filter((i) => {
        if (!trimmed) return true;
        const hay = `${i.name} ${i.slugId || ''}`.toLowerCase();
        return hay.includes(trimmed);
      })
      .map((i) => ({
        kind: 'initiative' as const,
        id: i.id,
        name: i.name,
        depth: 0,
        health: i.health,
        childCount: childCountByInitId.get(i.id) ?? 0,
        initiativePath: [...parentPath, i.id],
      }));

    const childProjs: DropdownItem[] = projects
      .filter((p) => p.initiativeIds.includes(parentId))
      .sort((a, b) => a.name.localeCompare(b.name))
      .filter((p) => !trimmed || p.name.toLowerCase().includes(trimmed))
      .map((p) => ({
        kind: 'project' as const,
        id: p.id,
        name: p.name,
        targetDate: p.targetDate,
        initiativePath: parentPath,
      }));

    return { specialItems: allItems, subInitiativeItems: childInits, projectItems: childProjs };
  }, [query, dropdownMode, rootInitiativeTree, childCountByInitId, standaloneProjects, initiatives, projects]);

  const flatItems = useMemo(
    () => [...specialItems, ...subInitiativeItems, ...projectItems],
    [specialItems, subInitiativeItems, projectItems],
  );

  const safeHighlightIndex = flatItems.length === 0 ? -1 : Math.min(highlightedIndex, flatItems.length - 1);
  const activeOptionId = safeHighlightIndex >= 0 ? `${listboxId}-opt-${String(safeHighlightIndex)}` : undefined;

  useEffect(() => {
    if (!open || safeHighlightIndex < 0) return;
    optionRefs.current[safeHighlightIndex]?.scrollIntoView({ block: 'nearest' });
  }, [open, safeHighlightIndex]);

  const selectItem = useCallback(
    (item: DropdownItem) => {
      if (item.kind === 'none') {
        onSelectScope({ kind: 'none', id: '' });
      } else if (item.kind === 'all') {
        onSelectScope(item.targetScope, item.initiativePath);
      } else {
        onSelectScope(
          { kind: item.kind, id: item.id },
          item.initiativePath.length > 0 ? item.initiativePath : undefined,
        );
      }
      closePopover({ returnFocus: true });
    },
    [onSelectScope, closePopover],
  );

  const handleAncestorClick = useCallback(
    (idx: number) => {
      const seg = ancestorSegments[idx];
      if (!seg) return;
      const isSameAsActive = seg.scope.kind === activeScope.kind && seg.scope.id === activeScope.id;
      if (!isSameAsActive) {
        const path = ancestorSegments
          .slice(0, idx + 1)
          .filter((s) => s.scope.kind === 'initiative')
          .map((s) => s.scope.id);
        onSelectScope(seg.scope, path.length > 0 ? path : undefined);
        closePopover();
        return;
      }
      if (idx === 0) {
        onSelectScope({ kind: 'workspace', id: '' });
      } else {
        const parentSeg = ancestorSegments[idx - 1];
        if (parentSeg) {
          const parentPath = ancestorSegments
            .slice(0, idx)
            .filter((s) => s.scope.kind === 'initiative')
            .map((s) => s.scope.id);
          onSelectScope(parentSeg.scope, parentPath.length > 0 ? parentPath : undefined);
        }
      }
      closePopover();
    },
    [ancestorSegments, activeScope.kind, activeScope.id, onSelectScope, closePopover],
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
    const highlightedItem = safeHighlightIndex >= 0 ? flatItems[safeHighlightIndex] : undefined;
    if (e.key === 'Enter' && highlightedItem) {
      e.preventDefault();
      selectItem(highlightedItem);
    }
  };

  return (
    <div ref={containerRef} role="presentation" className="flex items-center gap-0.5 min-w-0" onKeyDown={handleKeyDown}>
      <nav aria-label="Workspace navigation" className="flex items-center gap-0.5 min-w-0">
        {ancestorSegments.map((seg, idx) => {
          const isActiveSegment = seg.scope.kind === activeScope.kind && seg.scope.id === activeScope.id;
          const ancestorTitle = isActiveSegment
            ? idx === 0
              ? 'Back to Initiative selector'
              : `Back to ${ancestorSegments[idx - 1]?.label ?? 'parent'}`
            : seg.label;
          return (
            <Fragment key={`${seg.scope.kind}:${seg.scope.id || 'root'}`}>
              {idx > 0 && <span className="text-text-muted text-xs select-none px-0.5">/</span>}
              <button
                type="button"
                onClick={() => {
                  handleAncestorClick(idx);
                }}
                className="flex items-center gap-1 h-7 px-1.5 rounded text-xs text-text-secondary hover:bg-bg-hover hover:text-text-primary transition-colors cursor-pointer max-w-[140px] md:max-w-[180px] min-w-0 truncate"
                title={ancestorTitle}
              >
                {seg.scope.kind === 'none' ? <NoneIcon /> : <LayersIcon />}
                <span className="truncate">{seg.label}</span>
              </button>
            </Fragment>
          );
        })}

        {ancestorSegments.length > 0 && <span className="text-text-muted text-xs select-none px-0.5">/</span>}

        <div className="relative min-w-0">
          <button
            ref={triggerRef}
            type="button"
            data-testid="folder-breadcrumb-trigger"
            aria-expanded={open}
            aria-controls={open ? popoverId : undefined}
            onClick={() => {
              if (open) closePopover();
              else openPopover();
            }}
            className="flex items-center gap-1.5 h-8 px-2 rounded-md text-sm font-medium text-text-primary hover:bg-bg-hover transition-colors cursor-pointer max-w-[240px] min-w-0"
            title={triggerLabel}
          >
            {triggerKind === 'project' ? <FolderIcon /> : triggerKind === 'none' ? <NoneIcon /> : <LayersIcon />}
            <span className="truncate">{triggerLabel}</span>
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

          {open && (
            <div
              id={popoverId}
              role="dialog"
              aria-label={dropdownMode.kind === 'root' ? 'Select initiative' : 'Browse initiatives and projects'}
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
                  placeholder={dropdownMode.kind === 'root' ? 'Search initiatives…' : 'Search initiatives & projects…'}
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
                    <svg
                      width="12"
                      height="12"
                      viewBox="0 0 24 24"
                      fill="none"
                      stroke="currentColor"
                      strokeWidth="1.5"
                      strokeLinecap="round"
                      strokeLinejoin="round"
                      aria-hidden="true"
                    >
                      <line x1="18" y1="6" x2="6" y2="18" />
                      <line x1="6" y1="6" x2="18" y2="18" />
                    </svg>
                  </button>
                )}
              </div>

              {/* Options list */}
              <div id={listboxId} role="listbox" className="max-h-[320px] overflow-y-auto py-1">
                {flatItems.length === 0 ? (
                  <div className="px-3 py-4 text-center text-xs text-text-muted">
                    {dropdownMode.kind === 'root' ? 'No matching initiatives' : 'No matching initiatives or projects'}
                  </div>
                ) : (
                  <>
                    {specialItems.map((item, idx) => {
                      const isActive =
                        item.kind === 'none'
                          ? activeScope.kind === 'none'
                          : item.kind === 'all'
                            ? activeScope.kind === item.targetScope.kind && activeScope.id === item.targetScope.id
                            : false;
                      const isHighlighted = idx === safeHighlightIndex;
                      return (
                        <button
                          ref={(el) => {
                            optionRefs.current[idx] = el;
                          }}
                          id={`${listboxId}-opt-${String(idx)}`}
                          key={item.id}
                          type="button"
                          tabIndex={-1}
                          role="option"
                          aria-selected={isActive}
                          onClick={() => {
                            selectItem(item);
                          }}
                          className={`w-[calc(100%-8px)] mx-1 px-2 py-1.5 rounded-md flex items-center gap-2 text-left cursor-pointer ${
                            isHighlighted ? 'bg-bg-hover' : 'hover:bg-bg-hover/70'
                          }`}
                        >
                          {item.kind === 'none' ? (
                            <NoneIcon className={isActive ? 'text-accent shrink-0' : 'text-text-muted shrink-0'} />
                          ) : (
                            <LayersIcon className={isActive ? 'text-accent shrink-0' : 'text-text-muted shrink-0'} />
                          )}
                          <span
                            className={`text-xs truncate flex-1 ${
                              isActive ? 'font-semibold text-accent' : 'text-text-primary'
                            }`}
                          >
                            {item.name}
                          </span>
                        </button>
                      );
                    })}

                    {subInitiativeItems.length > 0 && (
                      <div className={specialItems.length > 0 ? 'mt-1 pt-1 border-t border-border-secondary/60' : ''}>
                        <div className="px-2.5 py-1 text-[10px] font-semibold uppercase tracking-wider text-text-muted">
                          {dropdownMode.kind === 'root' ? 'Initiatives' : 'Sub-initiatives'}
                        </div>
                        {subInitiativeItems.map((item, idx) => {
                          if (item.kind !== 'initiative') return null;
                          const flatIdx = specialItems.length + idx;
                          const isActive = activeScope.kind === 'initiative' && activeScope.id === item.id;
                          const isHighlighted = flatIdx === safeHighlightIndex;
                          const dotClass = healthDotClass(item.health);
                          const indentPx = item.depth > 0 ? Math.min(item.depth, 4) * 14 : 0;
                          return (
                            <button
                              ref={(el) => {
                                optionRefs.current[flatIdx] = el;
                              }}
                              id={`${listboxId}-opt-${String(flatIdx)}`}
                              key={`init:${item.id}`}
                              type="button"
                              tabIndex={-1}
                              role="option"
                              aria-selected={isActive}
                              onClick={() => {
                                selectItem(item);
                              }}
                              style={indentPx > 0 ? { paddingLeft: `${String(8 + indentPx)}px` } : undefined}
                              className={`w-[calc(100%-8px)] mx-1 px-2 py-1.5 rounded-md flex items-center gap-2 text-left cursor-pointer ${
                                isHighlighted ? 'bg-bg-hover' : 'hover:bg-bg-hover/70'
                              }`}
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
                              {item.childCount > 0 && (
                                <span className="text-[10px] font-mono text-text-muted shrink-0">
                                  {item.childCount}
                                </span>
                              )}
                            </button>
                          );
                        })}
                      </div>
                    )}

                    {projectItems.length > 0 && (
                      <div
                        className={
                          specialItems.length > 0 || subInitiativeItems.length > 0
                            ? 'mt-1 pt-1 border-t border-border-secondary/60'
                            : ''
                        }
                      >
                        <div className="px-2.5 py-1 text-[10px] font-semibold uppercase tracking-wider text-text-muted">
                          {dropdownMode.kind === 'none' ? 'Standalone Projects' : 'Projects'}
                        </div>
                        {projectItems.map((item, idx) => {
                          if (item.kind !== 'project') return null;
                          const flatIdx = specialItems.length + subInitiativeItems.length + idx;
                          const isActive = activeScope.kind === 'project' && activeScope.id === item.id;
                          const isHighlighted = flatIdx === safeHighlightIndex;
                          return (
                            <button
                              ref={(el) => {
                                optionRefs.current[flatIdx] = el;
                              }}
                              id={`${listboxId}-opt-${String(flatIdx)}`}
                              key={`proj:${item.id}`}
                              type="button"
                              tabIndex={-1}
                              role="option"
                              aria-selected={isActive}
                              onClick={() => {
                                selectItem(item);
                              }}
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
                              </div>
                              {item.targetDate && (
                                <span className="text-[10px] font-mono text-text-muted shrink-0">
                                  {item.targetDate}
                                </span>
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
      </nav>
    </div>
  );
}
