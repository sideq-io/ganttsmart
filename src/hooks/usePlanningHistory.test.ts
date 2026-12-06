// @vitest-environment happy-dom
import { act, createElement } from 'react';
import { createRoot } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Task } from '@/types';
import { usePlanningHistory } from './usePlanningHistory';

const historyMocks = vi.hoisted(() => ({
  loadBaselines: vi.fn(),
  addBaselines: vi.fn(),
  logChange: vi.fn(),
}));

vi.mock('@/backend', () => ({
  backend: {
    history: {
      loadBaselines: historyMocks.loadBaselines,
      addBaselines: historyMocks.addBaselines,
      logChange: historyMocks.logChange,
    },
  },
}));

function makeTask(id: string, projectId: string, overrides: Partial<Task> = {}): Task {
  return {
    id,
    uuid: `u-${id}`,
    title: id,
    description: '',
    startDate: '2026-03-01',
    due: '2026-03-10',
    priorityVal: 2,
    priority: 'High',
    status: 'Todo',
    statusType: 'unstarted',
    assignee: 'Alice',
    url: '',
    teamId: 't-1',
    projectId,
    blocks: [],
    blockedBy: [],
    progress: 0,
    totalChildren: 0,
    completedChildren: 0,
    ...overrides,
  };
}

const activeUnmounts: Array<() => Promise<void>> = [];

async function renderHistoryHook(initialIds: string | string[]) {
  const result = { current: undefined as unknown as ReturnType<typeof usePlanningHistory> };
  const container = document.createElement('div');
  const root = createRoot(container);
  let currentIds = initialIds;

  function Component({ ids }: { ids: string | string[] }) {
    result.current = usePlanningHistory(ids);
    return null;
  }

  await act(async () => {
    root.render(createElement(Component, { ids: currentIds }));
  });

  activeUnmounts.push(async () => {
    await act(async () => {
      root.unmount();
    });
  });

  return {
    result,
    rerender: async (nextIds: string | string[]) => {
      currentIds = nextIds;
      await act(async () => {
        root.render(createElement(Component, { ids: currentIds }));
      });
    },
  };
}

describe('usePlanningHistory', () => {
  beforeEach(() => {
    (globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
    vi.clearAllMocks();
    historyMocks.loadBaselines.mockResolvedValue([]);
    historyMocks.addBaselines.mockResolvedValue(undefined);
    historyMocks.logChange.mockResolvedValue(undefined);
  });

  afterEach(async () => {
    await Promise.all(activeUnmounts.map((u) => u()));
    activeUnmounts.length = 0;
  });

  it('loads baselines only for projects with loaded tasks instead of all 60 member projects upfront', async () => {
    const sixtyIds = Array.from({ length: 60 }, (_, i) => `proj-${i + 1}`);
    const { result } = await renderHistoryHook(sixtyIds);

    expect(historyMocks.loadBaselines).not.toHaveBeenCalled();

    await act(async () => {
      await result.current.syncBaselines([makeTask('P1-1', 'proj-1')]);
    });

    expect(historyMocks.loadBaselines).toHaveBeenCalledTimes(1);
    expect(historyMocks.loadBaselines).toHaveBeenCalledWith('proj-1');
    expect(historyMocks.addBaselines).toHaveBeenCalledWith('proj-1', [
      { issue_id: 'P1-1', planned_start: '2026-03-01', planned_due: '2026-03-10' },
    ]);
    expect(result.current.baselines.has('P1-1')).toBe(true);
  });

  it('merges overlapping syncBaselines calls without clobbering baselines from concurrent projects', async () => {
    const { result } = await renderHistoryHook(['proj-1', 'proj-2']);

    let resolveAdd1!: () => void;
    let resolveAdd2!: () => void;
    historyMocks.addBaselines
      .mockImplementationOnce(
        () =>
          new Promise<void>((resolve) => {
            resolveAdd1 = resolve;
          }),
      )
      .mockImplementationOnce(
        () =>
          new Promise<void>((resolve) => {
            resolveAdd2 = resolve;
          }),
      );

    let p1!: Promise<void>;
    let p2!: Promise<void>;
    await act(async () => {
      p1 = result.current.syncBaselines([makeTask('A-1', 'proj-1')]);
      p2 = result.current.syncBaselines([makeTask('B-1', 'proj-2')]);
      await new Promise((r) => setTimeout(r, 0));
    });

    await act(async () => {
      resolveAdd1();
      await p1;
    });
    expect(result.current.baselines.has('A-1')).toBe(true);

    await act(async () => {
      resolveAdd2();
      await p2;
    });
    // Both baselines must be present (second completion must not overwrite first)
    expect(result.current.baselines.has('A-1')).toBe(true);
    expect(result.current.baselines.has('B-1')).toBe(true);
  });

  it('isolates failed loadBaselines / addBaselines per project and retries on the next sync', async () => {
    const { result } = await renderHistoryHook(['proj-1', 'proj-2']);

    historyMocks.loadBaselines
      .mockRejectedValueOnce(new Error('DB timeout'))
      .mockResolvedValueOnce([
        { issue_id: 'B-1', planned_start: '2026-02-01', planned_due: '2026-02-15', first_seen_at: '2026-02-01' },
      ]);

    await act(async () => {
      await result.current.syncBaselines([makeTask('A-1', 'proj-1'), makeTask('B-1', 'proj-2')]);
    });

    // proj-2 succeeded even though proj-1 failed
    expect(result.current.baselines.get('B-1')?.planned_due).toBe('2026-02-15');
    expect(result.current.baselines.has('A-1')).toBe(false);

    // Retry proj-1 load succeeds, then simulate addBaselines failure -> must not mark proj-1 synced
    historyMocks.loadBaselines.mockResolvedValueOnce([]);
    historyMocks.addBaselines.mockRejectedValueOnce(new Error('Write error'));
    await act(async () => {
      await result.current.syncBaselines([makeTask('A-1', 'proj-1')]);
    });
    expect(result.current.baselines.has('A-1')).toBe(false);

    // Second sync retries addBaselines without re-loading loadBaselines
    historyMocks.addBaselines.mockResolvedValueOnce(undefined);
    await act(async () => {
      await result.current.syncBaselines([makeTask('A-1', 'proj-1')]);
    });
    expect(result.current.baselines.has('A-1')).toBe(true);
  });
});
