import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  COLUMN_DEFS,
  DEFAULT_COLUMN_WIDTHS,
  DEFAULT_VISIBLE_COLUMNS,
  loadColumnWidths,
  loadVisibleColumns,
  MAX_COLUMN_WIDTH,
  normalizeColumnWidths,
  normalizeVisibleColumns,
  saveColumnWidths,
  saveVisibleColumns,
  totalColumnWidth,
  computeStickyColumnOffsets,
  MAX_FROZEN_WIDTH_RATIO,
  reconcileFiltersWithVisibleColumns,
  type ColumnKey,
} from './scheduleColumns';
import type { Filters } from '@/types';

describe('column definitions', () => {
  it('gives every column a minimum no larger than its default', () => {
    for (const def of COLUMN_DEFS) {
      expect(def.minWidth).toBeLessThanOrEqual(def.defaultWidth);
      expect(def.minWidth).toBeGreaterThan(0);
    }
  });

  it('labels the required task column as Issue', () => {
    const taskCol = COLUMN_DEFS.find((c) => c.key === 'task');
    expect(taskCol?.label).toBe('Issue');
  });

  it('defaults to ID, task, assignee, status and due date', () => {
    expect(DEFAULT_VISIBLE_COLUMNS).toEqual(['id', 'task', 'assignee', 'status', 'due']);
  });

  it('places the ID column before the task column', () => {
    const keys = COLUMN_DEFS.map((c) => c.key);
    expect(keys[0]).toBe('id');
    expect(keys.indexOf('id')).toBeLessThan(keys.indexOf('task'));
  });

  it('offers start date, duration, priority, sub-issue progress, blocked by and blocks as extras (Project column removed)', () => {
    const optional = COLUMN_DEFS.filter((c) => !DEFAULT_VISIBLE_COLUMNS.includes(c.key)).map((c) => c.key);
    expect(optional).toEqual(['start', 'duration', 'priority', 'progress', 'blockedBy', 'blocks']);
    expect(COLUMN_DEFS.some((c) => (c.key as string) === 'project')).toBe(false);
  });

  it('defines duration, blockedBy, and blocks with expected labels, widths, and canonical positions', () => {
    const keys = COLUMN_DEFS.map((c) => c.key);
    expect(keys).toEqual([
      'id',
      'task',
      'assignee',
      'status',
      'start',
      'due',
      'duration',
      'priority',
      'progress',
      'blockedBy',
      'blocks',
    ]);

    expect(COLUMN_DEFS.find((c) => c.key === 'start')).toEqual({
      key: 'start',
      label: 'Start',
      pickerLabel: 'Start date',
      defaultWidth: 112,
      minWidth: 70,
    });
    expect(COLUMN_DEFS.find((c) => c.key === 'due')).toEqual({
      key: 'due',
      label: 'Due',
      pickerLabel: 'Due date',
      defaultWidth: 112,
      minWidth: 70,
    });
    expect(COLUMN_DEFS.find((c) => c.key === 'duration')).toEqual({
      key: 'duration',
      label: 'Duration',
      defaultWidth: 96,
      minWidth: 68,
    });
    expect(COLUMN_DEFS.find((c) => c.key === 'blockedBy')).toEqual({
      key: 'blockedBy',
      label: 'Blocked by',
      defaultWidth: 140,
      minWidth: 100,
    });
    expect(COLUMN_DEFS.find((c) => c.key === 'blocks')).toEqual({
      key: 'blocks',
      label: 'Blocks',
      defaultWidth: 140,
      minWidth: 100,
    });
  });
});

