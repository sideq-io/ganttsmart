// @vitest-environment happy-dom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import ToastContainer from './Toast';
import { toast, toastError, toastSuccess } from './toastStore';

describe('ToastContainer & ToastItem', () => {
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

  it('renders opaque bg-bg-card surface, omits animate-slide-in, sets status/aria-live, and dismisses via SVG close button', async () => {
    await act(async () => {
      await Promise.resolve();
      root?.render(<ToastContainer />);
    });

    await act(async () => {
      await Promise.resolve();
      toastSuccess('Saved changes');
      toastError('Network failure');
    });

    const items = Array.from(container?.querySelectorAll('[role="status"]') ?? []);
    expect(items).toHaveLength(2);
    expect(items[0]?.getAttribute('aria-live')).toBe('polite');
    expect(items[1]?.getAttribute('aria-live')).toBe('assertive');
    expect(items[0]?.className).toContain('bg-bg-card');
    expect(items[0]?.className).not.toContain('animate-slide-in');

    const dismissButtons = Array.from(
      container?.querySelectorAll<HTMLButtonElement>('button[aria-label="Dismiss notification"]') ?? [],
    );
    expect(dismissButtons).toHaveLength(2);
    expect(dismissButtons[0]?.querySelector('svg')).not.toBeNull();
    expect(dismissButtons[0]?.textContent).toBe('');

    await act(async () => {
      await Promise.resolve();
      dismissButtons[0]?.click();
    });
    expect(container?.textContent).not.toContain('Saved changes');
    expect(container?.textContent).toContain('Network failure');
  });

  it('does not reset auto-dismiss timers on existing toasts when another toast is added or dismissed', async () => {
    await act(async () => {
      await Promise.resolve();
      root?.render(<ToastContainer />);
    });

    await act(async () => {
      await Promise.resolve();
      toast('First toast', 'info');
    });
    expect(container?.textContent).toContain('First toast');

    // Advance 2500ms, then add a second toast
    await act(async () => {
      await Promise.resolve();
      vi.advanceTimersByTime(2500);
    });
    await act(async () => {
      await Promise.resolve();
      toast('Second toast', 'info');
    });
    expect(container?.textContent).toContain('First toast');
    expect(container?.textContent).toContain('Second toast');

    // Advance 1500ms (4000ms total for First toast, 1500ms for Second toast)
    await act(async () => {
      await Promise.resolve();
      vi.advanceTimersByTime(1500);
    });
    expect(container?.textContent).not.toContain('First toast');
    expect(container?.textContent).toContain('Second toast');

    // Add a third toast and immediately manually dismiss it — Second toast still finishes its original 4000ms
    await act(async () => {
      await Promise.resolve();
      toast('Third toast', 'info');
    });
    const dismissButtons = Array.from(container?.querySelectorAll('button[aria-label="Dismiss notification"]') ?? []);
    expect(dismissButtons).toHaveLength(2);
    await act(async () => {
      await Promise.resolve();
      dismissButtons[1]?.dispatchEvent(new MouseEvent('click', { bubbles: true }));
    });
    expect(container?.textContent).not.toContain('Third toast');
    expect(container?.textContent).toContain('Second toast');

    await act(async () => {
      await Promise.resolve();
      vi.advanceTimersByTime(2499);
    });
    expect(container?.textContent).toContain('Second toast');

    await act(async () => {
      await Promise.resolve();
      vi.advanceTimersByTime(1);
    });
    expect(container?.textContent).not.toContain('Second toast');
  });

  it('pauses auto-dismiss on hover and focus for action toasts and resumes remaining time on leave/blur', async () => {
    const onUndo = vi.fn();
    await act(async () => {
      await Promise.resolve();
      root?.render(<ToastContainer />);
    });

    await act(async () => {
      await Promise.resolve();
      toastSuccess('Moved ENG-1', { label: 'Undo', onClick: onUndo });
    });

    const toastEl = container?.querySelector<HTMLElement>('[role="status"]') ?? null;
    expect(toastEl).not.toBeNull();
    if (!toastEl) return;

    // Advance 2000ms (2000ms remaining), then hover
    await act(async () => {
      await Promise.resolve();
      vi.advanceTimersByTime(2000);
    });
    await act(async () => {
      await Promise.resolve();
      toastEl.dispatchEvent(new MouseEvent('mouseover', { bubbles: true }));
    });

    // Even after 10s while hovered, the toast stays visible
    await act(async () => {
      await Promise.resolve();
      vi.advanceTimersByTime(10000);
    });
    expect(container?.textContent).toContain('Moved ENG-1');

    // Focus the Undo button while unhovering: still paused because focus is inside
    const undoBtn = Array.from(toastEl.querySelectorAll('button')).find((b) => b.textContent === 'Undo');
    const dismissBtn = toastEl.querySelector<HTMLButtonElement>('button[aria-label="Dismiss notification"]');
    expect(undoBtn).toBeDefined();
    expect(dismissBtn).not.toBeNull();
    if (!undoBtn || !dismissBtn) return;
    await act(async () => {
      await Promise.resolve();
      undoBtn.focus();
      toastEl.dispatchEvent(new MouseEvent('mouseout', { bubbles: true }));
    });
    await act(async () => {
      await Promise.resolve();
      vi.advanceTimersByTime(5000);
    });
    expect(container?.textContent).toContain('Moved ENG-1');

    // Move focus from Undo to Dismiss inside the same toast: stays paused
    await act(async () => {
      await Promise.resolve();
      undoBtn.dispatchEvent(new FocusEvent('focusout', { bubbles: true, relatedTarget: dismissBtn }));
      dismissBtn.focus();
    });
    await act(async () => {
      await Promise.resolve();
      vi.advanceTimersByTime(5000);
    });
    expect(container?.textContent).toContain('Moved ENG-1');

    // Blur outside the toast: resumes the remaining 2000ms
    await act(async () => {
      await Promise.resolve();
      dismissBtn.dispatchEvent(new FocusEvent('focusout', { bubbles: true, relatedTarget: document.body }));
    });
    await act(async () => {
      await Promise.resolve();
      vi.advanceTimersByTime(1999);
    });
    expect(container?.textContent).toContain('Moved ENG-1');

    await act(async () => {
      await Promise.resolve();
      vi.advanceTimersByTime(1);
    });
    expect(container?.textContent).not.toContain('Moved ENG-1');
  });

  it('invokes action onClick and dismisses when action button is clicked', async () => {
    const onUndo = vi.fn();
    await act(async () => {
      await Promise.resolve();
      root?.render(<ToastContainer />);
    });

    await act(async () => {
      await Promise.resolve();
      toastSuccess('Updated ENG-2', { label: 'Undo', onClick: onUndo });
    });

    const undoBtn = Array.from(container?.querySelectorAll('button') ?? []).find((b) => b.textContent === 'Undo');
    expect(undoBtn).toBeDefined();
    await act(async () => {
      await Promise.resolve();
      undoBtn?.dispatchEvent(new MouseEvent('click', { bubbles: true }));
    });

    expect(onUndo).toHaveBeenCalledTimes(1);
    expect(container?.querySelector('[role="status"]')).toBeNull();
  });
});
