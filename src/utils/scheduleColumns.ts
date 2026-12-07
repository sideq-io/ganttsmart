import type { Filters } from '@/types';

export type ColumnKey =
  | 'task'
  | 'assignee'
  | 'status'
  | 'start'
  | 'due'
  | 'duration'
  | 'priority'
  | 'progress'
  | 'blockedBy'
  | 'blocks'
  | 'id';

export interface ColumnDef {
  key: ColumnKey;
  /** Header label */
  label: string;
  /** Longer name for the column picker, where there is room */
  pickerLabel?: string;
  defaultWidth: number;
  minWidth: number;
  /** The task column identifies the row, so it can't be hidden */
  required?: boolean;
}

/** Canonical left-to-right order. Showing or hiding a column never reorders the rest. */
export const COLUMN_DEFS: ColumnDef[] = [
  { key: 'id', label: 'ID', pickerLabel: 'Issue ID', defaultWidth: 120, minWidth: 70 },
  { key: 'task', label: 'Issue', defaultWidth: 300, minWidth: 220, required: true },
  { key: 'assignee', label: 'Assignee', defaultWidth: 128, minWidth: 90 },
  { key: 'status', label: 'Status', defaultWidth: 128, minWidth: 90 },
  { key: 'start', label: 'Start', pickerLabel: 'Start date', defaultWidth: 112, minWidth: 70 },
  { key: 'due', label: 'Due', pickerLabel: 'Due date', defaultWidth: 112, minWidth: 70 },
  { key: 'duration', label: 'Duration', defaultWidth: 96, minWidth: 68 },
  { key: 'priority', label: 'Priority', defaultWidth: 96, minWidth: 80 },
  { key: 'progress', label: 'Sub-issues', pickerLabel: 'Sub-issue progress', defaultWidth: 96, minWidth: 70 },
  { key: 'blockedBy', label: 'Blocked by', defaultWidth: 140, minWidth: 100 },
  { key: 'blocks', label: 'Blocks', defaultWidth: 140, minWidth: 100 },
];

export const DEFAULT_VISIBLE_COLUMNS: ColumnKey[] = ['id', 'task', 'assignee', 'status', 'due'];

export type ColumnWidths = Record<ColumnKey, number>;

/** Upper bound for a single column, so a stale or hand-edited value can't bury the timeline */
export const MAX_COLUMN_WIDTH = 600;

export const DEFAULT_COLUMN_WIDTHS: ColumnWidths = Object.fromEntries(
  COLUMN_DEFS.map((c) => [c.key, c.defaultWidth]),
) as ColumnWidths;

// Per-person display preference. Last write wins across tabs.
const VISIBLE_KEY = 'gantt_columns';
const WIDTHS_KEY = 'gantt_column_widths';
// One-shot flag: the ID column became a default column, so saved selections from before
// that get it added once. Never re-added afterwards, so hiding it sticks.
const ID_MIGRATED_KEY = 'gantt_columns_id_added';
// One-shot flag: Start/Due widened from 86px to 104px for multi-year dates.
const START_DUE_WIDTH_MIGRATED_KEY = 'gantt_column_widths_start_due_104';
// One-shot flag: Start/Due widened from 104px to 112px so italic ~Mmm DD, YYYY fits cleanly.
const START_DUE_WIDTH_112_MIGRATED_KEY = 'gantt_column_widths_start_due_112';
// One-shot flag: Duration widened from 80px to 96px so DURATION header fits without truncation.
const DURATION_WIDTH_MIGRATED_KEY = 'gantt_column_widths_duration_96';
// One-shot flag: ID widened from 96px to 120px to fit 12-char project/initiative slugIds.
const ID_WIDTH_MIGRATED_KEY = 'gantt_column_widths_id_120';

const defByKey = new Map(COLUMN_DEFS.map((c) => [c.key, c]));

export function getColumnDef(key: ColumnKey): ColumnDef {
  const def = defByKey.get(key);
  if (!def) throw new Error(`Unknown column key: ${key}`);
  return def;
}

/** Keep a selection valid: known keys only, canonical order, task always present. */
export function normalizeVisibleColumns(keys: unknown): ColumnKey[] {
  if (!Array.isArray(keys)) return [...DEFAULT_VISIBLE_COLUMNS];
  const chosen = new Set(keys.filter((k): k is ColumnKey => typeof k === 'string' && defByKey.has(k as ColumnKey)));
  for (const def of COLUMN_DEFS) if (def.required) chosen.add(def.key);
  const ordered = COLUMN_DEFS.filter((c) => chosen.has(c.key)).map((c) => c.key);
  // An empty or unusable stored value falls back to the defaults rather than
  // leaving someone with just the task column
  return ordered.length > 1 ? ordered : [...DEFAULT_VISIBLE_COLUMNS];
}