describe('normalizeVisibleColumns', () => {
  it('keeps the canonical order regardless of the order chosen', () => {
    expect(normalizeVisibleColumns(['id', 'due', 'task', 'assignee'])).toEqual(['id', 'task', 'assignee', 'due']);
  });

  it('places duration, blockedBy, and blocks in canonical order', () => {
    expect(normalizeVisibleColumns(['blocks', 'duration', 'task', 'blockedBy', 'due', 'progress'])).toEqual([
      'task',
      'due',
      'duration',
      'progress',
      'blockedBy',
      'blocks',
    ]);
  });

  it('always keeps the task column', () => {
    expect(normalizeVisibleColumns(['due', 'id'])).toContain('task');
  });

  it('drops unknown and legacy project keys', () => {
    expect(normalizeVisibleColumns(['task', 'due', 'project', 'nonsense', 42])).toEqual(['task', 'due']);
  });

  it('falls back to the defaults for unusable values', () => {
    expect(normalizeVisibleColumns(null)).toEqual(DEFAULT_VISIBLE_COLUMNS);
    expect(normalizeVisibleColumns('due')).toEqual(DEFAULT_VISIBLE_COLUMNS);
    expect(normalizeVisibleColumns([])).toEqual(DEFAULT_VISIBLE_COLUMNS);
    // Hiding everything but the task column would leave nothing to read
    expect(normalizeVisibleColumns(['task'])).toEqual(DEFAULT_VISIBLE_COLUMNS);
  });
});

describe('normalizeColumnWidths', () => {
  it('fills in defaults for columns with no stored width', () => {
    expect(normalizeColumnWidths({ task: 400 })).toEqual({ ...DEFAULT_COLUMN_WIDTHS, task: 400 });
  });

  it('clamps widths to each column minimum', () => {
    expect(normalizeColumnWidths({ task: 10 }).task).toBe(220);
    expect(normalizeColumnWidths({ due: 0 }).due).toBe(70);
  });

  it('caps a column at the maximum width', () => {
    expect(normalizeColumnWidths({ task: 1e9 }).task).toBe(MAX_COLUMN_WIDTH);
  });

  it('keeps widths for columns that are currently hidden', () => {
    const stored = normalizeColumnWidths({ priority: 150 });
    expect(stored.priority).toBe(150);
  });

  it('ignores unknown keys and non-numeric values', () => {
    expect(normalizeColumnWidths({ nonsense: 100, task: '300', due: Number.NaN })).toEqual(DEFAULT_COLUMN_WIDTHS);
  });

  it('survives a non-object', () => {
    expect(normalizeColumnWidths(null)).toEqual(DEFAULT_COLUMN_WIDTHS);
  });
});

