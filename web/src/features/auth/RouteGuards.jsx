import { Navigate, useLocation } from 'react-router-dom';
import { useAuth } from './AuthProvider.jsx';
import { PageLoader } from '../../components/ui/Feedback.jsx';
import { Button } from '../../components/ui/Button.jsx';

/** Any authenticated role. */
export function RequireAuth({ children }) {
  const { status, isAuthenticated } = useAuth();
  const location = useLocation();

  if (status === 'loading') return <PageLoader label="Checking your session" />;

  if (status === 'error') {
    return (
      <div className="grid min-h-screen place-items-center bg-zinc-950 px-6">
        <div className="w-full max-w-md space-y-4 rounded-2xl border border-zinc-800 bg-zinc-900 p-6 text-center">
          <h1 className="text-lg font-bold text-white">Cannot reach the server</h1>
          <p className="text-sm text-zinc-400">
            The app could not confirm your session. Check that the API is running, then try again.
          </p>
          <Button onClick={() => window.location.reload()} icon="refresh">
            Retry
          </Button>
        </div>
      </div>
    );
  }

  if (!isAuthenticated) {
    // Remember where the user was going so login can return them there.
    return <Navigate to="/login" replace state={{ from: `${location.pathname}${location.search}` }} />;
  }

  return children;
}

/** Route requiring a specific capability (owner-only screens later on). */
export function RequireCapability({ capability, children }) {
  const { can } = useAuth();
  if (!can(capability)) {
    return (
      <div className="rounded-2xl border border-zinc-800 bg-zinc-900 p-8 text-center">
        <h2 className="text-base font-bold text-white">You do not have access to this section</h2>
        <p className="mt-1 text-sm text-zinc-400">Ask the gym owner to grant you permission.</p>
      </div>
    );
  }
  return children;
}