function markIdMigrated(): void {
  try {
    localStorage.setItem(ID_MIGRATED_KEY, '1');
  } catch {
    // Storage that can be read but not written must not hide a valid saved selection
  }
}

export function loadVisibleColumns(): ColumnKey[] {
  try {
    const migrated = localStorage.getItem(ID_MIGRATED_KEY) === '1';
    // Set before anything else, so a fresh install never counts as needing the migration
    if (!migrated) markIdMigrated();
    const raw = localStorage.getItem(VISIBLE_KEY);
    if (!raw) return [...DEFAULT_VISIBLE_COLUMNS];
    const stored = normalizeVisibleColumns(JSON.parse(raw));
    if (migrated) return stored;
    const withId = normalizeVisibleColumns([...stored, 'id']);
    saveVisibleColumns(withId);
    return withId;
  } catch {
    return [...DEFAULT_VISIBLE_COLUMNS];
  }
}

export function saveVisibleColumns(keys: ColumnKey[]): void {
  try {
    localStorage.setItem(VISIBLE_KEY, JSON.stringify(normalizeVisibleColumns(keys)));
  } catch {
    // Storage unavailable (private mode, quota) — the session still works
  }
  // A selection saved on purpose is already past the migration
  markIdMigrated();
}

/** Merge stored widths over the defaults, dropping unknown keys and sub-minimum values. */
export function normalizeColumnWidths(widths: unknown): ColumnWidths {
  const merged = { ...DEFAULT_COLUMN_WIDTHS };
  if (widths && typeof widths === 'object') {
    for (const [key, value] of Object.entries(widths as Record<string, unknown>)) {
      const def = defByKey.get(key as ColumnKey);
      if (!def || typeof value !== 'number' || !Number.isFinite(value)) continue;
      merged[def.key] = Math.min(Math.max(value, def.minWidth), MAX_COLUMN_WIDTH);
    }
  }
  return merged;
}

function markStartDueWidthMigrated(): void {
  try {
    localStorage.setItem(START_DUE_WIDTH_MIGRATED_KEY, '1');
  } catch {
    // Storage that can be read but not written must not block returning migrated widths
  }
}

function markStartDueWidth112Migrated(): void {
  try {
    localStorage.setItem(START_DUE_WIDTH_112_MIGRATED_KEY, '1');
  } catch {
    // Storage that can be read but not written must not block returning migrated widths
  }
}

function markDurationWidthMigrated(): void {
  try {
    localStorage.setItem(DURATION_WIDTH_MIGRATED_KEY, '1');
  } catch {
    // Storage that can be read but not written must not block returning migrated widths
  }
}

function markIdWidthMigrated(): void {
  try {
    localStorage.setItem(ID_WIDTH_MIGRATED_KEY, '1');
  } catch {
    // Storage that can be read but not written must not block returning migrated widths
  }
}

export function loadColumnWidths(): ColumnWidths {
  try {
    const raw = localStorage.getItem(WIDTHS_KEY);
    if (!raw) return { ...DEFAULT_COLUMN_WIDTHS };
    const widths = normalizeColumnWidths(JSON.parse(raw));
    let dirty = false;
    if (localStorage.getItem(START_DUE_WIDTH_MIGRATED_KEY) !== '1') {
      if (widths.start === 86 || widths.due === 86) {
        if (widths.start === 86) widths.start = 104;
        if (widths.due === 86) widths.due = 104;
        dirty = true;
      }
      markStartDueWidthMigrated();
    }
    if (localStorage.getItem(START_DUE_WIDTH_112_MIGRATED_KEY) !== '1') {
      if (widths.start === 104 || widths.due === 104) {
        if (widths.start === 104) widths.start = 112;
        if (widths.due === 104) widths.due = 112;
        dirty = true;
      }
      markStartDueWidth112Migrated();
    }
    if (localStorage.getItem(DURATION_WIDTH_MIGRATED_KEY) !== '1') {
      if (widths.duration === 80) {
        widths.duration = 96;
        dirty = true;
      }
      markDurationWidthMigrated();
    }
    if (localStorage.getItem(ID_WIDTH_MIGRATED_KEY) !== '1') {
      if (widths.id === 96) {
        widths.id = 120;
        dirty = true;
      }
      markIdWidthMigrated();
    }
    if (dirty) saveColumnWidths(widths);
    return widths;
  } catch {
    return { ...DEFAULT_COLUMN_WIDTHS };
  }
}

