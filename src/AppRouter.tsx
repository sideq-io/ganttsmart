import { Suspense, lazy } from 'react';
import { Navigate, Route, Routes } from 'react-router-dom';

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

export default function AppRouter() {
  return (
    <Suspense fallback={<Spinner />}>
      <Routes>
        <Route path="/" element={<Navigate to="/app" replace />} />
        <Route path="/app" element={<App />} />
        <Route path="*" element={<NotFound />} />
      </Routes>
    </Suspense>
  );
}
