// @vitest-environment happy-dom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import ThemeToggle from './ThemeToggle';

describe('ThemeToggle', () => {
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
      await Promise.resolve();
      root?.unmount();
    });
    root = null;
    container?.remove();
    container = null;
    vi.unstubAllGlobals();
  });

  it('renders Dark / Light / System options with active state on the current theme', async () => {
    const onThemeChange = vi.fn();

    await act(async () => {
      await Promise.resolve();
      root?.render(<ThemeToggle theme="dark" onThemeChange={onThemeChange} />);
    });

    const group = container?.querySelector('[role="group"][aria-label="Theme"]');
    expect(group).not.toBeNull();

    const buttons = container?.querySelectorAll('button') ?? [];
    expect(buttons).toHaveLength(3);

    expect(buttons[0]?.getAttribute('title')).toBe('Dark');
    expect(buttons[0]?.getAttribute('aria-pressed')).toBe('true');
    expect(buttons[0]?.className).toContain('bg-bg-card');
    expect(buttons[1]?.getAttribute('title')).toBe('Light');
    expect(buttons[1]?.getAttribute('aria-pressed')).toBe('false');
    expect(buttons[1]?.className).not.toContain('bg-bg-card');
    expect(buttons[2]?.getAttribute('title')).toBe('System');
    expect(buttons[2]?.getAttribute('aria-pressed')).toBe('false');
    expect(buttons[2]?.className).not.toContain('bg-bg-card');

    await act(async () => {
      await Promise.resolve();
      root?.render(<ThemeToggle theme="light" onThemeChange={onThemeChange} />);
    });

    expect(buttons[0]?.className).not.toContain('bg-bg-card');
    expect(buttons[0]?.getAttribute('aria-pressed')).toBe('false');
    expect(buttons[1]?.className).toContain('bg-bg-card');
    expect(buttons[1]?.getAttribute('aria-pressed')).toBe('true');
    expect(buttons[2]?.className).not.toContain('bg-bg-card');

    // All icons use unified 1.5 strokeWidth
    const svgs = Array.from(container?.querySelectorAll('svg') ?? []);
    expect(svgs).toHaveLength(3);
    for (const svg of svgs) {
      expect(svg.getAttribute('stroke-width')).toBe('1.5');
    }
  });

  it('invokes onThemeChange callback when each theme button is clicked', async () => {
    const onThemeChange = vi.fn();

    await act(async () => {
      await Promise.resolve();
      root?.render(<ThemeToggle theme="dark" onThemeChange={onThemeChange} />);
    });

    const buttons = container?.querySelectorAll('button') ?? [];
    const lightButton = buttons[1];
    expect(lightButton?.getAttribute('title')).toBe('Light');

    await act(async () => {
      await Promise.resolve();
      lightButton?.dispatchEvent(new MouseEvent('click', { bubbles: true }));
    });

    expect(onThemeChange).toHaveBeenCalledTimes(1);
    expect(onThemeChange).toHaveBeenCalledWith('light');

    const systemButton = buttons[2];
    await act(async () => {
      await Promise.resolve();
      systemButton?.dispatchEvent(new MouseEvent('click', { bubbles: true }));
    });

    expect(onThemeChange).toHaveBeenCalledTimes(2);
    expect(onThemeChange).toHaveBeenCalledWith('system');

    const darkButton = buttons[0];
    await act(async () => {
      await Promise.resolve();
      darkButton?.dispatchEvent(new MouseEvent('click', { bubbles: true }));
    });

    expect(onThemeChange).toHaveBeenCalledTimes(3);
    expect(onThemeChange).toHaveBeenCalledWith('dark');
  });
});