describe('persistence', () => {
  // Tests run in the node environment, so stand in a minimal in-memory Storage
  function stubStorage(overrides: Partial<Storage> = {}) {
    const store = new Map<string, string>();
    vi.stubGlobal('localStorage', {
      getItem: (k: string) => store.get(k) ?? null,
      setItem: (k: string, v: string) => void store.set(k, v),
      removeItem: (k: string) => void store.delete(k),
      clear: () => {
        store.clear();
      },
      key: (i: number) => [...store.keys()][i] ?? null,
      get length() {
        return store.size;
      },
      ...overrides,
    });
    return store;
  }

  beforeEach(() => stubStorage());
  afterEach(() => vi.unstubAllGlobals());

  it('round-trips a column selection', () => {
    saveVisibleColumns(['task', 'due', 'priority']);
    expect(loadVisibleColumns()).toEqual(['task', 'due', 'priority']);
  });

  it('round-trips column widths', () => {
    saveColumnWidths({ ...DEFAULT_COLUMN_WIDTHS, task: 350 });
    expect(loadColumnWidths().task).toBe(350);
  });

  it('returns defaults when nothing is stored', () => {
    expect(loadVisibleColumns()).toEqual(DEFAULT_VISIBLE_COLUMNS);
    expect(loadColumnWidths()).toEqual(DEFAULT_COLUMN_WIDTHS);
  });

  it('returns defaults when the stored value is malformed', () => {
    localStorage.setItem('gantt_columns', '{not json');
    localStorage.setItem('gantt_column_widths', '{not json');
    expect(loadVisibleColumns()).toEqual(DEFAULT_VISIBLE_COLUMNS);
    expect(loadColumnWidths()).toEqual(DEFAULT_COLUMN_WIDTHS);
  });

  it('normalizes what it stores, so a bad selection can never be read back', () => {
    saveVisibleColumns(['id', 'task', 'nonsense' as ColumnKey]);
    expect(localStorage.getItem('gantt_columns')).toBe('["id","task"]');
  });

  describe('adding the ID column to saved selections', () => {
    it('adds ID once, in canonical position, to a selection saved before it was a default', () => {
      localStorage.setItem('gantt_columns', JSON.stringify(['task', 'assignee', 'status', 'due']));
      expect(loadVisibleColumns()).toEqual(['id', 'task', 'assignee', 'status', 'due']);
      expect(localStorage.getItem('gantt_columns')).toBe('["id","task","assignee","status","due"]');
    });

    it('adds ID to older selections that already had it last, without duplicating it', () => {
      localStorage.setItem('gantt_columns', JSON.stringify(['task', 'due', 'id']));
      expect(loadVisibleColumns()).toEqual(['id', 'task', 'due']);
    });

    it('keeps ID hidden across reloads once the user has hidden it', () => {
      localStorage.setItem('gantt_columns', JSON.stringify(['task', 'due']));
      expect(loadVisibleColumns()).toContain('id');
      saveVisibleColumns(['task', 'due']);
      expect(loadVisibleColumns()).toEqual(['task', 'due']);
      expect(loadVisibleColumns()).toEqual(['task', 'due']);
    });

    it('keeps ID hidden when it was hidden right after a fresh install', () => {
      expect(loadVisibleColumns()).toEqual(DEFAULT_VISIBLE_COLUMNS);
      saveVisibleColumns(['task', 'due']);
      expect(loadVisibleColumns()).toEqual(['task', 'due']);
    });

    it('leaves a fresh install on the defaults and marks the migration done', () => {
      expect(loadVisibleColumns()).toEqual(DEFAULT_VISIBLE_COLUMNS);
      expect(localStorage.getItem('gantt_columns')).toBeNull();
      expect(localStorage.getItem('gantt_columns_id_added')).toBe('1');
    });

    it('does not touch a selection saved after the migration ran', () => {
      localStorage.setItem('gantt_columns_id_added', '1');
      localStorage.setItem('gantt_columns', JSON.stringify(['task', 'priority']));
      expect(loadVisibleColumns()).toEqual(['task', 'priority']);
    });
  });

  describe('widening ID column from 96px to 120px', () => {
    it('leaves localStorage untouched when gantt_column_widths is null', () => {
      expect(loadColumnWidths()).toEqual(DEFAULT_COLUMN_WIDTHS);
      expect(localStorage.getItem('gantt_column_widths')).toBeNull();
      expect(localStorage.getItem('gantt_column_widths_id_120')).toBeNull();
    });

    it('marks migration done when saving column widths on a fresh install so an intentional 96px sticks', () => {
      saveColumnWidths({ ...DEFAULT_COLUMN_WIDTHS, id: 96 });
      expect(localStorage.getItem('gantt_column_widths_id_120')).toBe('1');
      expect(loadColumnWidths().id).toBe(96);
    });

    it('bumps stored 96px id width to 120px once while preserving custom widths', () => {
      localStorage.setItem('gantt_column_widths', JSON.stringify({ ...DEFAULT_COLUMN_WIDTHS, id: 96, task: 340 }));
      expect(loadColumnWidths()).toEqual({ ...DEFAULT_COLUMN_WIDTHS, id: 120, task: 340 });
      expect(JSON.parse(localStorage.getItem('gantt_column_widths') ?? 'null')).toMatchObject({
        id: 120,
        task: 340,
      });
      expect(localStorage.getItem('gantt_column_widths_id_120')).toBe('1');

      // Subsequent intentional resize back to 96px sticks because migration is one-shot
      saveColumnWidths({ ...DEFAULT_COLUMN_WIDTHS, id: 96 });
      expect(loadColumnWidths().id).toBe(96);
    });

    it('preserves non-96 custom id width during migration', () => {
      localStorage.setItem('gantt_column_widths', JSON.stringify({ id: 110 }));
      expect(loadColumnWidths()).toMatchObject({ id: 110 });
      expect(localStorage.getItem('gantt_column_widths_id_120')).toBe('1');
    });
  });

  describe('widening Start and Due columns (86px -> 104px -> 112px)', () => {
    it('leaves localStorage untouched when gantt_column_widths is null', () => {
      expect(loadColumnWidths()).toEqual(DEFAULT_COLUMN_WIDTHS);
      expect(localStorage.getItem('gantt_column_widths')).toBeNull();
      expect(localStorage.getItem('gantt_column_widths_start_due_104')).toBeNull();
      expect(localStorage.getItem('gantt_column_widths_start_due_112')).toBeNull();
    });

    it('marks migrations done when saving column widths on a fresh install so intentional 86px or 104px sticks', () => {
      saveColumnWidths({ ...DEFAULT_COLUMN_WIDTHS, start: 86, due: 104 });
      expect(localStorage.getItem('gantt_column_widths_start_due_104')).toBe('1');
      expect(localStorage.getItem('gantt_column_widths_start_due_112')).toBe('1');
      expect(loadColumnWidths().start).toBe(86);
      expect(loadColumnWidths().due).toBe(104);
    });

    it('bumps stored 86px start/due widths through to 112px once while preserving custom widths', () => {
      localStorage.setItem(
        'gantt_column_widths',
        JSON.stringify({ ...DEFAULT_COLUMN_WIDTHS, start: 86, due: 86, task: 340 }),
      );
      expect(loadColumnWidths()).toEqual({ ...DEFAULT_COLUMN_WIDTHS, start: 112, due: 112, task: 340 });
      expect(JSON.parse(localStorage.getItem('gantt_column_widths') ?? 'null')).toMatchObject({
        start: 112,
        due: 112,
        task: 340,
      });
      expect(localStorage.getItem('gantt_column_widths_start_due_104')).toBe('1');
      expect(localStorage.getItem('gantt_column_widths_start_due_112')).toBe('1');

      // Subsequent intentional resize back to 86px sticks because migration is one-shot
      saveColumnWidths({ ...DEFAULT_COLUMN_WIDTHS, start: 86, due: 86 });
      expect(loadColumnWidths().start).toBe(86);
      expect(loadColumnWidths().due).toBe(86);
    });

    it('bumps stored 104px start/due widths to 112px once while preserving intentional 86px after 104 migration', () => {
      localStorage.setItem('gantt_column_widths_start_due_104', '1');
      localStorage.setItem(
        'gantt_column_widths',
        JSON.stringify({ ...DEFAULT_COLUMN_WIDTHS, start: 104, due: 86, task: 340 }),
      );
      expect(loadColumnWidths()).toEqual({ ...DEFAULT_COLUMN_WIDTHS, start: 112, due: 86, task: 340 });
      expect(localStorage.getItem('gantt_column_widths_start_due_112')).toBe('1');

      // Subsequent intentional resize back to 104px sticks
      saveColumnWidths({ ...DEFAULT_COLUMN_WIDTHS, start: 104, due: 104 });
      expect(loadColumnWidths().start).toBe(104);
      expect(loadColumnWidths().due).toBe(104);
    });

    it('preserves non-86/non-104 custom start/due widths during migration', () => {
      localStorage.setItem('gantt_column_widths', JSON.stringify({ start: 75, due: 130 }));
      expect(loadColumnWidths()).toMatchObject({ start: 75, due: 130 });
      expect(localStorage.getItem('gantt_column_widths_start_due_104')).toBe('1');
      expect(localStorage.getItem('gantt_column_widths_start_due_112')).toBe('1');
    });
  });

  describe('widening Duration column from 80px to 96px', () => {
    it('leaves localStorage untouched when gantt_column_widths is null', () => {
      expect(loadColumnWidths()).toEqual(DEFAULT_COLUMN_WIDTHS);
      expect(localStorage.getItem('gantt_column_widths_duration_96')).toBeNull();
    });

    it('marks migration done when saving column widths on a fresh install so an intentional 80px sticks', () => {
      saveColumnWidths({ ...DEFAULT_COLUMN_WIDTHS, duration: 80 });
      expect(localStorage.getItem('gantt_column_widths_duration_96')).toBe('1');
      expect(loadColumnWidths().duration).toBe(80);
    });

    it('bumps stored 80px duration width to 96px once while preserving custom widths', () => {
      localStorage.setItem(
        'gantt_column_widths',
        JSON.stringify({ ...DEFAULT_COLUMN_WIDTHS, duration: 80, task: 340 }),
      );
      expect(loadColumnWidths()).toEqual({ ...DEFAULT_COLUMN_WIDTHS, duration: 96, task: 340 });
      expect(JSON.parse(localStorage.getItem('gantt_column_widths') ?? 'null')).toMatchObject({
        duration: 96,
        task: 340,
      });
      expect(localStorage.getItem('gantt_column_widths_duration_96')).toBe('1');

      // Subsequent intentional resize back to 80px sticks
      saveColumnWidths({ ...DEFAULT_COLUMN_WIDTHS, duration: 80 });
      expect(loadColumnWidths().duration).toBe(80);
    });

    it('preserves non-80 custom duration width during migration', () => {
      localStorage.setItem('gantt_column_widths', JSON.stringify({ duration: 120 }));
      expect(loadColumnWidths()).toMatchObject({ duration: 120 });
      expect(localStorage.getItem('gantt_column_widths_duration_96')).toBe('1');
    });
  });

  it('still returns a saved selection when storage can be read but not written', () => {
    stubStorage({
      getItem: (k: string) => (k === 'gantt_columns' ? JSON.stringify(['id', 'task', 'priority']) : null),
      setItem: () => {
        throw new Error('quota');
      },
    });
    expect(loadVisibleColumns()).toEqual(['id', 'task', 'priority']);
  });

  it('keeps working when storage is unavailable', () => {
    stubStorage({
      getItem: () => {
        throw new Error('denied');
      },
      setItem: () => {
        throw new Error('denied');
      },
    });
    expect(loadVisibleColumns()).toEqual(DEFAULT_VISIBLE_COLUMNS);
    expect(loadColumnWidths()).toEqual(DEFAULT_COLUMN_WIDTHS);
    expect(() => {
      saveVisibleColumns(['task', 'due']);
    }).not.toThrow();
    expect(() => {
      saveColumnWidths(DEFAULT_COLUMN_WIDTHS);
    }).not.toThrow();
  });
});

