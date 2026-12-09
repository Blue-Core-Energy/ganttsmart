import { lazy, Suspense, useCallback } from 'react';
import { backend } from '@/backend';
import LinearConnect from '@/components/LinearConnect';
import SessionExpired from '@/components/SessionExpired';
import ToastContainer from '@/components/Toast';
import { toastError } from '@/components/toastStore';
import { useTheme } from '@/hooks/useTheme';

const GanttView = lazy(() => import('@/components/GanttView'));

function Spinner() {
  return (
    <div
      role="status"
      aria-live="polite"
      aria-label="Loading"
      className="fixed inset-0 bg-bg-primary flex items-center justify-center"
    >
      <div
        aria-hidden="true"
        className="w-10 h-10 border-3 border-border-primary border-t-accent rounded-full animate-spin"
      />
      <span className="sr-only">Loading…</span>
    </div>
  );
}

export default function App() {
  const {
    user,
    loading,
    linearConnected,
    linearError,
    signedOutMessage,
    connectLinear,
    signOut,
    refreshLinearConnection,
    disconnectLinear,
  } = backend.useAuth();

  // Linear rejected the access token: try a refresh first, and only disconnect
  // if the server says the user has to reconnect. A transient refresh failure
  // keeps the connection.
  const handleLinearAuthError = useCallback(async () => {
    let connected: boolean;
    try {
      connected = await refreshLinearConnection();
    } catch {
      toastError('Could not refresh the Linear connection. Retrying shortly.');
      return;
    }
    if (!connected) await disconnectLinear();
  }, [refreshLinearConnection, disconnectLinear]);

  // Initialize theme on app load (applies class to <html> even on auth pages)
  const { theme, setTheme } = useTheme();

  return (
    <>
      {loading ? (
        <Spinner />
      ) : !user ? (
        <SessionExpired {...(signedOutMessage ? { message: signedOutMessage } : {})} />
      ) : !linearConnected ? (
        <LinearConnect userEmail={user.email} error={linearError} onConnect={connectLinear} onSignOut={signOut} />
      ) : (
        <Suspense fallback={<Spinner />}>
          <GanttView
            onDisconnectLinear={disconnectLinear}
            onLinearAuthError={handleLinearAuthError}
            onSignOut={signOut}
            theme={theme}
            setTheme={setTheme}
          />
        </Suspense>
      )}
      <ToastContainer />
    </>
  );
}
