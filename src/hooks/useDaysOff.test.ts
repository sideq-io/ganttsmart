// @vitest-environment happy-dom
import { act, createElement, StrictMode } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { registerToastHandler } from '@/components/toastStore';
import type { DayOff } from '@/types';
import { useDaysOff } from './useDaysOff';

const mockDaysOff = vi.hoisted(() => ({
  list: vi.fn(),
  add: vi.fn(),
  remove: vi.fn(),
}));

vi.mock('@/backend', () => ({
  backend: {
    daysOff: mockDaysOff,
  },
}));

function makeEntry(overrides: Partial<DayOff> = {}): DayOff {
  return {
    id: 'd1',
    label: 'Thanksgiving',
    startDate: '2026-11-26',
    endDate: '2026-11-26',
    assigneeName: null,
    ...overrides,
  };
}

describe('useDaysOff', () => {
  let container: HTMLDivElement | null = null;
  let root: Root | null = null;
  let latest: ReturnType<typeof useDaysOff> | null = null;
  const toasts: Array<{ message: string; type: string }> = [];

  function Harness() {
    latest = useDaysOff();
    return null;
  }

  beforeEach(() => {
    vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
    toasts.length = 0;
    registerToastHandler((t) => toasts.push({ message: t.message, type: t.type }));
    container = document.createElement('div');
    document.body.appendChild(container);
    root = createRoot(container);
    latest = null;
    mockDaysOff.list.mockReset();
    mockDaysOff.add.mockReset();
    mockDaysOff.remove.mockReset();
  });

  afterEach(async () => {
    await act(async () => {
      await Promise.resolve();
      root?.unmount();
    });
    root = null;
    container?.remove();
    container = null;
    registerToastHandler(null);
    vi.unstubAllGlobals();
  });

  it('loads and sorts entries on mount and keeps reference identity on visibilitychange when unchanged', async () => {
    const e1 = makeEntry({ id: 'b', startDate: '2026-12-25', endDate: '2026-12-25', label: 'Christmas' });
    const e2 = makeEntry({ id: 'a', startDate: '2026-11-26', endDate: '2026-11-26', label: 'Thanksgiving' });
    mockDaysOff.list.mockResolvedValueOnce([e1, e2]);

    await act(async () => {
      await Promise.resolve();
      root?.render(createElement(Harness));
    });

    expect(latest?.loaded).toBe(true);
    expect(latest?.entries.map((e) => e.id)).toEqual(['a', 'b']);
    const initialRef = latest?.entries;

    // Tab becomes visible again with identical entries -> must keep the same entries reference
    mockDaysOff.list.mockResolvedValueOnce([{ ...e2 }, { ...e1 }]);
    Object.defineProperty(document, 'visibilityState', { value: 'visible', configurable: true });
    await act(async () => {
      await Promise.resolve();
      document.dispatchEvent(new Event('visibilitychange'));
    });

    expect(mockDaysOff.list).toHaveBeenCalledTimes(2);
    expect(latest?.entries).toBe(initialRef);

    // Tab becomes visible with a changed entry -> updates entries reference
    const e3 = makeEntry({ id: 'c', startDate: '2026-12-31', endDate: '2026-12-31', label: 'NYE' });
    mockDaysOff.list.mockResolvedValueOnce([e1, e2, e3]);
    await act(async () => {
      await Promise.resolve();
      document.dispatchEvent(new Event('visibilitychange'));
    });

    expect(latest?.entries).not.toBe(initialRef);
    expect(latest?.entries.map((e) => e.id)).toEqual(['a', 'b', 'c']);
  });

  it('snapshots removed item before setEntries so failed remove restores it even under StrictMode', async () => {
    const e1 = makeEntry({ id: 'd1', label: 'Holiday 1' });
    const e2 = makeEntry({ id: 'd2', startDate: '2026-12-25', endDate: '2026-12-25', label: 'Holiday 2' });
    mockDaysOff.list.mockResolvedValue([e1, e2]);
    mockDaysOff.remove.mockRejectedValueOnce(new Error('Network down'));

    await act(async () => {
      await Promise.resolve();
      root?.render(createElement(StrictMode, null, createElement(Harness)));
    });

    expect(latest?.entries.map((e) => e.id)).toEqual(['d1', 'd2']);

    await act(async () => {
      await latest?.remove('d1');
    });

    // Restored cleanly without duplicates and surfaced an error toast
    expect(latest?.entries.map((e) => e.id)).toEqual(['d1', 'd2']);
    expect(toasts).toEqual([{ message: 'Failed to remove entry: Network down', type: 'error' }]);
  });

  it('adds a new entry in sorted order and removes successfully without restoring', async () => {
    const e1 = makeEntry({ id: 'd1', startDate: '2026-11-26', endDate: '2026-11-26', label: 'Thanksgiving' });
    const added = makeEntry({ id: 'd0', startDate: '2026-07-04', endDate: '2026-07-04', label: 'July 4' });
    mockDaysOff.list.mockResolvedValueOnce([e1]);
    mockDaysOff.add.mockResolvedValueOnce(added);
    mockDaysOff.remove.mockResolvedValueOnce(undefined);

    await act(async () => {
      await Promise.resolve();
      root?.render(createElement(Harness));
    });

    await act(async () => {
      await latest?.add({ label: 'July 4', startDate: '2026-07-04', endDate: '2026-07-04', assigneeName: null });
    });

    expect(latest?.entries.map((e) => e.id)).toEqual(['d0', 'd1']);

    await act(async () => {
      await latest?.remove('d0');
    });

    expect(latest?.entries.map((e) => e.id)).toEqual(['d1']);
    expect(toasts).toEqual([]);
  });

  it('shows a load error toast at most once on repeated failures', async () => {
    mockDaysOff.list.mockRejectedValue(new Error('Offline'));

    await act(async () => {
      await Promise.resolve();
      root?.render(createElement(Harness));
    });

    expect(latest?.loaded).toBe(true);
    expect(toasts).toEqual([{ message: 'Failed to load days off: Offline', type: 'error' }]);

    Object.defineProperty(document, 'visibilityState', { value: 'visible', configurable: true });
    await act(async () => {
      await Promise.resolve();
      document.dispatchEvent(new Event('visibilitychange'));
    });

    expect(toasts).toHaveLength(1);
  });
});
