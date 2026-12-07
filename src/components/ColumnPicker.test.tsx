// @vitest-environment happy-dom
import { act, useState } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { DEFAULT_VISIBLE_COLUMNS, type ColumnKey } from '@/utils/scheduleColumns';
import ColumnPicker from './ColumnPicker';

describe('ColumnPicker', () => {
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
      await Promise.resolve();
      root?.unmount();
    });
    root = null;
    container?.remove();
    container = null;
    vi.unstubAllGlobals();
  });

  function Harness({
    initialColumns = DEFAULT_VISIBLE_COLUMNS,
    onChangeSpy,
  }: {
    initialColumns?: ColumnKey[];
    onChangeSpy: (next: ColumnKey[]) => void;
  }) {
    const [open, setOpen] = useState(false);
    const [visible, setVisible] = useState<ColumnKey[]>(initialColumns);
    return (
      <ColumnPicker
        open={open}
        onOpenChange={setOpen}
        visible={visible}
        onChange={(next) => {
          setVisible(next);
          onChangeSpy(next);
        }}
      />
    );
  }

  it('opens popover, locks required and last-optional columns, toggles optional columns, resets defaults, and closes on Escape', async () => {
    const onChangeSpy = vi.fn();

    await act(async () => {
      await Promise.resolve();
      root?.render(<Harness initialColumns={['task', 'due']} onChangeSpy={onChangeSpy} />);
    });

    const trigger = container?.querySelector<HTMLButtonElement>('button[aria-label="Choose columns"]');
    expect(trigger).not.toBeNull();
    if (!trigger) return;
    expect(trigger.getAttribute('aria-expanded')).toBe('false');

    await act(async () => {
      await Promise.resolve();
      trigger.click();
    });

    expect(trigger.getAttribute('aria-expanded')).toBe('true');
    const group = document.body.querySelector<HTMLElement>('[role="group"][aria-label="Columns"]');
    expect(group).not.toBeNull();
    if (!group) return;
    expect(trigger.getAttribute('aria-controls')).toBe(group.id);

    const checkboxes = Array.from(group.querySelectorAll<HTMLInputElement>('input[type="checkbox"]'));
    const byLabel = (text: string) => {
      const cb = checkboxes.find((item) => item.closest('label')?.textContent.trim() === text);
      if (!cb) throw new Error(`Missing checkbox for ${text}`);
      return cb;
    };

    // Required 'Issue' and last optional 'Due date' are both locked
    expect(byLabel('Issue').disabled).toBe(true);
    expect(byLabel('Due date').disabled).toBe(true);
    expect(byLabel('Priority').disabled).toBe(false);

    // Enable Priority -> now Due date is no longer the last optional column
    await act(async () => {
      await Promise.resolve();
      byLabel('Priority').click();
    });
    expect(onChangeSpy).toHaveBeenLastCalledWith(['task', 'due', 'priority']);
    expect(byLabel('Due date').disabled).toBe(false);

    // Reset to defaults
    const resetBtn = Array.from(group.querySelectorAll('button')).find((b) => b.textContent === 'Reset to defaults');
    expect(resetBtn).toBeDefined();
    await act(async () => {
      await Promise.resolve();
      resetBtn?.click();
    });
    expect(onChangeSpy).toHaveBeenLastCalledWith([...DEFAULT_VISIBLE_COLUMNS]);

    // Escape closes popover and restores focus to trigger
    await act(async () => {
      await Promise.resolve();
      document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }));
    });
    expect(document.body.querySelector('[role="group"][aria-label="Columns"]')).toBeNull();
    expect(trigger.getAttribute('aria-expanded')).toBe('false');
    expect(document.activeElement).toBe(trigger);
  });
});
