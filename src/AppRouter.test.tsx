// @vitest-environment happy-dom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import AppRouter from './AppRouter';
import { registerToastHandler } from './components/toastStore';

let failAppLoad = false;

vi.mock('@/App', () => ({
  default: function MockApp() {
    if (failAppLoad) {
      throw new Error('Failed to fetch dynamically imported module');
    }
    return <div data-testid="mock-app">Loaded App</div>;
  },
}));

describe('AppRouter lazy-chunk recovery', () => {
  let container: HTMLDivElement | null = null;
  let root: Root | null = null;

  beforeEach(() => {
    vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
    window.sessionStorage.clear();
    failAppLoad = false;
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
    failAppLoad = false;
    registerToastHandler(null);
    window.sessionStorage.clear();
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  });

  it('auto-reloads once on vite:preloadError and falls back to reload toast within cooldown', async () => {
    const reloadSpy = vi.fn();
    Object.defineProperty(window, 'location', {
      configurable: true,
      value: {
        href: window.location.href,
        pathname: window.location.pathname,
        search: window.location.search,
        hash: window.location.hash,
        origin: window.location.origin,
        reload: reloadSpy,
      },
    });

    const toasts: Array<{ message: string; type: string; actionLabel?: string }> = [];
    registerToastHandler((t) => {
      toasts.push({ message: t.message, type: t.type, ...(t.action?.label ? { actionLabel: t.action.label } : {}) });
    });

    await act(async () => {
      await Promise.resolve();
      root?.render(
        <MemoryRouter initialEntries={['/app']}>
          <AppRouter />
        </MemoryRouter>,
      );
    });

    // First vite:preloadError triggers preventDefault + reload once
    const firstEvent = new Event('vite:preloadError', { cancelable: true });
    await act(async () => {
      await Promise.resolve();
      window.dispatchEvent(firstEvent);
    });
    expect(firstEvent.defaultPrevented).toBe(true);
    expect(reloadSpy).toHaveBeenCalledTimes(1);

    // Second vite:preloadError within cooldown does NOT infinite-reload; fires reload toast instead
    const secondEvent = new Event('vite:preloadError', { cancelable: true });
    await act(async () => {
      await Promise.resolve();
      window.dispatchEvent(secondEvent);
    });
    expect(secondEvent.defaultPrevented).toBe(false);
    expect(reloadSpy).toHaveBeenCalledTimes(1);
    expect(toasts).toHaveLength(1);
    expect(toasts[0]?.actionLabel).toBe('Reload');
  });

  it('renders a Reload fallback UI when route chunk rendering fails', async () => {
    const consoleErrorSpy = vi.spyOn(console, 'error').mockImplementation(() => {});
    const reloadSpy = vi.fn();
    Object.defineProperty(window, 'location', {
      configurable: true,
      value: {
        href: window.location.href,
        pathname: window.location.pathname,
        search: window.location.search,
        hash: window.location.hash,
        origin: window.location.origin,
        reload: reloadSpy,
      },
    });
    failAppLoad = true;

    await act(async () => {
      root?.render(
        <MemoryRouter initialEntries={['/app']}>
          <AppRouter />
        </MemoryRouter>,
      );
      await Promise.resolve();
    });

    expect(container?.textContent).toContain('Unable to load view');
    const reloadBtn = Array.from(container?.querySelectorAll('button') ?? []).find(
      (b) => b.textContent.trim() === 'Reload',
    );
    expect(reloadBtn).toBeDefined();
    await act(async () => {
      await Promise.resolve();
      reloadBtn?.click();
    });
    expect(reloadSpy).toHaveBeenCalledTimes(1);
    consoleErrorSpy.mockRestore();
  });
});