export function saveColumnWidths(widths: ColumnWidths): void {
  try {
    localStorage.setItem(WIDTHS_KEY, JSON.stringify(normalizeColumnWidths(widths)));
  } catch {
    // Storage unavailable — widths just won't persist
  }
  // Widths saved deliberately on a fresh install are already past all width migrations
  markStartDueWidthMigrated();
  markStartDueWidth112Migrated();
  markDurationWidthMigrated();
  markIdWidthMigrated();
}

/** Total width of the pinned columns to the left of the timeline */
export function totalColumnWidth(visible: ColumnKey[], widths: ColumnWidths): number {
  return visible.reduce((sum, key) => sum + widths[key], 0);
}

/**
 * Reconciles active filters when schedule columns are hidden or shown.
 * When a column is hidden:
 * - 'assignee' hidden -> clears filters.assignee
 * - 'status' hidden -> clears filters.status (showCompleted remains editable via FilterBar)
 * - BOTH 'start' and 'due' hidden -> clears filters.dateFrom and filters.dateTo
 */
export function reconcileFiltersWithVisibleColumns(
  filters: Filters,
  visibleColumns: ColumnKey[],
): { nextFilters: Filters; changed: boolean } {
  let changed = false;
  const next = { ...filters };

  if (!visibleColumns.includes('assignee') && next.assignee) {
    next.assignee = '';
    changed = true;
  }
  if (!visibleColumns.includes('status')) {
    if (next.status) {
      next.status = '';
      changed = true;
    }
  }
  if (!visibleColumns.includes('start') && !visibleColumns.includes('due')) {
    if (next.dateFrom || next.dateTo) {
      next.dateFrom = '';
      next.dateTo = '';
      changed = true;
    }
  }

  return { nextFilters: next, changed };
}

/**
 * Maximum fraction of viewport/container width that frozen columns may consume before
 * falling back to freezing only up to the primary task column.
 */
export const MAX_FROZEN_WIDTH_RATIO = 0.65;

export interface StickyColumnOffsets {
  /** Sticky left offset in pixels, or undefined if the column is not sticky */
  offsets: Partial<Record<ColumnKey, number>>;
  /** The rightmost column that is frozen */
  lastFrozenKey: ColumnKey;
  /** Whether the freeze is limited to the primary task column (plus any columns before it) */
  onlyTaskFrozen: boolean;
}

/**
 * Computes sticky `left` offsets for schedule columns.
 * When the columns don't crowd the timeline, all visible columns are pinned with cumulative left offsets.
 *
 * Otherwise only the columns up to and including 'task' are pinned, so the timeline stays reachable.
 * ID and Issue are pinned together while the pair fits within MAX_FROZEN_WIDTH_RATIO of the viewport.
 * If resized widths push it past that, Issue pins alone at left: 0 and ID scrolls away underneath it.
 * Issue also pins alone when nothing precedes it (ID hidden).
 */
export function computeStickyColumnOffsets(
  visibleColumns: ColumnKey[],
  colWidths: ColumnWidths,
  options?: { viewportWidth?: number },
): StickyColumnOffsets {
  // No limit when the viewport width is unknown
  const frozenLimit = options?.viewportWidth ? options.viewportWidth * MAX_FROZEN_WIDTH_RATIO : Infinity;
  const onlyTaskFrozen = totalColumnWidth(visibleColumns, colWidths) > frozenLimit;

  const offsets: Partial<Record<ColumnKey, number>> = {};

  if (onlyTaskFrozen) {
    const taskIndex = visibleColumns.indexOf('task');
    if (taskIndex >= 0) {
      const leading = visibleColumns.slice(0, taskIndex + 1);
      const leadingWidth = totalColumnWidth(leading, colWidths);
      if (taskIndex === 0 || leadingWidth > frozenLimit) {
        offsets.task = 0;
      } else {
        let left = 0;
        for (const key of leading) {
          offsets[key] = left;
          left += colWidths[key];
        }
      }
    }
    return {
      offsets,
      lastFrozenKey: 'task',
      onlyTaskFrozen: true,
    };
  }

  let currentLeft = 0;
  let lastFrozenKey: ColumnKey = visibleColumns[0] ?? 'task';

  for (const key of visibleColumns) {
    offsets[key] = currentLeft;
    lastFrozenKey = key;
    currentLeft += colWidths[key];
  }

  return {
    offsets,
    lastFrozenKey,
    onlyTaskFrozen: false,
  };
}
