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

  it('validates inputs, adds company/person entries, and removes existing entries', async () => {
    const onAdd = vi.fn().mockResolvedValue(undefined);
    const onRemove = vi.fn();

    await act(async () => {
      root!.render(
        <DaysOffDialog
          entries={[
            {
              id: 'do-1',
              label: 'Founders Day',
              startDate: '2026-06-19',
              endDate: '2026-06-19',
              assigneeName: null,
            },
          ]}
          assignees={['Alice', 'Bob']}
          loaded={true}
          onAdd={onAdd}
          onRemove={onRemove}
          onClose={vi.fn()}
        />,
      );
    });

    const form = container!.querySelector('form')!;
    const nameInput = container!.querySelector('input[type="text"]') as HTMLInputElement;
    const dateInputs = Array.from(container!.querySelectorAll<HTMLInputElement>('input[type="date"]'));
    const [startInput, endInput] = dateInputs;
    const scopeSelect = container!.querySelector('select') as HTMLSelectElement;

    const setVal = (el: HTMLInputElement | HTMLSelectElement, val: string) => {
      const proto = el instanceof HTMLSelectElement ? HTMLSelectElement.prototype : HTMLInputElement.prototype;
      const setter = Object.getOwnPropertyDescriptor(proto, 'value')?.set;
      setter?.call(el, val);
      el.dispatchEvent(new Event('input', { bubbles: true }));
      el.dispatchEvent(new Event('change', { bubbles: true }));
    };

    // Submit empty -> validation alert
    await act(async () => {
      form.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));
    });
    expect(container!.querySelector('[role="alert"]')).not.toBeNull();
    expect(onAdd).not.toHaveBeenCalled();

    // Submit valid per-person day off
    await act(async () => {
      setVal(scopeSelect, 'person');
    });
    await act(async () => {
      form.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));
    });
    expect(container!.querySelector('[role="alert"]')?.textContent).toContain('person');

    const personInput = container!.querySelectorAll<HTMLInputElement>('input[type="text"]')[1];
    await act(async () => {
      setVal(nameInput, 'Alice PTO');
      setVal(startInput, '2026-07-01');
      setVal(endInput, '2026-07-03');
      setVal(personInput, 'Alice');
    });
    await act(async () => {
      form.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));
    });
    expect(onAdd).toHaveBeenCalledWith({
      label: 'Alice PTO',
      startDate: '2026-07-01',
      endDate: '2026-07-03',
      assigneeName: 'Alice',
    });

    // Remove existing entry
    const removeBtn = container!.querySelector<HTMLButtonElement>('button[title="Remove"]')!;
    await act(async () => {
      removeBtn.click();
    });
    expect(onRemove).toHaveBeenCalledWith('do-1');
  });
});
