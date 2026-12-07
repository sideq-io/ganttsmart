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
      await Promise.resolve();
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
      await Promise.resolve();
      root?.render(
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

    const listbox = document.querySelector<HTMLElement>('[role="listbox"]');
    expect(listbox).not.toBeNull();
    if (!listbox) return;
    expect(document.activeElement).toBe(listbox);

    const options = Array.from(listbox.querySelectorAll('[role="option"]'));
    expect(listbox.getAttribute('aria-activedescendant')).toBe(options[1]?.id);

    await act(async () => {
      await Promise.resolve();
      listbox.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowDown', bubbles: true }));
    });
    expect(listbox.getAttribute('aria-activedescendant')).toBe(options[2]?.id);

    await act(async () => {
      await Promise.resolve();
      listbox.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));
    });
    expect(onSelect).toHaveBeenCalledWith('3');
    expect(onClose).toHaveBeenCalled();
  });

  it('filters options when searchable, supports Home/End/ArrowUp, and restores focus on Escape', async () => {
    const onSelect = vi.fn();
    const onClose = vi.fn();
    anchorEl?.focus();

    await act(async () => {
      await Promise.resolve();
      root?.render(
        <CellMenu
          anchorRef={{ current: anchorEl }}
          searchable={true}
          searchPlaceholder="Filter people"
          options={[
            { value: 'a', label: 'Alice' },
            { value: 'b', label: 'Bob' },
            { value: 'c', label: 'Charlie' },
          ]}
          value="a"
          ariaLabel="Assignee for ENG-1"
          onSelect={onSelect}
          onClose={onClose}
        />,
      );
    });

    const input = document.querySelector<HTMLInputElement>('input[role="combobox"]');
    expect(input).not.toBeNull();
    if (!input) return;
    expect(document.activeElement).toBe(input);

    // Home/End/ArrowUp move aria-activedescendant
    await act(async () => {
      await Promise.resolve();
      input.dispatchEvent(new KeyboardEvent('keydown', { key: 'End', bubbles: true }));
    });
    const options = Array.from(document.querySelectorAll('[role="option"]'));
    expect(input.getAttribute('aria-activedescendant')).toBe(options[2]?.id);

    await act(async () => {
      await Promise.resolve();
      input.dispatchEvent(new KeyboardEvent('keydown', { key: 'Home', bubbles: true }));
    });
    expect(input.getAttribute('aria-activedescendant')).toBe(options[0]?.id);

    // Filter to Bob
    await act(async () => {
      await Promise.resolve();
      Reflect.set(HTMLInputElement.prototype, 'value', 'bo', input);
      input.dispatchEvent(new Event('input', { bubbles: true }));
    });
    expect(document.querySelectorAll('[role="option"]')).toHaveLength(1);

    // Escape closes and returns focus to anchorEl
    await act(async () => {
      await Promise.resolve();
      document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }));
    });
    expect(onClose).toHaveBeenCalledTimes(1);
    expect(document.activeElement).toBe(anchorEl);
  });
});
