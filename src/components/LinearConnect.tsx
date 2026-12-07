import { useEffect, useState } from 'react';

interface Props {
  userEmail: string;
  /** Why the last connection attempt failed, if it did. */
  error?: string | null;
  onConnect: () => void | Promise<void>;
  onSignOut: () => void;
}

export default function LinearConnect({ userEmail, error, onConnect, onSignOut }: Props) {
  const [connecting, setConnecting] = useState(false);

  useEffect(() => {
    if (error) setConnecting(false);
  }, [error]);

  useEffect(() => {
    const handlePageShow = (e: PageTransitionEvent) => {
      if (e.persisted) setConnecting(false);
    };
    window.addEventListener('pageshow', handlePageShow);
    return () => window.removeEventListener('pageshow', handlePageShow);
  }, []);

  const handleConnect = () => {
    if (connecting) return;
    setConnecting(true);
    try {
      const result = onConnect();
      if (result && typeof (result as Promise<void>).catch === 'function') {
        void (result as Promise<void>).catch(() => {
          setConnecting(false);
        });
      }
    } catch {
      setConnecting(false);
    }
  };

  return (
    <div className="fixed inset-0 bg-bg-primary flex items-center justify-center z-200">
      <div className="bg-bg-card border border-border-secondary rounded-lg shadow-xl p-8 max-w-[480px] w-full text-center">
        <h2 className="text-xl font-bold text-text-primary mb-2">Connect to Linear</h2>
        <p className="text-[13px] text-text-secondary mb-2 leading-relaxed">
          Signed in as <strong className="text-text-primary">{userEmail}</strong>
        </p>
        <p className="text-[13px] text-text-secondary mb-8 leading-relaxed">
          Connect your Linear account to view and manage your project issues in a Gantt chart.
        </p>

        {error && (
          <p role="alert" className="text-[13px] text-urgent mb-4 leading-relaxed">
            {error}
          </p>
        )}

        <button
          type="button"
          onClick={handleConnect}
          disabled={connecting}
          aria-busy={connecting}
          className="w-full py-3 px-4 bg-accent border-none rounded-md text-white text-sm font-medium cursor-pointer flex items-center justify-center gap-2.5 hover:bg-accent-light transition-colors mb-4 disabled:opacity-60 disabled:cursor-wait"
        >
          {connecting ? (
            <span
              className="inline-block w-4 h-4 border-2 border-white/40 border-t-white rounded-full animate-spin shrink-0"
              aria-hidden="true"
            />
          ) : (
            <svg width="20" height="20" viewBox="0 0 100 100" fill="none" aria-hidden="true">
              <path d="M1.29 61.29L38.71 98.71A50 50 0 0 1 1.29 61.29Z" fill="currentColor" />
              <path
                d="M1.01 40.01L59.99 98.99A50 50 0 0 1 52.91 99.91L0.09 47.09A50 50 0 0 1 1.01 40.01Z"
                fill="currentColor"
              />
              <path
                d="M6.44 25.44L74.56 93.56A50 50 0 0 1 69.18 96.18L3.82 30.82A50 50 0 0 1 6.44 25.44Z"
                fill="currentColor"
              />
              <path d="M11.32 18.32A50 50 0 1 1 81.68 88.68L11.32 18.32Z" fill="currentColor" />
            </svg>
          )}
          <span>{connecting ? 'Connecting to Linear…' : 'Connect Linear Account'}</span>
        </button>

        <div className="flex flex-col items-center">
          <button
            type="button"
            onClick={onSignOut}
            className="text-xs text-text-muted hover:text-text-secondary cursor-pointer transition-colors"
          >
            Sign out of GanttSmart
          </button>
        </div>
      </div>
    </div>
  );
}
