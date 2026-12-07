// @vitest-environment happy-dom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import ColumnFilterPopover from './ColumnFilterPopover';
import type { Filters } from '@/types';

describe('ColumnFilterPopover', () => {
  let container: HTMLDivElement | null = null;
  let root: Root | null = null;
  let anchorEl: HTMLButtonElement | null = null;

  beforeEach(() => {
    vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
    container = document.createElement('div');
    document.body.appendChild(container);
    anchorEl = document.createElement('button');
    document.body.appendChild(anchorEl);
    root = createRoot(container);
  });

  afterEach(async () => {
    await act(async () => {
      await Promise.resolve();
      root?.unmount();
    });
    root = null;
    container?.remove();
    container = null;
    anchorEl?.remove();
    anchorEl = null;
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

  it('renders Assignee filter popover and selects an assignee', async () => {
    const onFiltersChange = vi.fn();
    const onClose = vi.fn();

    await act(async () => {
      await Promise.resolve();
      root?.render(
        <ColumnFilterPopover
          columnKey="assignee"
          anchorRef={{ current: anchorEl }}
          onClose={onClose}
          filters={baseFilters}
          onFiltersChange={onFiltersChange}
          assignees={['Alice Smith', 'Bob Jones']}
          statuses={[]}
        />,
      );
    });

    const popover = document.querySelector('[data-popover="filter-assignee"]');
    expect(popover).not.toBeNull();
    expect(popover?.textContent).toContain('Alice Smith');
    expect(popover?.textContent).toContain('Bob Jones');

    const bobButton = Array.from(popover?.querySelectorAll('button[role="option"]') ?? []).find((b) =>
      b.textContent.includes('Bob Jones'),
    );
    expect(bobButton).toBeDefined();

    await act(async () => {
      await Promise.resolve();
      bobButton?.dispatchEvent(new MouseEvent('click', { bubbles: true }));
    });

    expect(onFiltersChange).toHaveBeenCalledWith({
      ...baseFilters,
      assignee: 'Bob Jones',
    });
    expect(onClose).toHaveBeenCalled();
  });

  it('clears active assignee filter when Clear is clicked', async () => {
    const onFiltersChange = vi.fn();
    const onClose = vi.fn();

    await act(async () => {
      await Promise.resolve();
      root?.render(
        <ColumnFilterPopover
          columnKey="assignee"
          anchorRef={{ current: anchorEl }}
          onClose={onClose}
          filters={{ ...baseFilters, assignee: 'Alice Smith' }}
          onFiltersChange={onFiltersChange}
          assignees={['Alice Smith', 'Bob Jones']}
          statuses={[]}
        />,
      );
    });

    const clearBtn = Array.from(document.querySelectorAll('button')).find((b) => b.textContent.trim() === 'Clear');
    expect(clearBtn).toBeDefined();

    await act(async () => {
      await Promise.resolve();
      clearBtn?.dispatchEvent(new MouseEvent('click', { bubbles: true }));
    });

    expect(onFiltersChange).toHaveBeenCalledWith({
      ...baseFilters,
      assignee: '',
    });
    expect(onClose).toHaveBeenCalled();
  });

  it('renders Status filter popover, selects status, and toggles Completed', async () => {
    const onFiltersChange = vi.fn();
    const onClose = vi.fn();

    await act(async () => {
      await Promise.resolve();
      root?.render(
        <ColumnFilterPopover
          columnKey="status"
          anchorRef={{ current: anchorEl }}
          onClose={onClose}
          filters={baseFilters}
          onFiltersChange={onFiltersChange}
          assignees={[]}
          statuses={['In Progress', 'Done', 'Backlog']}
        />,
      );
    });

    const popover = document.querySelector('[data-popover="filter-status"]');
    expect(popover).not.toBeNull();
    expect(popover?.textContent).toContain('In Progress');
    expect(popover?.textContent).toContain('Completed tasks');

    // Select Done
    const doneOption = Array.from(popover?.querySelectorAll('button[role="option"]') ?? []).find((b) =>
      b.textContent.includes('Done'),
    );
    await act(async () => {
      await Promise.resolve();
      doneOption?.dispatchEvent(new MouseEvent('click', { bubbles: true }));
    });

    expect(onFiltersChange).toHaveBeenCalledWith({
      ...baseFilters,
      status: 'Done',
    });

    // Toggle completed
    const completedBtn = Array.from(popover?.querySelectorAll('button') ?? []).find((b) =>
      b.textContent.includes('Completed tasks'),
    );
    await act(async () => {
      await Promise.resolve();
      completedBtn?.dispatchEvent(new MouseEvent('click', { bubbles: true }));
    });

    expect(onFiltersChange).toHaveBeenCalledWith({
      ...baseFilters,
      showCompleted: false,
    });
  });

  it('resolves custom status names with statusTypeByStatus map', async () => {
    const onFiltersChange = vi.fn();
    const onClose = vi.fn();

    await act(async () => {
      await Promise.resolve();
      root?.render(
        <ColumnFilterPopover
          columnKey="status"
          anchorRef={{ current: anchorEl }}
          onClose={onClose}
          filters={baseFilters}
          onFiltersChange={onFiltersChange}
          assignees={[]}
          statuses={['QA Ready']}
          statusTypeByStatus={new Map([['QA Ready', 'started']])}
        />,
      );
    });

    const popover = document.querySelector('[data-popover="filter-status"]');
    expect(popover?.textContent).toContain('QA Ready');
    // Started icon renders a path (the filled half-circle)
    const qaOption = Array.from(popover?.querySelectorAll('button[role="option"]') ?? []).find((b) =>
      b.textContent.includes('QA Ready'),
    );
    expect(qaOption?.querySelector('path')).not.toBeNull();
  });

  it('renders Date Range filter popover and clears active range', async () => {
    const onFiltersChange = vi.fn();
    const onClose = vi.fn();

    await act(async () => {
      await Promise.resolve();
      root?.render(
        <ColumnFilterPopover
          columnKey="due"
          anchorRef={{ current: anchorEl }}
          onClose={onClose}
          filters={{ ...baseFilters, dateFrom: '2026-05-01', dateTo: '2026-05-15' }}
          onFiltersChange={onFiltersChange}
          assignees={[]}
          statuses={[]}
        />,
      );
    });

    const popover = document.querySelector('[data-popover="date-range"]');
    expect(popover).not.toBeNull();
    expect(popover?.textContent).toContain('Date range');

    const clearBtn = Array.from(popover?.querySelectorAll('button') ?? []).find(
      (b) => b.textContent.trim() === 'Clear',
    );
    expect(clearBtn).toBeDefined();

    await act(async () => {
      await Promise.resolve();
      clearBtn?.dispatchEvent(new MouseEvent('click', { bubbles: true }));
    });

    expect(onFiltersChange).toHaveBeenCalledWith({
      ...baseFilters,
      dateFrom: '',
      dateTo: '',
    });
    expect(onClose).toHaveBeenCalled();
  });

  it('disables Apply button in Date Range popover until both from and to dates are selected', async () => {
    await act(async () => {
      await Promise.resolve();
      root?.render(
        <ColumnFilterPopover
          columnKey="due"
          anchorRef={{ current: anchorEl }}
          onClose={vi.fn()}
          filters={baseFilters}
          onFiltersChange={vi.fn()}
          assignees={[]}
          statuses={[]}
        />,
      );
    });

    const popover = document.querySelector('[data-popover="date-range"]');
    const applyBtn = Array.from(popover?.querySelectorAll('button') ?? []).find(
      (b) => b.textContent.trim() === 'Apply',
    );
    expect(applyBtn).toBeDefined();
    expect(applyBtn?.hasAttribute('disabled')).toBe(true);
  });

  it('closes Assignee filter popover on Escape with restoreFocus true', async () => {
    const onClose = vi.fn();

    await act(async () => {
      await Promise.resolve();
      root?.render(
        <ColumnFilterPopover
          columnKey="assignee"
          anchorRef={{ current: anchorEl }}
          onClose={onClose}
          filters={baseFilters}
          onFiltersChange={vi.fn()}
          assignees={['Alice Smith']}
          statuses={[]}
        />,
      );
    });

    await act(async () => {
      await Promise.resolve();
      window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
    });

    expect(onClose).toHaveBeenCalledWith(true);
  });

  it('closes Status filter popover on Escape with restoreFocus true', async () => {
    const onClose = vi.fn();

    await act(async () => {
      await Promise.resolve();
      root?.render(
        <ColumnFilterPopover
          columnKey="status"
          anchorRef={{ current: anchorEl }}
          onClose={onClose}
          filters={baseFilters}
          onFiltersChange={vi.fn()}
          assignees={[]}
          statuses={['In Progress']}
        />,
      );
    });

    await act(async () => {
      await Promise.resolve();
      window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
    });

    expect(onClose).toHaveBeenCalledWith(true);
  });

  it('supports ArrowUp, ArrowDown, and Enter keyboard selection in Assignee listbox', async () => {
    const onFiltersChange = vi.fn();
    const onClose = vi.fn();

    await act(async () => {
      await Promise.resolve();
      root?.render(
        <ColumnFilterPopover
          columnKey="assignee"
          anchorRef={{ current: anchorEl }}
          onClose={onClose}
          filters={baseFilters}
          onFiltersChange={onFiltersChange}
          assignees={['Alice Smith', 'Bob Jones']}
          statuses={[]}
        />,
      );
    });

    const listbox = document.querySelector<HTMLElement>('[data-popover="filter-assignee"] [role="listbox"]');
    expect(listbox).not.toBeNull();
    if (!listbox) return;
    const options = Array.from(listbox.querySelectorAll<HTMLButtonElement>('button[role="option"]'));
    expect(document.activeElement).toBe(options[0]); // All assignees

    await act(async () => {
      await Promise.resolve();
      document.activeElement?.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowDown', bubbles: true }));
    });
    expect(document.activeElement).toBe(options[1]); // Alice Smith

    await act(async () => {
      await Promise.resolve();
      document.activeElement?.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowDown', bubbles: true }));
    });
    expect(document.activeElement).toBe(options[2]); // Bob Jones

    await act(async () => {
      await Promise.resolve();
      document.activeElement?.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowUp', bubbles: true }));
    });
    expect(document.activeElement).toBe(options[1]); // Alice Smith

    await act(async () => {
      await Promise.resolve();
      document.activeElement?.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));
    });
    expect(onFiltersChange).toHaveBeenCalledWith({
      ...baseFilters,
      assignee: 'Alice Smith',
    });
    expect(onClose).toHaveBeenCalledWith(true);
  });

  it('supports ArrowDown from Assignee search input and ArrowUp/Enter in Status listbox', async () => {
    const onFiltersChange = vi.fn();
    const onClose = vi.fn();

    await act(async () => {
      await Promise.resolve();
      root?.render(
        <ColumnFilterPopover
          columnKey="assignee"
          anchorRef={{ current: anchorEl }}
          onClose={onClose}
          filters={baseFilters}
          onFiltersChange={onFiltersChange}
          assignees={['A', 'B', 'C', 'D', 'E', 'F']}
          statuses={[]}
        />,
      );
    });

    const searchInput = document.querySelector<HTMLInputElement>('input[aria-label="Search assignees"]');
    expect(searchInput).not.toBeNull();
    expect(document.activeElement).toBe(searchInput);

    await act(async () => {
      await Promise.resolve();
      searchInput?.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowDown', bubbles: true }));
    });
    const assigneeOpts = Array.from(
      document.querySelectorAll<HTMLButtonElement>('[data-popover="filter-assignee"] button[role="option"]'),
    );
    expect(document.activeElement).toBe(assigneeOpts[0]);

    // Status listbox ArrowDown + Enter
    await act(async () => {
      await Promise.resolve();
      root?.render(
        <ColumnFilterPopover
          columnKey="status"
          anchorRef={{ current: anchorEl }}
          onClose={onClose}
          filters={baseFilters}
          onFiltersChange={onFiltersChange}
          assignees={[]}
          statuses={['In Progress', 'Done']}
        />,
      );
    });

    const statusOpts = Array.from(
      document.querySelectorAll<HTMLButtonElement>('[data-popover="filter-status"] button[role="option"]'),
    );
    expect(document.activeElement).toBe(statusOpts[0]);

    await act(async () => {
      await Promise.resolve();
      document.activeElement?.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowDown', bubbles: true }));
    });
    expect(document.activeElement).toBe(statusOpts[1]);

    await act(async () => {
      await Promise.resolve();
      document.activeElement?.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));
    });
    expect(onFiltersChange).toHaveBeenCalledWith({
      ...baseFilters,
      status: 'In Progress',
    });
  });

  it('initializes DayPicker defaultMonth from active range, shows year when multi-year, supports open-ended ranges, and labels Clear', async () => {
    const onFiltersChange = vi.fn();
    const onClose = vi.fn();

    // Multi-year active range starting in August 2025
    await act(async () => {
      await Promise.resolve();
      root?.render(
        <ColumnFilterPopover
          columnKey="due"
          anchorRef={{ current: anchorEl }}
          onClose={onClose}
          filters={{ ...baseFilters, dateFrom: '2025-08-10', dateTo: '2026-01-15' }}
          onFiltersChange={onFiltersChange}
          assignees={[]}
          statuses={[]}
        />,
      );
    });

    const popover = document.querySelector('[data-popover="date-range"]');
    expect(popover).not.toBeNull();
    expect(popover?.textContent).toContain('August 2025');
    expect(popover?.textContent).toContain('Aug 10, 2025 – Jan 15, 2026');
    const clearBtn = popover?.querySelector('button[aria-label="Clear date range filter"]');
    expect(clearBtn).not.toBeNull();

    // Open-ended from-only range can be applied
    await act(async () => {
      await Promise.resolve();
      root?.render(
        <ColumnFilterPopover
          key="open-from"
          columnKey="start"
          anchorRef={{ current: anchorEl }}
          onClose={onClose}
          filters={{ ...baseFilters, dateFrom: '2026-09-01', dateTo: '' }}
          onFiltersChange={onFiltersChange}
          assignees={[]}
          statuses={[]}
        />,
      );
    });

    const fromPopover = document.querySelector('[data-popover="date-range"]');
    expect(fromPopover).not.toBeNull();
    expect(fromPopover?.textContent).toContain('September 2026');
    expect(fromPopover?.textContent).toContain('From Sep 1');
    const applyFromBtn = Array.from(fromPopover?.querySelectorAll('button') ?? []).find(
      (b) => b.textContent.trim() === 'Apply',
    );
    expect(applyFromBtn).toBeDefined();
    expect(applyFromBtn?.disabled).toBe(false);
    await act(async () => {
      await Promise.resolve();
      applyFromBtn?.click();
    });
    expect(onFiltersChange).toHaveBeenCalledWith({
      ...baseFilters,
      dateFrom: '2026-09-01',
      dateTo: '',
    });

    // Open-ended to-only range can be applied
    await act(async () => {
      await Promise.resolve();
      root?.render(
        <ColumnFilterPopover
          key="open-to"
          columnKey="due"
          anchorRef={{ current: anchorEl }}
          onClose={onClose}
          filters={{ ...baseFilters, dateFrom: '', dateTo: '2026-10-20' }}
          onFiltersChange={onFiltersChange}
          assignees={[]}
          statuses={[]}
        />,
      );
    });

    const toPopover = document.querySelector('[data-popover="date-range"]');
    expect(toPopover).not.toBeNull();
    expect(toPopover?.textContent).toContain('October 2026');
    expect(toPopover?.textContent).toContain('Until Oct 20');
    const applyToBtn = Array.from(toPopover?.querySelectorAll('button') ?? []).find(
      (b) => b.textContent.trim() === 'Apply',
    );
    expect(applyToBtn).toBeDefined();
    expect(applyToBtn?.disabled).toBe(false);
    await act(async () => {
      await Promise.resolve();
      applyToBtn?.click();
    });
    expect(onFiltersChange).toHaveBeenCalledWith({
      ...baseFilters,
      dateFrom: '',
      dateTo: '2026-10-20',
    });
  });
});
