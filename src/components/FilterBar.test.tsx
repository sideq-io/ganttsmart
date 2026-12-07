// @vitest-environment happy-dom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import FilterBar from './FilterBar';
import type { Filters } from '@/types';

describe('FilterBar', () => {
  let container: HTMLDivElement | null = null;
  let root: Root | null = null;

  beforeEach(() => {
    vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
    container = document.createElement('div');
    document.body.appendChild(container);
    root = createRoot(container);
  });

  afterEach(async () => {
    await act(async () => {
      root?.unmount();
    });
    root = null;
    container?.remove();
    container = null;
    vi.unstubAllGlobals();
  });

  const baseFilters: Filters = {
    search: '',
    assignee: '',
    status: '',
    dateFrom: '',
    dateTo: '',
    showCompleted: true,
  };

  it('renders search input without mobile Filter drawer or Plan vs Actual button', async () => {
    await act(async () => {
      root?.render(<FilterBar filters={baseFilters} onFiltersChange={vi.fn()} />);
    });

    expect(container?.querySelector('input[placeholder="Search tasks…"]')).not.toBeNull();
    const buttons = Array.from(container?.querySelectorAll('button') ?? []);
    expect(buttons.find((b) => b.textContent?.trim() === 'Filter')).toBeUndefined();
    expect(buttons.find((b) => b.textContent?.includes('Plan vs Actual'))).toBeUndefined();
  });

  it('renders compact Completed toggle when status column is hidden', async () => {
    const onFiltersChange = vi.fn();

    await act(async () => {
      root?.render(<FilterBar filters={baseFilters} onFiltersChange={onFiltersChange} statusColumnHidden={true} />);
    });

    const completedBtn = Array.from(container?.querySelectorAll('button') ?? []).find(
      (b) => b.textContent?.trim() === 'Completed',
    );
    expect(completedBtn).toBeDefined();

    await act(async () => {
      completedBtn?.dispatchEvent(new MouseEvent('click', { bubbles: true }));
    });

    expect(onFiltersChange).toHaveBeenCalledWith({
      ...baseFilters,
      showCompleted: false,
    });
  });

  it('renders active filter chips and resets all filters on Clear all', async () => {
    const onFiltersChange = vi.fn();
    const activeFilters: Filters = {
      search: 'test',
      assignee: 'Alice',
      status: 'Done',
      dateFrom: '2026-05-01',
      dateTo: '2026-05-15',
      showCompleted: false,
    };

    await act(async () => {
      root?.render(<FilterBar filters={activeFilters} onFiltersChange={onFiltersChange} />);
    });

    expect(container?.textContent).toContain('"test"');
    expect(container?.textContent).toContain('Alice');
    expect(container?.textContent).toContain('Done');
    expect(container?.textContent).toContain('2026-05-01 → 2026-05-15');
    expect(container?.textContent).toContain('Completed hidden');

    const clearAllBtn = Array.from(container?.querySelectorAll('button') ?? []).find(
      (b) => b.textContent?.trim() === 'Clear all',
    );
    expect(clearAllBtn).toBeDefined();

    await act(async () => {
      clearAllBtn?.dispatchEvent(new MouseEvent('click', { bubbles: true }));
    });

    expect(onFiltersChange).toHaveBeenCalledWith({
      search: '',
      assignee: '',
      status: '',
      dateFrom: '',
      dateTo: '',
      showCompleted: true,
    });
  });

  it('opens the Legend popover when showLegendButton is enabled', async () => {
    await act(async () => {
      root?.render(<FilterBar filters={baseFilters} onFiltersChange={vi.fn()} showLegendButton={true} />);
    });

    const legendBtn = container?.querySelector('[data-testid="legend-button"]') as HTMLButtonElement | null;
    expect(legendBtn).not.toBeNull();

    await act(async () => {
      legendBtn?.dispatchEvent(new MouseEvent('click', { bubbles: true }));
    });

    const dialog = document.querySelector('[role="dialog"][aria-label="Chart legend"]');
    expect(dialog).not.toBeNull();
    expect(dialog?.textContent).toContain('Schedule states');
    expect(dialog?.textContent).toContain('Dependencies');
    expect(dialog?.textContent).toContain('Milestone');
  });

  it('uses custom searchPlaceholder when provided', async () => {
    await act(async () => {
      root?.render(
        <FilterBar
          filters={baseFilters}
          onFiltersChange={vi.fn()}
          searchPlaceholder="Search initiatives, projects & issues…"
        />,
      );
    });

    expect(container?.querySelector('input[placeholder="Search initiatives, projects & issues…"]')).not.toBeNull();
    expect(container?.querySelector('input[placeholder="Search tasks…"]')).toBeNull();
  });

  it('renders and triggers the Load all projects button when search/filter is active and unloaded projects exist', async () => {
    const onLoadAllProjects = vi.fn();

    await act(async () => {
      root?.render(
        <FilterBar
          filters={{ ...baseFilters, search: '   ', showCompleted: false }}
          onFiltersChange={vi.fn()}
          unloadedProjectCount={4}
          onLoadAllProjects={onLoadAllProjects}
        />,
      );
    });
    expect(container?.querySelector('[data-testid="load-all-projects-btn"]')).toBeNull();

    await act(async () => {
      root?.render(
        <FilterBar
          filters={{ ...baseFilters, search: 'auth' }}
          onFiltersChange={vi.fn()}
          unloadedProjectCount={4}
          onLoadAllProjects={onLoadAllProjects}
        />,
      );
    });

    const btn = container?.querySelector('[data-testid="load-all-projects-btn"]') as HTMLButtonElement | null;
    expect(btn).not.toBeNull();
    expect(btn?.textContent).toBe('Load all 4 projects to search issues');
    expect(btn?.disabled).toBe(false);

    await act(async () => {
      btn?.dispatchEvent(new MouseEvent('click', { bubbles: true }));
    });
    expect(onLoadAllProjects).toHaveBeenCalledTimes(1);

    await act(async () => {
      root?.render(
        <FilterBar
          filters={{ ...baseFilters, assignee: 'Alice' }}
          onFiltersChange={vi.fn()}
          unloadedProjectCount={4}
          loadingAllProjects={true}
          onLoadAllProjects={onLoadAllProjects}
        />,
      );
    });

    const loadingBtn = container?.querySelector('[data-testid="load-all-projects-btn"]') as HTMLButtonElement | null;
    expect(loadingBtn).not.toBeNull();
    expect(loadingBtn?.textContent).toBe('Loading projects…');
    expect(loadingBtn?.disabled).toBe(true);

    await act(async () => {
      root?.render(
        <FilterBar
          filters={{ ...baseFilters, status: 'Done' }}
          onFiltersChange={vi.fn()}
          unloadedProjectCount={0}
          onLoadAllProjects={onLoadAllProjects}
        />,
      );
    });
    expect(container?.querySelector('[data-testid="load-all-projects-btn"]')).toBeNull();
  });
});
