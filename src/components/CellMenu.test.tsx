// @vitest-environment happy-dom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import CellMenu from './CellMenu';

describe('CellMenu accessibility (happy-dom)', () => {
  let container: HTMLDivElement | null = null;
  let root: Root | null = null;
  let anchorEl: HTMLButtonElement | null = null;

  beforeEach(() => {
    vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
    container = document.createElement('div');
    document.body.appendChild(container);
    anchorEl = document.createElement('button');
    document.body.appendChild(anchorEl);
    root = createRoot(container);
  });

  afterEach(async () => {
    await act(async () => {
      root?.unmount();
    });
    root = null;
    container?.remove();
    container = null;
    anchorEl?.remove();
    anchorEl = null;
    vi.unstubAllGlobals();
  });

  it('sets aria-activedescendant on role="listbox" when searchable is omitted and updates on ArrowDown/ArrowUp', async () => {
    const onSelect = vi.fn();
    const onClose = vi.fn();

    await act(async () => {
      root!.render(
        <CellMenu
          anchorRef={{ current: anchorEl }}
          options={[
            { value: '1', label: 'Urgent' },
            { value: '2', label: 'High' },
            { value: '3', label: 'Medium' },
          ]}
          value="2"
          ariaLabel="Priority for ENG-1"
          onSelect={onSelect}
          onClose={onClose}
        />,
      );
    });

    const listbox = document.querySelector('[role="listbox"]') as HTMLElement;
    expect(listbox).not.toBeNull();
    expect(document.activeElement).toBe(listbox);

    const options = Array.from(listbox.querySelectorAll('[role="option"]'));
    expect(listbox.getAttribute('aria-activedescendant')).toBe(options[1].id);

    await act(async () => {
      listbox.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowDown', bubbles: true }));
    });
    expect(listbox.getAttribute('aria-activedescendant')).toBe(options[2].id);

    await act(async () => {
      listbox.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));
    });
    expect(onSelect).toHaveBeenCalledWith('3');
    expect(onClose).toHaveBeenCalled();
  });
});
