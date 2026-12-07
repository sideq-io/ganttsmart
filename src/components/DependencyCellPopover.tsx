import { useCallback, useEffect, useId, useMemo, useRef, useState } from 'react';
import AnchoredPopover from '@/components/AnchoredPopover';
import { StatusIcon } from '@/components/StatusIcon';
import type { Task } from '@/types';
import { statusDotColorFor } from '@/utils/colors';
import { computeCycleForbiddenIds, parseIssueIdTokens } from '@/utils/dependencies';
import { getNextHighlightIndex } from '@/utils/dropdown';

export interface DependencyCellPopoverProps {
  task: Task;
  direction: 'blockedBy' | 'blocks';
  anchorRef: React.RefObject<HTMLElement | null>;
  allKnownTasks: readonly Task[];
  taskByIdMap?: ReadonlyMap<string, Task>;
  depViolation?: readonly string[];
  onAddIdentifiers: (
    identifiers: string[],
  ) => Promise<{ added: string[]; failed: Array<{ id: string; reason: string }> }>;
  onRemoveRelation: (sourceTaskId: string, targetTaskId: string) => Promise<void>;
  onClose: () => void;
}

type PopoverOption = { kind: 'task'; task: Task } | { kind: 'lookup'; token: string };

const POPOVER_WIDTH = 280;
const POPOVER_MAX_HEIGHT = 340;
const VIEWPORT_MARGIN = 8;