describe('totalColumnWidth', () => {
  it('adds up only the visible columns', () => {
    const visible: ColumnKey[] = ['task', 'due'];
    expect(totalColumnWidth(visible, DEFAULT_COLUMN_WIDTHS)).toBe(
      DEFAULT_COLUMN_WIDTHS.task + DEFAULT_COLUMN_WIDTHS.due,
    );
  });
});

describe('computeStickyColumnOffsets', () => {
  const visible: ColumnKey[] = ['task', 'assignee', 'status', 'due'];
  const widths = { ...DEFAULT_COLUMN_WIDTHS, task: 300, assignee: 128, status: 128, due: 86 };

  it('computes cumulative offsets for all visible columns on desktop', () => {
    const result = computeStickyColumnOffsets(visible, widths, { viewportWidth: 1280 });
    expect(result.onlyTaskFrozen).toBe(false);
    expect(result.lastFrozenKey).toBe('due');
    expect(result.offsets.task).toBe(0);
    expect(result.offsets.assignee).toBe(300);
    expect(result.offsets.status).toBe(428);
    expect(result.offsets.due).toBe(556);
  });

  it('updates offsets dynamically when a column is resized', () => {
    const resizedWidths = { ...widths, task: 350 };
    const result = computeStickyColumnOffsets(visible, resizedWidths, { viewportWidth: 1280 });
    expect(result.offsets.task).toBe(0);
    expect(result.offsets.assignee).toBe(350);
    expect(result.offsets.status).toBe(350 + 128);
    expect(result.offsets.due).toBe(350 + 128 + 128);
    expect(result.lastFrozenKey).toBe('due');
  });

  it('falls back to freezing only the task column when frozen columns would consume > 65% of viewport', () => {
    // Total width is 642. At viewport 800, 642 / 800 = 80.25% > 65%
    const result = computeStickyColumnOffsets(visible, widths, { viewportWidth: 800 });
    expect(result.onlyTaskFrozen).toBe(true);
    expect(result.lastFrozenKey).toBe('task');
    expect(result.offsets.task).toBe(0);
    expect(result.offsets.assignee).toBeUndefined();
  });

  describe('with the ID column before the task column', () => {
    const withId: ColumnKey[] = ['id', 'task', 'assignee', 'status', 'due'];
    const idWidths = { ...widths, id: 96 };

    it('offsets every column cumulatively on desktop', () => {
      const result = computeStickyColumnOffsets(withId, idWidths, { viewportWidth: 1920 });
      expect(result.onlyTaskFrozen).toBe(false);
      expect(result.offsets.id).toBe(0);
      expect(result.offsets.task).toBe(96);
      expect(result.offsets.assignee).toBe(396);
      expect(result.lastFrozenKey).toBe('due');
    });

    it('ratio fallback pins ID and task together when they fit', () => {
      // 738 / 800 crowds the timeline, but the 396px pair is within 65% of it
      const result = computeStickyColumnOffsets(withId, idWidths, { viewportWidth: 800 });
      expect(result.onlyTaskFrozen).toBe(true);
      expect(result.offsets).toEqual({ id: 0, task: 96 });
      expect(result.lastFrozenKey).toBe('task');
    });

    it('ratio fallback pins task alone at left: 0 when ID and task would crowd the timeline', () => {
      // A resized Issue column makes the pair 546px, over 65% of 800
      const result = computeStickyColumnOffsets(withId, { ...idWidths, task: 450 }, { viewportWidth: 800 });
      expect(result.onlyTaskFrozen).toBe(true);
      expect(result.offsets).toEqual({ task: 0 });
      expect(result.lastFrozenKey).toBe('task');
    });

    it('still pins ID and task together when the pair sits exactly on the 65% limit', () => {
      // 396 is exactly 65% of 396 / 0.65 (= 609.23...), so the pair is allowed
      const result = computeStickyColumnOffsets(withId, idWidths, {
        viewportWidth: 396 / MAX_FROZEN_WIDTH_RATIO,
      });
      expect(result.onlyTaskFrozen).toBe(true);
      expect(result.offsets).toEqual({ id: 0, task: 96 });
    });

    it('falls back to task alone when a wider Issue column tips the pair over the limit', () => {
      const viewportWidth = 396 / MAX_FROZEN_WIDTH_RATIO;
      const result = computeStickyColumnOffsets(withId, { ...idWidths, task: 301 }, { viewportWidth });
      expect(result.offsets).toEqual({ task: 0 });
      expect(result.lastFrozenKey).toBe('task');
    });

    it('fallback pins just task at left: 0 when ID is hidden', () => {
      const result = computeStickyColumnOffsets(visible, idWidths, { viewportWidth: 800 });
      expect(result.onlyTaskFrozen).toBe(true);
      expect(result.offsets).toEqual({ task: 0 });
    });
  });

  it('correctly sets lastFrozenKey for customized visible column lists', () => {
    const customVisible: ColumnKey[] = ['task', 'priority'];
    const result = computeStickyColumnOffsets(customVisible, widths, { viewportWidth: 1440 });
    expect(result.lastFrozenKey).toBe('priority');
    expect(result.offsets.task).toBe(0);
    expect(result.offsets.priority).toBe(widths.task);
  });

  it('keeps all default columns frozen at 1280px and falls back to id + task at 800px', () => {
    const desktop = computeStickyColumnOffsets(DEFAULT_VISIBLE_COLUMNS, DEFAULT_COLUMN_WIDTHS, {
      viewportWidth: 1280,
    });
    expect(desktop.onlyTaskFrozen).toBe(false);
    expect(desktop.lastFrozenKey).toBe('due');
    expect(Object.keys(desktop.offsets)).toEqual(DEFAULT_VISIBLE_COLUMNS);

    const compact = computeStickyColumnOffsets(DEFAULT_VISIBLE_COLUMNS, DEFAULT_COLUMN_WIDTHS, {
      viewportWidth: 800,
    });
    expect(compact.onlyTaskFrozen).toBe(true);
    expect(compact.lastFrozenKey).toBe('task');
    expect(compact.offsets).toEqual({ id: 0, task: DEFAULT_COLUMN_WIDTHS.id });
  });
});

