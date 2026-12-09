import { Navigate, Outlet, useLocation } from 'react-router';
import { changePasswordPath, currentTarget, loginPath } from './auth-redirects';
import { SessionPending } from './components/SessionPending';
import { SessionContext } from './session-context';
import { useSession } from './session.api';

/**
 * Guard of every logged-in route. Logged out → `/login?next=<this page>`. While the password must
 * be changed (after an admin reset) → `/change-password?next=<this page>`, except on the
 * change-password route itself (`passwordChangeRoute`). The API enforces the same rules; this
 * only keeps the user off pages that would fail.
 */
export function RequireSession({ passwordChangeRoute = false }: { passwordChangeRoute?: boolean }) {
  const session = useSession();
  const location = useLocation();

  if (session.data === undefined) return <SessionPending query={session} />;
  if (session.data === null) {
    return <Navigate replace to={loginPath(currentTarget(location))} />;
  }
  if (session.data.user.mustChangePassword && !passwordChangeRoute) {
    return <Navigate replace to={changePasswordPath(currentTarget(location))} />;
  }
  return (
    <SessionContext value={session.data}>
      <Outlet />
    </SessionContext>
  );
}
