// @vitest-environment happy-dom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import LinearConnect from './LinearConnect';

vi.mock('@/backend', () => ({
  backend: { kind: 'gcp', capabilities: { sharing: false, signOut: true } },
}));

describe('LinearConnect', () => {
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
    vi.clearAllMocks();
    vi.unstubAllGlobals();
  });

  it('renders "Sign out of GanttSmart", omits Google note, and triggers onSignOut when clicked', async () => {
    const onConnect = vi.fn();
    const onSignOut = vi.fn();

    await act(async () => {
      await Promise.resolve();
      root?.render(<LinearConnect userEmail="user@example.com" onConnect={onConnect} onSignOut={onSignOut} />);
    });

    expect(container?.textContent).toContain('user@example.com');
    expect(container?.textContent).toContain('Connect to Linear');

    const signOutBtn = Array.from(container?.querySelectorAll('button') ?? []).find(
      (btn) => btn.textContent.trim() === 'Sign out of GanttSmart',
    );
    expect(signOutBtn).toBeDefined();

    // Verify old note is absent
    expect(container?.textContent).not.toContain('Signs out of GanttSmart only, not Google.');

    // Clicking Sign out of GanttSmart calls onSignOut
    await act(async () => {
      await Promise.resolve();
      signOutBtn?.click();
    });
    expect(onSignOut).toHaveBeenCalledTimes(1);

    // Clicking Connect Linear Account calls onConnect and enters busy state
    const connectBtn = Array.from(container?.querySelectorAll('button') ?? []).find((btn) =>
      btn.textContent.includes('Connect Linear Account'),
    );
    expect(connectBtn).toBeDefined();
    if (!connectBtn) return;
    await act(async () => {
      await Promise.resolve();
      connectBtn.click();
    });
    expect(onConnect).toHaveBeenCalledTimes(1);
    expect(connectBtn.disabled).toBe(true);
    expect(connectBtn.getAttribute('aria-busy')).toBe('true');
    expect(connectBtn.textContent).toContain('Connecting to Linear…');

    // Duplicate click while connecting is ignored
    await act(async () => {
      await Promise.resolve();
      connectBtn.click();
    });
    expect(onConnect).toHaveBeenCalledTimes(1);
  });

  it('renders clean Linear SVG paths within [0, 100] bounds and clears busy state on error', async () => {
    const onConnect = vi.fn();
    await act(async () => {
      await Promise.resolve();
      root?.render(<LinearConnect userEmail="user@example.com" onConnect={onConnect} onSignOut={vi.fn()} />);
    });

    const svg = container?.querySelector('svg[viewBox="0 0 100 100"]');
    expect(svg).not.toBeNull();
    const paths = Array.from(svg?.querySelectorAll('path') ?? []);
    expect(paths).toHaveLength(4);
    for (const p of paths) {
      const d = p.getAttribute('d') ?? '';
      // No negative coordinates outside viewBox
      expect(d).not.toMatch(/-\d/);
    }

    const connectBtn = container?.querySelector<HTMLButtonElement>('button[aria-busy]');
    expect(connectBtn).not.toBeNull();
    if (!connectBtn) return;
    await act(async () => {
      await Promise.resolve();
      connectBtn.click();
    });
    expect(connectBtn.disabled).toBe(true);

    // Providing an error clears connecting busy state
    await act(async () => {
      await Promise.resolve();
      root?.render(
        <LinearConnect userEmail="user@example.com" error="OAuth denied" onConnect={onConnect} onSignOut={vi.fn()} />,
      );
    });
    expect(connectBtn.disabled).toBe(false);
    expect(connectBtn.getAttribute('aria-busy')).toBe('false');
    expect(connectBtn.textContent).toContain('Connect Linear Account');
  });

  it('renders error message when error prop is provided', async () => {
    await act(async () => {
      await Promise.resolve();
      root?.render(
        <LinearConnect
          userEmail="user@example.com"
          error="Failed to connect Linear account"
          onConnect={vi.fn()}
          onSignOut={vi.fn()}
        />,
      );
    });

    const errorAlert = container?.querySelector('[role="alert"]');
    expect(errorAlert).not.toBeNull();
    expect(errorAlert?.textContent).toBe('Failed to connect Linear account');
  });
});
