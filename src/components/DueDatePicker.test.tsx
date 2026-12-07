// @vitest-environment happy-dom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import DueDatePicker from './DueDatePicker';

describe('DueDatePicker', () => {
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

  it('delegates to SingleDatePicker with due attributes, minDate, color, and tooltip', async () => {
    const onChange = vi.fn();

    await act(async () => {
      await Promise.resolve();
      root?.render(
        <DueDatePicker
          taskId="ENG-20"
          value="2026-07-15"
          minDate="2026-07-10"
          color="rgb(239, 68, 68)"
          title="Jul 15"
          tooltip="Estimated from child dates."
          onChange={onChange}
        >
          ~Jul 15
        </DueDatePicker>,
      );
    });

    const trigger = container?.querySelector<HTMLButtonElement>('button[data-due-cell="ENG-20"]');
    expect(trigger).not.toBeNull();
    if (!trigger) return;
    expect(trigger.style.color).toBe('rgb(239, 68, 68)');
    expect(trigger.getAttribute('title')).toBeNull();

    await act(async () => {
      trigger.click();
      await Promise.resolve();
    });

    const popover = document.body.querySelector<HTMLElement>('[data-popover="due-date"][data-popover-task="ENG-20"]');
    expect(popover).not.toBeNull();
    if (!popover) return;

    const dayButtons = Array.from(popover.querySelectorAll<HTMLButtonElement>('button'));
    expect(dayButtons.find((b) => b.textContent.trim() === '5')?.disabled).toBe(true);
    const day18 = dayButtons.find((b) => b.textContent.trim() === '18');
    expect(day18).toBeDefined();
    if (!day18) return;
    expect(day18.disabled).toBe(false);

    await act(async () => {
      await Promise.resolve();
      day18.click();
    });
    expect(onChange).toHaveBeenCalledWith('2026-07-18');
  });
});
