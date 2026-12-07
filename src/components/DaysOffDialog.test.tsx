// @vitest-environment happy-dom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import DaysOffDialog from './DaysOffDialog';

describe('DaysOffDialog backdrop and Escape handling', () => {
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

  it('ignores text-selection drag-outs from inside the dialog onto the backdrop', async () => {
    const onClose = vi.fn();
    await act(async () => {
      root!.render(
        <DaysOffDialog
          entries={[]}
          assignees={['Alice']}
          loaded={true}
          onAdd={vi.fn().mockResolvedValue(undefined)}
          onRemove={vi.fn()}
          onClose={onClose}
        />,
      );
    });

    const backdrop = container!.querySelector('[data-dialog-backdrop="days-off"]') as HTMLElement;
    const nameInput = container!.querySelector('input[type="text"]') as HTMLInputElement;

    // mousedown inside dialog -> drag out -> mouseup/click on backdrop does not close
    await act(async () => {
      nameInput.dispatchEvent(new MouseEvent('mousedown', { bubbles: true }));
      backdrop.dispatchEvent(new MouseEvent('mouseup', { bubbles: true }));
      backdrop.dispatchEvent(new MouseEvent('click', { bubbles: true }));
    });
    expect(onClose).not.toHaveBeenCalled();

    // Direct mousedown + click on backdrop closes
    await act(async () => {
      backdrop.dispatchEvent(new MouseEvent('mousedown', { bubbles: true }));
      backdrop.dispatchEvent(new MouseEvent('mouseup', { bubbles: true }));
      backdrop.dispatchEvent(new MouseEvent('click', { bubbles: true }));
    });
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it('stops propagation and closes on Escape unless defaultPrevented', async () => {
    const onClose = vi.fn();
    await act(async () => {
      root!.render(
        <DaysOffDialog
          entries={[]}
          assignees={['Alice']}
          loaded={true}
          onAdd={vi.fn().mockResolvedValue(undefined)}
          onRemove={vi.fn()}
          onClose={onClose}
        />,
      );
    });

    const prevented = new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true });
    prevented.preventDefault();
    await act(async () => {
      document.dispatchEvent(prevented);
    });
    expect(onClose).not.toHaveBeenCalled();

    const windowEscapeListener = vi.fn();
    window.addEventListener('keydown', windowEscapeListener);
    try {
      // Dispatching Escape from an element inside the dialog marks defaultPrevented and stops propagation to window
      const input = container!.querySelector('input[type="text"]') as HTMLInputElement;
      const innerEscape = new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true });
      await act(async () => {
        input.dispatchEvent(innerEscape);
      });
      expect(onClose).toHaveBeenCalledTimes(1);
      expect(innerEscape.defaultPrevented).toBe(true);
      expect(windowEscapeListener).not.toHaveBeenCalled();
    } finally {
      window.removeEventListener('keydown', windowEscapeListener);
    }
  });
});
