// @vitest-environment happy-dom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import InfoTooltip from './InfoTooltip';

describe('InfoTooltip', () => {
  let container: HTMLDivElement | null = null;
  let root: Root | null = null;

  beforeEach(() => {
    vi.useFakeTimers();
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
    vi.useRealTimers();
    vi.unstubAllGlobals();
  });

  it('shows after hover delay, links aria-describedby, carries data-export-hide/print:hidden, and hides on mouseleave', async () => {
    await act(async () => {
      await Promise.resolve();
      root?.render(
        <InfoTooltip content="Counts workdays excluding weekends and Days Off." delayMs={150}>
          {(triggerProps) => (
            <button type="button" {...triggerProps}>
              Duration
            </button>
          )}
        </InfoTooltip>,
      );
    });

    const btn = container?.querySelector('button');
    expect(btn).not.toBeNull();
    if (!btn) return;
    expect(document.querySelector('[role="tooltip"]')).toBeNull();
    expect(btn.getAttribute('aria-describedby')).toBeNull();

    await act(async () => {
      await Promise.resolve();
      btn.dispatchEvent(new MouseEvent('mouseover', { bubbles: true }));
    });
    expect(document.querySelector('[role="tooltip"]')).toBeNull();

    await act(async () => {
      await Promise.resolve();
      vi.advanceTimersByTime(150);
    });
    const tip = document.querySelector<HTMLElement>('[role="tooltip"]');
    expect(tip).not.toBeNull();
    if (!tip) return;
    expect(tip.textContent).toBe('Counts workdays excluding weekends and Days Off.');
    expect(tip.hasAttribute('data-export-hide')).toBe(true);
    expect(tip.className).toContain('print:hidden');
    expect(tip.className).toContain('pointer-events-none');
    expect(btn.getAttribute('aria-describedby')).toBe(tip.id);

    await act(async () => {
      await Promise.resolve();
      btn.dispatchEvent(new MouseEvent('mouseout', { bubbles: true }));
    });
    expect(document.querySelector('[role="tooltip"]')).toBeNull();
    expect(btn.getAttribute('aria-describedby')).toBeNull();
  });

  it('shows immediately on keyboard focus, suppresses focus flash after mousedown, and dismisses on Escape', async () => {
    await act(async () => {
      await Promise.resolve();
      root?.render(
        <InfoTooltip content="Unlocks cross-project issues for editing in Linear.">
          {(triggerProps) => (
            <button type="button" {...triggerProps}>
              Edit external
            </button>
          )}
        </InfoTooltip>,
      );
    });

    const btn = container?.querySelector('button');
    expect(btn).not.toBeNull();
    if (!btn) return;

    // Pointer click (mousedown -> focus) does not flash tooltip
    await act(async () => {
      await Promise.resolve();
      btn.dispatchEvent(new MouseEvent('mousedown', { bubbles: true }));
      btn.dispatchEvent(new FocusEvent('focusin', { bubbles: true }));
    });
    expect(document.querySelector('[role="tooltip"]')).toBeNull();

    await act(async () => {
      await Promise.resolve();
      btn.dispatchEvent(new FocusEvent('focusout', { bubbles: true }));
    });

    // Keyboard focus opens immediately
    await act(async () => {
      await Promise.resolve();
      btn.dispatchEvent(new FocusEvent('focusin', { bubbles: true }));
    });
    const tip = document.querySelector('[role="tooltip"]');
    expect(tip).not.toBeNull();

    // Escape dismisses tooltip cleanly
    await act(async () => {
      await Promise.resolve();
      window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }));
    });
    expect(document.querySelector('[role="tooltip"]')).toBeNull();
  });

  it('stays hidden when disabled is true', async () => {
    await act(async () => {
      await Promise.resolve();
      root?.render(
        <InfoTooltip content="Hidden while popover open" disabled={true}>
          {(triggerProps) => (
            <button type="button" {...triggerProps}>
              Picker
            </button>
          )}
        </InfoTooltip>,
      );
    });

    const btn = container?.querySelector('button');
    expect(btn).not.toBeNull();
    await act(async () => {
      await Promise.resolve();
      btn?.dispatchEvent(new MouseEvent('mouseover', { bubbles: true }));
      vi.advanceTimersByTime(300);
    });
    expect(document.querySelector('[role="tooltip"]')).toBeNull();
  });
});
