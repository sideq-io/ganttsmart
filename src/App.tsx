import { lazy, Suspense, useCallback } from 'react';
import LinearConnect from '@/components/LinearConnect';
import SessionExpired from '@/components/SessionExpired';
import ToastContainer from '@/components/Toast';
import { toastError } from '@/components/toastStore';
import { useAuth } from '@/hooks/useAuth';
import { useTheme } from '@/hooks/useTheme';

const GanttView = lazy(() => import('@/components/GanttView'));

function Spinner() {
  return (
    <div className="fixed inset-0 bg-bg-primary flex items-center justify-center">
      <div className="w-10 h-10 border-3 border-border-primary border-t-accent rounded-full animate-spin" />
    </div>
  );
}

export default function App() {
  const {
    user,
    loading,
    linearToken,
    linearError,
    signedOutMessage,
    connectLinear,
    signOut,
    refreshLinearToken,
    disconnectLinear,
  } = useAuth();

  // Linear rejected the access token: try a refresh first, and only disconnect
  // if the server says the user has to reconnect. A transient refresh failure
  // keeps the connection (a retry is scheduled in useAuth).
  const handleLinearAuthError = useCallback(async () => {
    let newToken: string | null;
    try {
      newToken = await refreshLinearToken();
    } catch {
      toastError('Could not refresh the Linear connection. Retrying shortly.');
      return;
    }
    if (newToken === null) await disconnectLinear();
  }, [refreshLinearToken, disconnectLinear]);

  const handleSignOut = useCallback(() => {
    void signOut();
  }, [signOut]);

  const handleDisconnectLinear = useCallback(() => {
    void disconnectLinear();
  }, [disconnectLinear]);

  // Initialize theme on app load (applies class to <html> even on auth pages)
  const { theme, setTheme } = useTheme();

  return (
    <>
      {loading ? (
        <Spinner />
      ) : !user ? (
        <SessionExpired {...(signedOutMessage ? { message: signedOutMessage } : {})} />
      ) : !linearToken ? (
        <LinearConnect userEmail={user.email} error={linearError} onConnect={connectLinear} onSignOut={handleSignOut} />
      ) : (
        <Suspense fallback={<Spinner />}>
          <GanttView
            linearToken={linearToken}
            onDisconnectLinear={handleDisconnectLinear}
            onLinearAuthError={handleLinearAuthError}
            onSignOut={handleSignOut}
            theme={theme}
            setTheme={setTheme}
          />
        </Suspense>
      )}
      <ToastContainer />
    </>
  );
}
