// @vitest-environment happy-dom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import SingleDatePicker from './SingleDatePicker';

describe('SingleDatePicker', () => {
  let container: HTMLDivElement | null = null;
  let root: Root | null = null;

  beforeAll(async () => {
    await import('react-day-picker');
  });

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

  it('opens calendar popover, respects minDate/maxDate, selects day, supports onClear, and dismisses on Escape', async () => {
    const onChange = vi.fn();
    const onClear = vi.fn();

    await act(async () => {
      await Promise.resolve();
      root?.render(
        <SingleDatePicker
          taskId="ENG-10"
          kind="start"
          value="2026-06-10"
          minDate="2026-06-05"
          maxDate="2026-06-20"
          title="Jun 10"
          onChange={onChange}
          onClear={onClear}
        >
          Jun 10
        </SingleDatePicker>,
      );
    });

    const trigger = container?.querySelector<HTMLButtonElement>('button[data-start-cell="ENG-10"]');
    expect(trigger).not.toBeNull();
    if (!trigger) return;
    expect(trigger.getAttribute('aria-haspopup')).toBe('dialog');
    expect(trigger.getAttribute('aria-expanded')).toBe('false');

    await act(async () => {
      trigger.click();
      await Promise.resolve();
    });

    expect(trigger.getAttribute('aria-expanded')).toBe('true');
    const popover = document.body.querySelector<HTMLElement>('[data-popover="start-date"][data-popover-task="ENG-10"]');
    expect(popover).not.toBeNull();
    if (!popover) return;

    // Out-of-range days (before Jun 5 or after Jun 20) are disabled
    const dayButtons = Array.from(popover.querySelectorAll<HTMLButtonElement>('button'));
    const day2 = dayButtons.find((b) => b.textContent.trim() === '2');
    const day25 = dayButtons.find((b) => b.textContent.trim() === '25');
    const day15 = dayButtons.find((b) => b.textContent.trim() === '15');
    expect(day2?.disabled).toBe(true);
    expect(day25?.disabled).toBe(true);
    expect(day15?.disabled).toBe(false);

    // Selecting valid day calls onChange and closes restoring focus
    await act(async () => {
      await Promise.resolve();
      day15?.click();
    });
    expect(onChange).toHaveBeenCalledWith('2026-06-15');
    expect(document.body.querySelector('[data-popover="start-date"]')).toBeNull();
    expect(document.activeElement).toBe(trigger);

    // Reopen and click Clear
    await act(async () => {
      trigger.click();
      await Promise.resolve();
    });
    const clearBtn = document.body.querySelector<HTMLButtonElement>('[data-clear-date]');
    expect(clearBtn).not.toBeNull();
    await act(async () => {
      await Promise.resolve();
      clearBtn?.click();
    });
    expect(onClear).toHaveBeenCalledTimes(1);
    expect(document.body.querySelector('[data-popover="start-date"]')).toBeNull();

    // Reopen and press Escape -> closes without calling onChange again
    await act(async () => {
      trigger.click();
      await Promise.resolve();
    });
    await act(async () => {
      await Promise.resolve();
      document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }));
    });
    expect(onChange).toHaveBeenCalledTimes(1);
    expect(document.body.querySelector('[data-popover="start-date"]')).toBeNull();
  });

  it('does not open when disabled and renders InfoTooltip when tooltip prop is provided', async () => {
    await act(async () => {
      await Promise.resolve();
      root?.render(
        <SingleDatePicker
          taskId="ENG-11"
          kind="due"
          value="2026-06-12"
          title="Jun 12"
          tooltip="Estimated from parent project target date."
          disabled={true}
          onChange={vi.fn()}
        >
          ~Jun 12
        </SingleDatePicker>,
      );
    });

    const trigger = container?.querySelector<HTMLButtonElement>('button[data-due-cell="ENG-11"]');
    expect(trigger).not.toBeNull();
    if (!trigger) return;
    expect(trigger.disabled).toBe(true);
    expect(trigger.getAttribute('title')).toBeNull();

    await act(async () => {
      trigger.click();
      await Promise.resolve();
    });
    expect(document.body.querySelector('[data-popover="due-date"]')).toBeNull();

    await act(async () => {
      await Promise.resolve();
      trigger.dispatchEvent(new FocusEvent('focusin', { bubbles: true }));
    });
    expect(document.body.querySelector('[role="tooltip"]')?.textContent).toBe(
      'Estimated from parent project target date.',
    );
  });
});
