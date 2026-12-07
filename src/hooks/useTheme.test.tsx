// @vitest-environment happy-dom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { isValidTheme, useTheme } from './useTheme';

function createMatchMediaStub(initialMatches: boolean) {
  let matches = initialMatches;
  const listeners = new Set<(e: MediaQueryListEvent) => void>();
  const mq = {
    get matches() {
      return matches;
    },
    media: '(prefers-color-scheme: dark)',
    addEventListener: vi.fn((event: string, cb: (e: MediaQueryListEvent) => void) => {
      if (event === 'change') listeners.add(cb);
    }),
    removeEventListener: vi.fn((event: string, cb: (e: MediaQueryListEvent) => void) => {
      if (event === 'change') listeners.delete(cb);
    }),
    trigger(nextMatches: boolean) {
      matches = nextMatches;
      const evt = { matches: nextMatches, media: mq.media } as MediaQueryListEvent;
      for (const cb of [...listeners]) cb(evt);
    },
    listenerCount() {
      return listeners.size;
    },
  };
  return mq;
}

describe('useTheme', () => {
  let container: HTMLDivElement | null = null;
  let root: Root | null = null;
  let latest: ReturnType<typeof useTheme> | null = null;

  function Harness() {
    latest = useTheme();
    return <div data-theme={latest.theme} data-resolved={latest.resolved} />;
  }

  beforeEach(() => {
    vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
    localStorage.clear();
    document.documentElement.classList.remove('light', 'dark');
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
    latest = null;
    vi.unstubAllGlobals();
  });

  it('validates stored theme values and defaults to dark when missing or invalid', async () => {
    expect(isValidTheme('dark')).toBe(true);
    expect(isValidTheme('light')).toBe(true);
    expect(isValidTheme('system')).toBe(true);
    expect(isValidTheme('sepia')).toBe(false);
    expect(isValidTheme(null)).toBe(false);

    const mq = createMatchMediaStub(false);
    vi.stubGlobal(
      'matchMedia',
      vi.fn(() => mq),
    );

    // Missing storage -> defaults to 'dark'
    await act(async () => {
      await Promise.resolve();
      root?.render(<Harness />);
    });
    expect(latest?.theme).toBe('dark');
    expect(latest?.resolved).toBe('dark');
    expect(document.documentElement.classList.contains('dark')).toBe(true);

    // Invalid stored value -> falls back to 'dark'
    await act(async () => {
      await Promise.resolve();
      root?.unmount();
    });
    localStorage.setItem('gantt_theme', 'invalid-value');
    expect(container).not.toBeNull();
    if (!container) return;
    root = createRoot(container);
    await act(async () => {
      await Promise.resolve();
      root?.render(<Harness />);
    });
    expect(latest?.theme).toBe('dark');
    expect(latest?.resolved).toBe('dark');
    expect(document.documentElement.classList.contains('dark')).toBe(true);
  });

  it('survives localStorage read and write errors gracefully', async () => {
    const mq = createMatchMediaStub(true);
    vi.stubGlobal(
      'matchMedia',
      vi.fn(() => mq),
    );
    vi.stubGlobal('localStorage', {
      getItem: () => {
        throw new Error('SecurityError');
      },
      setItem: () => {
        throw new Error('QuotaExceededError');
      },
      removeItem: vi.fn(),
      clear: vi.fn(),
      key: vi.fn(),
      length: 0,
    });

    await act(async () => {
      await Promise.resolve();
      root?.render(<Harness />);
    });
    expect(latest?.theme).toBe('dark');
    expect(latest?.resolved).toBe('dark');

    await act(async () => {
      await Promise.resolve();
      latest?.setTheme('light');
    });
    expect(latest?.theme).toBe('light');
    expect(latest?.resolved).toBe('light');
    expect(document.documentElement.classList.contains('light')).toBe(true);
  });

  it('listens to live matchMedia changes when theme is system and detaches when switched away', async () => {
    const mq = createMatchMediaStub(false);
    vi.stubGlobal(
      'matchMedia',
      vi.fn(() => mq),
    );
    localStorage.setItem('gantt_theme', 'system');

    await act(async () => {
      await Promise.resolve();
      root?.render(<Harness />);
    });
    expect(latest?.theme).toBe('system');
    expect(latest?.resolved).toBe('light');
    expect(document.documentElement.classList.contains('light')).toBe(true);
    expect(mq.listenerCount()).toBe(1);

    // OS switches to dark -> resolved updates live
    await act(async () => {
      await Promise.resolve();
      mq.trigger(true);
    });
    expect(latest?.theme).toBe('system');
    expect(latest?.resolved).toBe('dark');
    expect(document.documentElement.classList.contains('dark')).toBe(true);
    expect(document.documentElement.classList.contains('light')).toBe(false);

    // OS switches back to light -> resolved updates live
    await act(async () => {
      await Promise.resolve();
      mq.trigger(false);
    });
    expect(latest?.resolved).toBe('light');
    expect(document.documentElement.classList.contains('light')).toBe(true);

    // Switching to explicit 'dark' removes the matchMedia listener
    await act(async () => {
      await Promise.resolve();
      latest?.setTheme('dark');
    });
    expect(latest?.theme).toBe('dark');
    expect(latest?.resolved).toBe('dark');
    expect(localStorage.getItem('gantt_theme')).toBe('dark');
    expect(mq.listenerCount()).toBe(0);

    // Switching back to 'system' re-attaches and syncs current mq.matches
    mq.trigger(false);
    await act(async () => {
      await Promise.resolve();
      latest?.setTheme('system');
    });
    expect(latest?.theme).toBe('system');
    expect(latest?.resolved).toBe('light');
    expect(mq.listenerCount()).toBe(1);
  });

  it('synchronizes preference across multiple mounted consumers so OS flips cannot override explicit choices', async () => {
    const mq = createMatchMediaStub(true);
    vi.stubGlobal(
      'matchMedia',
      vi.fn(() => mq),
    );
    localStorage.setItem('gantt_theme', 'system');

    let first!: ReturnType<typeof useTheme>;
    let second!: ReturnType<typeof useTheme>;
    function TwoConsumers() {
      first = useTheme();
      second = useTheme();
      return <div data-a={first.theme} data-b={second.theme} />;
    }

    await act(async () => {
      await Promise.resolve();
      root?.render(<TwoConsumers />);
    });
    expect(first.theme).toBe('system');
    expect(second.theme).toBe('system');
    expect(document.documentElement.classList.contains('dark')).toBe(true);

    // Second consumer picks explicit Dark; first consumer syncs too and matchMedia listeners detach
    await act(async () => {
      await Promise.resolve();
      second.setTheme('dark');
    });
    expect(first.theme).toBe('dark');
    expect(second.theme).toBe('dark');
    expect(mq.listenerCount()).toBe(0);

    // Subsequent OS change to light must NOT override explicit Dark
    await act(async () => {
      await Promise.resolve();
      mq.trigger(false);
    });
    expect(document.documentElement.classList.contains('dark')).toBe(true);
    expect(document.documentElement.classList.contains('light')).toBe(false);
  });
});
