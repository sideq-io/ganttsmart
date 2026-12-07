import { useCallback, useEffect, useState } from 'react';

export type ThemePreference = 'dark' | 'light' | 'system';
export type Theme = ThemePreference;

const STORAGE_KEY = 'gantt_theme';
const COLOR_SCHEME_QUERY = '(prefers-color-scheme: dark)';

export function isValidTheme(value: unknown): value is ThemePreference {
  return value === 'dark' || value === 'light' || value === 'system';
}

function getSystemTheme(): 'light' | 'dark' {
  if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') {
    return 'dark';
  }
  return window.matchMedia(COLOR_SCHEME_QUERY).matches ? 'dark' : 'light';
}

function readStoredTheme(): ThemePreference {
  try {
    const stored = localStorage.getItem(STORAGE_KEY);
    return isValidTheme(stored) ? stored : 'dark';
  } catch {
    return 'dark';
  }
}

const listeners = new Set<(next: ThemePreference) => void>();

export function useTheme() {
  const [theme, setThemeState] = useState<ThemePreference>(readStoredTheme);
  const [systemTheme, setSystemTheme] = useState<'light' | 'dark'>(getSystemTheme);

  const resolved: 'light' | 'dark' = theme === 'system' ? systemTheme : theme;

  useEffect(() => {
    listeners.add(setThemeState);
    return () => {
      listeners.delete(setThemeState);
    };
  }, []);

  const setTheme = useCallback((next: ThemePreference) => {
    const valid = isValidTheme(next) ? next : 'dark';
    for (const listener of listeners) {
      listener(valid);
    }
    setThemeState(valid);
    try {
      localStorage.setItem(STORAGE_KEY, valid);
    } catch {
      // Storage unavailable (private browsing, quota) — keep in-memory preference
    }
  }, []);

  // Apply resolved theme class to <html> and sync <meta name="theme-color">
  useEffect(() => {
    if (typeof document === 'undefined') return;
    const root = document.documentElement;
    root.classList.remove('light', 'dark');
    root.classList.add(resolved);
    if (typeof document.querySelector === 'function') {
      const meta = document.querySelector('meta[name="theme-color"]');
      meta?.setAttribute('content', resolved === 'light' ? '#f7f8fa' : '#08090a');
    }
  }, [resolved]);

  // Listen for live OS color scheme changes while preference is 'system'
  useEffect(() => {
    if (theme !== 'system' || typeof window === 'undefined' || typeof window.matchMedia !== 'function') {
      return;
    }
    const mq = window.matchMedia(COLOR_SCHEME_QUERY);
    setSystemTheme(mq.matches ? 'dark' : 'light');
    const handler = (e: MediaQueryListEvent) => {
      setSystemTheme(e.matches ? 'dark' : 'light');
    };
    mq.addEventListener('change', handler);
    return () => mq.removeEventListener('change', handler);
  }, [theme]);

  return { theme, resolved, setTheme };
}
