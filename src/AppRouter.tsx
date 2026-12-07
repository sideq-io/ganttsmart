import { Suspense, lazy, useEffect } from 'react';
import { Navigate, Route, Routes } from 'react-router-dom';
import ErrorBoundary from '@/components/ErrorBoundary';
import { toastReload } from '@/components/toastStore';

const PRELOAD_RELOAD_TS_KEY = 'gantt_preload_reload_ts';
const PRELOAD_RELOAD_COOLDOWN_MS = 15_000;

const loadApp = () => import('@/App');
const App = lazy(loadApp);
if (typeof window !== 'undefined' && window.location.pathname.startsWith('/app')) {
  void loadApp().catch(() => {});
}

const NotFound = lazy(() => import('@/pages/NotFound'));

function Spinner() {
  return (
    <div className="fixed inset-0 bg-bg-primary flex items-center justify-center">
      <div className="w-10 h-10 border-3 border-border-primary border-t-accent rounded-full animate-spin" />
    </div>
  );
}

function RouteErrorFallback() {
  return (
    <div className="fixed inset-0 bg-bg-primary flex items-center justify-center p-4">
      <div className="bg-bg-card border border-border-secondary rounded-lg p-6 max-w-sm w-full text-center shadow-xl">
        <h2 className="text-base font-semibold text-text-primary mb-2">Unable to load view</h2>
        <p className="text-xs text-text-secondary mb-4">
          A new version of GanttSmart may have been deployed. Reload the page to continue.
        </p>
        <button
          type="button"
          onClick={() => {
            window.location.reload();
          }}
          className="px-4 py-2 rounded-md bg-accent text-white text-xs font-medium hover:bg-accent-light transition-colors cursor-pointer"
        >
          Reload
        </button>
      </div>
    </div>
  );
}

function handleVitePreloadError(event: Event): void {
  const now = Date.now();
  let recentlyReloaded = false;
  try {
    const raw = window.sessionStorage.getItem(PRELOAD_RELOAD_TS_KEY);
    const lastTs = raw ? Number(raw) : 0;
    if (Number.isFinite(lastTs) && lastTs > 0 && now - lastTs < PRELOAD_RELOAD_COOLDOWN_MS) {
      recentlyReloaded = true;
    } else {
      window.sessionStorage.setItem(PRELOAD_RELOAD_TS_KEY, String(now));
    }
  } catch {
    // sessionStorage unavailable
  }

  if (!recentlyReloaded) {
    event.preventDefault();
    window.location.reload();
    return;
  }

  toastReload('A new version of GanttSmart is available. Reload to continue.');
}

export default function AppRouter() {
  useEffect(() => {
    window.addEventListener('vite:preloadError', handleVitePreloadError);
    return () => {
      window.removeEventListener('vite:preloadError', handleVitePreloadError);
    };
  }, []);

  return (
    <ErrorBoundary fallback={<RouteErrorFallback />}>
      <Suspense fallback={<Spinner />}>
        <Routes>
          <Route path="/" element={<Navigate to="/app" replace />} />
          <Route path="/app" element={<App />} />
          <Route path="*" element={<NotFound />} />
        </Routes>
      </Suspense>
    </ErrorBoundary>
  );
}