export default function DependencyCellPopover({
  task,
  direction,
  anchorRef,
  allKnownTasks,
  taskByIdMap,
  depViolation,
  onAddIdentifiers,
  onRemoveRelation,
  onClose,
}: DependencyCellPopoverProps) {
  const [query, setQuery] = useState('');
  const [highlightedIndex, setHighlightedIndex] = useState(0);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState('');

  const popoverRef = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLInputElement>(null);
  const optionRefs = useRef<Array<HTMLButtonElement | null>>([]);
  const submittingRef = useRef(false);
  const mountedRef = useRef(true);
  const previousFocusRef = useRef<HTMLElement | null>(
    document.activeElement instanceof HTMLElement ? document.activeElement : null,
  );
  const listboxId = useId();

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);

  const ariaLabel = direction === 'blockedBy' ? `Blocked by for ${task.id}` : `Blocks for ${task.id}`;
  const currentIds = direction === 'blockedBy' ? task.blockedBy : task.blocks;

  const resolvedTaskMap = useMemo(() => {
    if (taskByIdMap) return taskByIdMap;
    const map = new Map<string, Task>();
    for (const t of allKnownTasks) {
      if (!map.has(t.id)) map.set(t.id, t);
    }
    return map;
  }, [taskByIdMap, allKnownTasks]);

  const forbiddenIds = useMemo(
    () => computeCycleForbiddenIds(allKnownTasks, task.id, direction),
    [allKnownTasks, task.id, direction],
  );

  const candidates = useMemo(() => {
    const currentSet = new Set(currentIds);
    const seen = new Set<string>();
    const list: Task[] = [];
    for (const t of allKnownTasks) {
      if (seen.has(t.id) || forbiddenIds.has(t.id) || currentSet.has(t.id)) continue;
      seen.add(t.id);
      list.push(t);
    }
    list.sort((a, b) => {
      const tier = (t: Task) => (t.isExternal ? (t.isUnscheduledExternal ? 2 : 1) : 0);
      return tier(a) - tier(b);
    });
    return list;
  }, [allKnownTasks, currentIds, forbiddenIds]);

  const parsed = useMemo(() => parseIssueIdTokens(query, 20), [query]);

  const filteredCandidates = useMemo(() => {
    if (parsed.isMultiToken) return [];
    const normalized = query.trim().toLowerCase();
    if (!normalized) return candidates;
    const tokens = normalized.split(/\s+/);
    return candidates.filter((t) => {
      const haystack = `${t.id} ${t.title} ${t.projectName || ''}`.toLowerCase();
      return tokens.every((tok) => haystack.includes(tok));
    });
  }, [candidates, query, parsed.isMultiToken]);

  const options: PopoverOption[] = useMemo(() => {
    if (parsed.isMultiToken) return [];
    const items: PopoverOption[] = filteredCandidates.map((t) => ({ kind: 'task', task: t }));
    if (parsed.tokens.length === 1) {
      const token = parsed.tokens[0];
      if (token && /^[A-Z][A-Z0-9]*-\d+$/.test(token) && !allKnownTasks.some((t) => t.id.toUpperCase() === token)) {
        items.push({ kind: 'lookup', token });
      }
    }
    return items;
  }, [parsed, filteredCandidates, allKnownTasks]);

  const activeIndex =
    options.length === 0 ? -1 : highlightedIndex < 0 || highlightedIndex >= options.length ? 0 : highlightedIndex;

  const activeDescendantId = parsed.isMultiToken
    ? parsed.tokens.length > 0
      ? `${listboxId}-opt-0`
      : undefined
    : activeIndex >= 0
      ? `${listboxId}-opt-${String(activeIndex)}`
      : undefined;

  const close = useCallback(
    (returnFocus?: boolean) => {
      onClose();
      const prev = previousFocusRef.current;
      if (returnFocus && prev && prev.isConnected && prev !== document.body) prev.focus();
    },
    [onClose],
  );

  useEffect(() => {
    if (activeIndex >= 0) optionRefs.current[activeIndex]?.scrollIntoView({ block: 'nearest' });
  }, [activeIndex]);

  const submitIdentifiers = useCallback(
    async (identifiers: string[]) => {
      if (submittingRef.current || identifiers.length === 0) return;
      submittingRef.current = true;
      setSubmitting(true);
      try {
        const result = await onAddIdentifiers(identifiers);
        if (!mountedRef.current) return;
        if (result.failed.length === 0) {
          setQuery('');
          setError('');
          setHighlightedIndex(0);
        } else {
          setQuery(result.failed.map((f) => f.id).join(', '));
          setError(result.failed.map((f) => f.reason).join('; '));
          setHighlightedIndex(0);
        }
      } catch (err) {
        if (!mountedRef.current) return;
        setError(err instanceof Error ? err.message : 'Failed to add dependency');
      } finally {
        if (mountedRef.current) {
          submittingRef.current = false;
          setSubmitting(false);
        }
      }
    },
    [onAddIdentifiers],
  );

  const handleRemove = useCallback(
    async (linkedId: string) => {
      const sourceTaskId = direction === 'blockedBy' ? linkedId : task.id;
      const targetTaskId = direction === 'blockedBy' ? task.id : linkedId;
      try {
        await onRemoveRelation(sourceTaskId, targetTaskId);
      } catch (err) {
        if (!mountedRef.current) return;
        setError(err instanceof Error ? err.message : 'Failed to remove dependency');
      }
    },
    [direction, task.id, onRemoveRelation],
  );

  const handleKeyDown = (e: React.KeyboardEvent) => {
    e.stopPropagation();
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
      e.preventDefault();
      if (!parsed.isMultiToken && options.length > 0) {
        setHighlightedIndex(
          getNextHighlightIndex(activeIndex, options.length, e.key === 'ArrowDown' ? 'next' : 'prev'),
        );
      }
    } else if (e.key === 'Home' || e.key === 'End') {
      e.preventDefault();
      if (!parsed.isMultiToken && options.length > 0) {
        setHighlightedIndex(getNextHighlightIndex(activeIndex, options.length, e.key === 'Home' ? 'first' : 'last'));
      }
    } else if (e.key === 'Backspace' && query === '' && currentIds.length > 0) {
      e.preventDefault();
      const lastId = currentIds[currentIds.length - 1];
      if (lastId) void handleRemove(lastId);
    } else if (e.key === 'Enter') {
      if (parsed.isMultiToken && parsed.tokens.length > 0) {
        e.preventDefault();
        void submitIdentifiers(parsed.tokens);
      } else {
        const opt = options[activeIndex];
        if (opt) {
          e.preventDefault();
          const id = opt.kind === 'task' ? opt.task.id : opt.token;
          void submitIdentifiers([id]);
        }
      }
    } else if (e.key === 'Tab') {
      close(false);
    }
  };

  return (
    <AnchoredPopover
      ref={popoverRef}
      anchorRef={anchorRef}
      onClose={close}
      restoreFocusOnClose={false}
      gap={4}
      viewportMargin={VIEWPORT_MARGIN}
      minSpaceBelowToAvoidFlip={200}
      onPlaced={() => {
        inputRef.current?.focus();
      }}
      data-inline-menu={ariaLabel}
      tabIndex={-1}
      onKeyDown={handleKeyDown}
      className="z-[300] flex flex-col bg-bg-card border border-border-secondary rounded-lg shadow-xl outline-none"
      style={{
        width: POPOVER_WIDTH,
        maxWidth: 'calc(100vw - 16px)',
        maxHeight: POPOVER_MAX_HEIGHT,
      }}
    >
      <div className="px-2.5 pt-2 pb-1 flex items-center justify-between text-[11px] font-medium text-text-muted shrink-0">
        <span>{direction === 'blockedBy' ? 'Blocked by' : 'Blocks'}</span>
        <span className="font-mono">{task.id}</span>
      </div>

      {currentIds.length > 0 && (
        <div className="flex flex-wrap gap-1 px-2 pb-1.5 shrink-0">
          {currentIds.map((id) => {
            const linkedTask = resolvedTaskMap.get(id);
            const isViolation = direction === 'blockedBy' && (depViolation?.includes(id) ?? false);
            const tooltip = `${id}${linkedTask ? ` · ${linkedTask.title}` : ''}`;
            return (
              <span
                key={id}
                title={tooltip}
                className={`inline-flex items-center gap-1 px-1.5 py-0.5 rounded border text-[11px] font-mono leading-tight max-w-full ${
                  isViolation
                    ? 'text-high bg-high/15 border-high/35'
                    : 'text-text-primary bg-bg-secondary border-border-primary'
                }`}
              >
                <span className="truncate">{id}</span>
                <button
                  type="button"
                  data-remove-dep={id}
                  aria-label={`Remove ${id}`}
                  onClick={() => void handleRemove(id)}
                  className="shrink-0 inline-flex items-center justify-center opacity-70 hover:opacity-100 cursor-pointer p-0.5 rounded focus:outline-none"
                >
                  <svg
                    width="10"
                    height="10"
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
                </button>
              </span>
            );
          })}
        </div>
      )}

      <div className="px-2 pb-1.5 border-b border-border-primary shrink-0">
        <input
          ref={inputRef}
          type="text"
          role="combobox"
          aria-expanded="true"
          aria-controls={listboxId}
          aria-autocomplete="list"
          aria-activedescendant={activeDescendantId}
          aria-label={direction === 'blockedBy' ? 'Add blocker issue' : 'Add blocked issue'}
          aria-busy={submitting}
          value={query}
          onChange={(e) => {
            setQuery(e.target.value);
            setHighlightedIndex(0);
          }}
          placeholder="Search or enter ID (e.g. ENG-42)…"
          className="w-full h-7 px-2 bg-bg-primary border border-border-primary rounded-md text-text-primary text-xs outline-none transition-colors hover:border-border-secondary focus:border-accent placeholder:text-text-muted"
        />
      </div>

      {error && (
        <div
          role="alert"
          className="px-2.5 py-1.5 text-[11px] text-urgent bg-urgent/10 border-b border-border-primary shrink-0"
        >
          {error}
        </div>
      )}

      <div id={listboxId} role="listbox" aria-label={ariaLabel} className="overflow-y-auto py-1 flex-1 min-h-0">
        {parsed.isMultiToken ? (
          <button
            id={`${listboxId}-opt-0`}
            type="button"
            role="option"
            tabIndex={-1}
            aria-selected="true"
            disabled={submitting}
            onClick={() => void submitIdentifiers(parsed.tokens)}
            className="w-full flex flex-col gap-0.5 px-2.5 py-2 text-xs text-left cursor-pointer bg-bg-hover text-text-primary transition-colors"
          >
            <span>{`Add ${String(parsed.tokens.length)} ${parsed.tokens.length === 1 ? 'issue' : 'issues'}: ${parsed.tokens.join(', ')}`}</span>
            {parsed.truncated && <span className="text-[11px] text-text-muted">Truncated to first 20 issue IDs</span>}
          </button>
        ) : options.length === 0 ? (
          <div className="px-3 py-4 text-center text-xs text-text-muted">
            {!query.trim() && filteredCandidates.length === 0
              ? 'Type any Linear ID (e.g. ENG-42) to link across projects'
              : 'No matching issues'}
          </div>
        ) : (
          options.map((opt, idx) => {
            const highlighted = idx === activeIndex;
            if (opt.kind === 'lookup') {
              return (
                <button
                  key={`lookup-${opt.token}`}
                  ref={(el) => {
                    optionRefs.current[idx] = el;
                  }}
                  id={`${listboxId}-opt-${String(idx)}`}
                  type="button"
                  role="option"
                  tabIndex={-1}
                  aria-selected={highlighted}
                  disabled={submitting}
                  onMouseEnter={() => {
                    setHighlightedIndex(idx);
                  }}
                  onClick={() => void submitIdentifiers([opt.token])}
                  className={`w-full flex items-center gap-2 px-2.5 py-1.5 text-xs text-left cursor-pointer transition-colors ${
                    highlighted ? 'bg-bg-hover text-accent' : 'text-accent hover:bg-bg-hover'
                  }`}
                >
                  <span className="truncate flex-1">{`Look up & add ${opt.token} from Linear`}</span>
                </button>
              );
            }

            const t = opt.task;
            return (
              <button
                key={t.id}
                ref={(el) => {
                  optionRefs.current[idx] = el;
                }}
                id={`${listboxId}-opt-${String(idx)}`}
                type="button"
                role="option"
                tabIndex={-1}
                aria-selected={highlighted}
                disabled={submitting}
                title={`${t.id} · ${t.title}`}
                onMouseEnter={() => {
                  setHighlightedIndex(idx);
                }}
                onClick={() => void submitIdentifiers([t.id])}
                className={`w-full flex items-center gap-2 px-2.5 py-1.5 text-xs text-left cursor-pointer transition-colors ${
                  highlighted ? 'bg-bg-hover text-text-primary' : 'text-text-primary hover:bg-bg-hover'
                }`}
              >
                <StatusIcon type={t.statusType} color={statusDotColorFor(t.statusType)} size={13} />
                <span className="font-mono text-[11px] text-text-muted shrink-0">{t.id}</span>
                <span className="truncate flex-1">{t.title}</span>
                {t.isExternal && t.projectName ? (
                  <span className="shrink-0 px-1.5 py-0.5 rounded text-[10px] bg-bg-secondary text-text-muted border border-border-primary truncate max-w-[84px]">
                    {t.projectName}
                  </span>
                ) : t.isUnscheduledExternal ? (
                  <span className="shrink-0 px-1.5 py-0.5 rounded text-[10px] bg-bg-secondary text-text-muted border border-border-primary">
                    unscheduled
                  </span>
                ) : null}
              </button>
            );
          })
        )}
      </div>
    </AnchoredPopover>
  );
}
