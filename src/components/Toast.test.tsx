// @vitest-environment happy-dom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import ToastContainer from './Toast';
import { toastSuccess } from './toastStore';

describe('Toast', () => {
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

  it('renders opaque bg-bg-card surface, omits animate-slide-in, and dismisses via SVG close button', async () => {
    await act(async () => {
      root!.render(<ToastContainer />);
    });

    await act(async () => {
      toastSuccess('Saved changes');
    });

    expect(container!.textContent).toContain('Saved changes');
    const toastEl = container!.querySelector('.bg-bg-card');
    expect(toastEl).not.toBeNull();
    expect(toastEl!.className).not.toContain('animate-slide-in');

    const closeBtn = container!.querySelector<HTMLButtonElement>('button[aria-label="Dismiss notification"]');
    expect(closeBtn).not.toBeNull();
    expect(closeBtn!.querySelector('svg')).not.toBeNull();
    expect(closeBtn!.textContent).toBe('');

    await act(async () => {
      closeBtn!.click();
    });
    expect(container!.textContent).not.toContain('Saved changes');
  });
});
