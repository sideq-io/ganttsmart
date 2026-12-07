// @vitest-environment happy-dom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import Onboarding from './Onboarding';

describe('Onboarding dialog accessibility', () => {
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

  it('sets role="dialog" and aria-modal="true", manages focus, and stops Escape propagation', async () => {
    const trigger = document.createElement('button');
    trigger.textContent = 'Launch';
    document.body.appendChild(trigger);
    trigger.focus();

    const onComplete = vi.fn();
    const docEscapeSpy = vi.fn();
    document.addEventListener('keydown', docEscapeSpy);

    try {
      await act(async () => {
        root!.render(<Onboarding onComplete={onComplete} />);
      });

      const dialog = container!.querySelector('[role="dialog"]') as HTMLElement | null;
      expect(dialog).not.toBeNull();
      expect(dialog?.getAttribute('aria-modal')).toBe('true');
      expect(dialog?.getAttribute('aria-labelledby')).toBe('onboarding-dialog-title');
      expect(document.activeElement).toBe(dialog);

      await act(async () => {
        document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }));
      });

      expect(onComplete).toHaveBeenCalledTimes(1);
      expect(docEscapeSpy).not.toHaveBeenCalled();

      await act(async () => {
        root!.unmount();
      });
      root = null;
      expect(document.activeElement).toBe(trigger);
    } finally {
      document.removeEventListener('keydown', docEscapeSpy);
      trigger.remove();
    }
  });
});
