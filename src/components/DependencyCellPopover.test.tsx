// @vitest-environment happy-dom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import DependencyCellPopover from './DependencyCellPopover';
import type { Task } from '@/types';

function makeTask(overrides: Partial<Task> & Pick<Task, 'id'>): Task {
  return {
    uuid: `uuid-${overrides.id}`,
    title: `Task ${overrides.id}`,
    description: '',
    due: '2026-06-15',
    startDate: '2026-06-10',
    priorityVal: 3,
    priority: 'Medium',
    status: 'Todo',
    statusType: 'unstarted',
    assignee: 'Alice',
    url: `https://linear.app/issue/${overrides.id}`,
    teamId: 'team-1',
    blocks: [],
    blockedBy: [],
    progress: 0,
    totalChildren: 0,
    completedChildren: 0,
    ...overrides,
  };
}

function setInputValue(input: HTMLInputElement, value: string) {
  Reflect.set(HTMLInputElement.prototype, 'value', value, input);
  input.dispatchEvent(new Event('input', { bubbles: true }));
}

describe('DependencyCellPopover', () => {
  let container: HTMLDivElement | null = null;
  let root: Root | null = null;
  let anchorEl: HTMLButtonElement | null = null;
  let originalScrollIntoViewDesc: PropertyDescriptor | undefined;

  beforeEach(() => {
    vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
    originalScrollIntoViewDesc = Object.getOwnPropertyDescriptor(HTMLElement.prototype, 'scrollIntoView');
    HTMLElement.prototype.scrollIntoView = vi.fn();
    container = document.createElement('div');
    document.body.appendChild(container);
    anchorEl = document.createElement('button');
    anchorEl.type = 'button';
    anchorEl.textContent = 'Deps';
    anchorEl.getBoundingClientRect = () =>
      ({ top: 100, left: 100, bottom: 124, right: 160, width: 60, height: 24 }) as DOMRect;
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
    if (originalScrollIntoViewDesc) {
      Object.defineProperty(HTMLElement.prototype, 'scrollIntoView', originalScrollIntoViewDesc);
    }
    vi.unstubAllGlobals();
  });

  it('renders current chips with violation styling and calls onRemoveRelation with correct (source, target) order', async () => {
    const onRemoveRelation = vi.fn().mockResolvedValue(undefined);
    const task = makeTask({ id: 'ENG-10', blockedBy: ['ENG-1', 'ENG-2'], blocks: ['ENG-20'] });
    const t1 = makeTask({ id: 'ENG-1', title: 'Setup DB', blocks: ['ENG-10'] });
    const t2 = makeTask({ id: 'ENG-2', title: 'Auth API', blocks: ['ENG-10'] });
    const t20 = makeTask({ id: 'ENG-20', title: 'UI Polish', blockedBy: ['ENG-10'] });
    const allKnownTasks = [task, t1, t2, t20];

    await act(async () => {
      await Promise.resolve();
      root?.render(
        <DependencyCellPopover
          task={task}
          direction="blockedBy"
          anchorRef={{ current: anchorEl }}
          allKnownTasks={allKnownTasks}
          depViolation={['ENG-2']}
          onAddIdentifiers={vi.fn().mockResolvedValue({ added: [], failed: [] })}
          onRemoveRelation={onRemoveRelation}
          onClose={vi.fn()}
        />,
      );
    });

    const removeBtn1 = document.querySelector<HTMLButtonElement>('[data-remove-dep="ENG-1"]');
    const removeBtn2 = document.querySelector<HTMLButtonElement>('[data-remove-dep="ENG-2"]');
    expect(removeBtn1).not.toBeNull();
    expect(removeBtn2).not.toBeNull();

    const chip1 = removeBtn1?.parentElement;
    const chip2 = removeBtn2?.parentElement;
    expect(chip1?.getAttribute('title')).toBe('ENG-1 · Setup DB');
    expect(chip1?.className).not.toContain('text-high');
    expect(chip2?.getAttribute('title')).toBe('ENG-2 · Auth API');
    expect(chip2?.className).toContain('text-high');

    await act(async () => {
      await Promise.resolve();
      removeBtn2?.click();
    });
    expect(onRemoveRelation).toHaveBeenCalledWith('ENG-2', 'ENG-10');

    // Now render with direction="blocks"
    onRemoveRelation.mockClear();
    await act(async () => {
      await Promise.resolve();
      root?.render(
        <DependencyCellPopover
          task={task}
          direction="blocks"
          anchorRef={{ current: anchorEl }}
          allKnownTasks={allKnownTasks}
          onAddIdentifiers={vi.fn().mockResolvedValue({ added: [], failed: [] })}
          onRemoveRelation={onRemoveRelation}
          onClose={vi.fn()}
        />,
      );
    });

    const removeBtn20 = document.querySelector<HTMLButtonElement>('[data-remove-dep="ENG-20"]');
    expect(removeBtn20).not.toBeNull();
    await act(async () => {
      await Promise.resolve();
      removeBtn20?.click();
    });
    expect(onRemoveRelation).toHaveBeenCalledWith('ENG-10', 'ENG-20');
  });

  it('excludes self, already-linked, and transitive cycle-creating tasks, and shows empty state message when no candidates exist', async () => {
    // Chain: ENG-1 -> ENG-2 -> ENG-3 (ENG-1 blocks ENG-2, ENG-2 blocks ENG-3)
    // Editing ENG-1's blockedBy: self (ENG-1), downstream (ENG-2, ENG-3) are all cycle-forbidden.
    // ENG-4 is already linked in blockedBy.
    // ENG-5 is the only valid candidate.
    const t1 = makeTask({ id: 'ENG-1', blockedBy: ['ENG-4'], blocks: ['ENG-2'] });
    const t2 = makeTask({ id: 'ENG-2', blockedBy: ['ENG-1'], blocks: ['ENG-3'] });
    const t3 = makeTask({ id: 'ENG-3', blockedBy: ['ENG-2'] });
    const t4 = makeTask({ id: 'ENG-4', blocks: ['ENG-1'] });
    const t5 = makeTask({ id: 'ENG-5', title: 'Independent task' });

    await act(async () => {
      await Promise.resolve();
      root?.render(
        <DependencyCellPopover
          task={t1}
          direction="blockedBy"
          anchorRef={{ current: anchorEl }}
          allKnownTasks={[t1, t2, t3, t4, t5]}
          onAddIdentifiers={vi.fn().mockResolvedValue({ added: [], failed: [] })}
          onRemoveRelation={vi.fn().mockResolvedValue(undefined)}
          onClose={vi.fn()}
        />,
      );
    });

    const options = Array.from(document.querySelectorAll('[role="option"]'));
    expect(options).toHaveLength(1);
    expect(options[0]?.textContent).toContain('ENG-5');
    expect(options[0]?.textContent).toContain('Independent task');

    // Now remove ENG-5 so there are zero loaded candidates
    await act(async () => {
      await Promise.resolve();
      root?.render(
        <DependencyCellPopover
          task={t1}
          direction="blockedBy"
          anchorRef={{ current: anchorEl }}
          allKnownTasks={[t1, t2, t3, t4]}
          onAddIdentifiers={vi.fn().mockResolvedValue({ added: [], failed: [] })}
          onRemoveRelation={vi.fn().mockResolvedValue(undefined)}
          onClose={vi.fn()}
        />,
      );
    });

    expect(document.querySelectorAll('[role="option"]')).toHaveLength(0);
    const listbox = document.querySelector('[role="listbox"]');
    expect(listbox?.textContent).toContain('Type any Linear ID (e.g. ENG-42) to link across projects');
  });

  it('supports keyboard navigation (ArrowDown, Home, End, Enter), Backspace on empty input, and Escape restoring focus', async () => {
    const onAddIdentifiers = vi.fn().mockResolvedValue({ added: ['ENG-3'], failed: [] });
    const onRemoveRelation = vi.fn().mockResolvedValue(undefined);
    const onClose = vi.fn();

    anchorEl?.focus();
    expect(document.activeElement).toBe(anchorEl);

    const task = makeTask({ id: 'ENG-1', blockedBy: ['ENG-9', 'ENG-10'] });
    const c1 = makeTask({ id: 'ENG-2', title: 'First candidate' });
    const c2 = makeTask({ id: 'ENG-3', title: 'Second candidate' });
    const c3 = makeTask({ id: 'ENG-4', title: 'Third candidate' });

    await act(async () => {
      await Promise.resolve();
      root?.render(
        <DependencyCellPopover
          task={task}
          direction="blockedBy"
          anchorRef={{ current: anchorEl }}
          allKnownTasks={[task, c1, c2, c3]}
          onAddIdentifiers={onAddIdentifiers}
          onRemoveRelation={onRemoveRelation}
          onClose={onClose}
        />,
      );
    });

    const input = document.querySelector<HTMLInputElement>('input[role="combobox"]');
    expect(input).not.toBeNull();
    if (!input) return;
    expect(document.activeElement).toBe(input);

    // Initially index 0 is highlighted
    let opts = document.querySelectorAll('[role="option"]');
    expect(opts[0]?.getAttribute('aria-selected')).toBe('true');

    // End -> highlights last (ENG-4)
    await act(async () => {
      await Promise.resolve();
      input.dispatchEvent(new KeyboardEvent('keydown', { key: 'End', bubbles: true }));
    });
    opts = document.querySelectorAll('[role="option"]');
    expect(opts[2]?.getAttribute('aria-selected')).toBe('true');

    // Home -> highlights first (ENG-2)
    await act(async () => {
      await Promise.resolve();
      input.dispatchEvent(new KeyboardEvent('keydown', { key: 'Home', bubbles: true }));
    });
    opts = document.querySelectorAll('[role="option"]');
    expect(opts[0]?.getAttribute('aria-selected')).toBe('true');

    // ArrowDown -> highlights second (ENG-3)
    await act(async () => {
      await Promise.resolve();
      input.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowDown', bubbles: true }));
    });
    opts = document.querySelectorAll('[role="option"]');
    expect(opts[1]?.getAttribute('aria-selected')).toBe('true');

    // Enter -> submits highlighted option (ENG-3)
    await act(async () => {
      await Promise.resolve();
      input.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));
    });
    expect(onAddIdentifiers).toHaveBeenCalledWith(['ENG-3']);

    // Backspace on empty input -> removes last chip (ENG-10)
    await act(async () => {
      await Promise.resolve();
      input.dispatchEvent(new KeyboardEvent('keydown', { key: 'Backspace', bubbles: true }));
    });
    expect(onRemoveRelation).toHaveBeenCalledWith('ENG-10', 'ENG-1');

    // Escape -> closes and restores focus to trigger
    await act(async () => {
      await Promise.resolve();
      window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }));
    });
    expect(onClose).toHaveBeenCalled();
    expect(document.activeElement).toBe(anchorEl);
  });

  it('keeps matching candidate ENG-101 highlighted over lookup fallback for ENG-10, and offers lookup fallback for unknown EXT-99', async () => {
    const onAddIdentifiers = vi.fn().mockResolvedValue({ added: ['EXT-99'], failed: [] });
    const task = makeTask({ id: 'ENG-1' });
    const c101 = makeTask({ id: 'ENG-101', title: 'Subtask match' });

    await act(async () => {
      await Promise.resolve();
      root?.render(
        <DependencyCellPopover
          task={task}
          direction="blockedBy"
          anchorRef={{ current: anchorEl }}
          allKnownTasks={[task, c101]}
          onAddIdentifiers={onAddIdentifiers}
          onRemoveRelation={vi.fn().mockResolvedValue(undefined)}
          onClose={vi.fn()}
        />,
      );
    });

    const input = document.querySelector<HTMLInputElement>('input[role="combobox"]');
    expect(input).not.toBeNull();
    if (!input) return;

    // Type partial token ENG-10
    await act(async () => {
      await Promise.resolve();
      setInputValue(input, 'ENG-10');
    });

    let opts = Array.from(document.querySelectorAll('[role="option"]'));
    expect(opts).toHaveLength(2);
    expect(opts[0]?.textContent).toContain('ENG-101');
    expect(opts[0]?.getAttribute('aria-selected')).toBe('true');
    expect(opts[1]?.textContent).toContain('Look up & add ENG-10 from Linear');
    expect(opts[1]?.getAttribute('aria-selected')).toBe('false');

    // Type unknown full ID EXT-99
    await act(async () => {
      await Promise.resolve();
      setInputValue(input, 'EXT-99');
    });

    opts = Array.from(document.querySelectorAll('[role="option"]'));
    expect(opts).toHaveLength(1);
    expect(opts[0]?.textContent).toBe('Look up & add EXT-99 from Linear');
    expect(opts[0]?.getAttribute('aria-selected')).toBe('true');

    await act(async () => {
      await Promise.resolve();
      input.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));
    });
    expect(onAddIdentifiers).toHaveBeenCalledWith(['EXT-99']);
  });

  it('submits multi-token batch, retains only failed tokens in input, and shows error alert', async () => {
    const onAddIdentifiers = vi.fn().mockResolvedValue({
      added: ['ENG-2'],
      failed: [{ id: 'EXT-404', reason: 'Issue EXT-404 not found' }],
    });
    const task = makeTask({ id: 'ENG-1' });
    const t2 = makeTask({ id: 'ENG-2', title: 'Known task' });

    await act(async () => {
      await Promise.resolve();
      root?.render(
        <DependencyCellPopover
          task={task}
          direction="blockedBy"
          anchorRef={{ current: anchorEl }}
          allKnownTasks={[task, t2]}
          onAddIdentifiers={onAddIdentifiers}
          onRemoveRelation={vi.fn().mockResolvedValue(undefined)}
          onClose={vi.fn()}
        />,
      );
    });

    const input = document.querySelector<HTMLInputElement>('input[role="combobox"]');
    expect(input).not.toBeNull();
    if (!input) return;

    await act(async () => {
      await Promise.resolve();
      setInputValue(input, 'ENG-2, EXT-404');
    });

    const listbox = document.querySelector('[role="listbox"]');
    expect(listbox?.textContent).toContain('Add 2 issues: ENG-2, EXT-404');

    await act(async () => {
      await Promise.resolve();
      input.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));
    });

    expect(onAddIdentifiers).toHaveBeenCalledWith(['ENG-2', 'EXT-404']);
    expect(input.value).toBe('EXT-404');

    const alert = document.querySelector('[role="alert"]');
    expect(alert).not.toBeNull();
    expect(alert?.textContent).toContain('Issue EXT-404 not found');
  });
});