describe('reconcileFiltersWithVisibleColumns', () => {
  const baseFilters: Filters = {
    search: 'manifold',
    assignee: 'Alice',
    status: 'In Progress',
    dateFrom: '2026-05-01',
    dateTo: '2026-05-15',
    showCompleted: false,
  };

  it('keeps all filters when all filterable columns are visible', () => {
    const visible: ColumnKey[] = ['id', 'task', 'assignee', 'status', 'start', 'due'];
    const { nextFilters, changed } = reconcileFiltersWithVisibleColumns(baseFilters, visible);
    expect(changed).toBe(false);
    expect(nextFilters).toEqual(baseFilters);
  });

  it('clears assignee filter when assignee column is hidden', () => {
    const visible: ColumnKey[] = ['id', 'task', 'status', 'due'];
    const { nextFilters, changed } = reconcileFiltersWithVisibleColumns(baseFilters, visible);
    expect(changed).toBe(true);
    expect(nextFilters.assignee).toBe('');
    expect(nextFilters.status).toBe('In Progress');
    expect(nextFilters.dateFrom).toBe('2026-05-01');
  });

  it('clears status filter while preserving showCompleted when status column is hidden', () => {
    const visible: ColumnKey[] = ['id', 'task', 'assignee', 'due'];
    const { nextFilters, changed } = reconcileFiltersWithVisibleColumns(baseFilters, visible);
    expect(changed).toBe(true);
    expect(nextFilters.status).toBe('');
    expect(nextFilters.showCompleted).toBe(false);
    expect(nextFilters.assignee).toBe('Alice');
  });

  it('preserves date range filter when start is hidden but due is visible', () => {
    const visible: ColumnKey[] = ['id', 'task', 'assignee', 'status', 'due'];
    const { nextFilters, changed } = reconcileFiltersWithVisibleColumns(baseFilters, visible);
    expect(changed).toBe(false);
    expect(nextFilters.dateFrom).toBe('2026-05-01');
    expect(nextFilters.dateTo).toBe('2026-05-15');
  });

  it('preserves date range filter when due is hidden but start is visible', () => {
    const visible: ColumnKey[] = ['id', 'task', 'assignee', 'status', 'start'];
    const { nextFilters, changed } = reconcileFiltersWithVisibleColumns(baseFilters, visible);
    expect(changed).toBe(false);
    expect(nextFilters.dateFrom).toBe('2026-05-01');
    expect(nextFilters.dateTo).toBe('2026-05-15');
  });

  it('clears date range filter when BOTH start and due columns are hidden', () => {
    const visible: ColumnKey[] = ['id', 'task', 'assignee', 'status'];
    const { nextFilters, changed } = reconcileFiltersWithVisibleColumns(baseFilters, visible);
    expect(changed).toBe(true);
    expect(nextFilters.dateFrom).toBe('');
    expect(nextFilters.dateTo).toBe('');
    expect(nextFilters.assignee).toBe('Alice');
    expect(nextFilters.status).toBe('In Progress');
  });

  it('never clears search filter even if all optional columns are hidden', () => {
    const visible: ColumnKey[] = ['id', 'task'];
    const { nextFilters, changed } = reconcileFiltersWithVisibleColumns(baseFilters, visible);
    expect(changed).toBe(true);
    expect(nextFilters.search).toBe('manifold');
    expect(nextFilters.assignee).toBe('');
    expect(nextFilters.status).toBe('');
    expect(nextFilters.dateFrom).toBe('');
    expect(nextFilters.dateTo).toBe('');
    expect(nextFilters.showCompleted).toBe(false);
  });
});
