import { Navigate, Outlet, useSearchParams } from 'react-router';
import { afterLoginPath, NEXT_PARAM } from './auth-redirects';
import { SessionPending } from './components/SessionPending';
import { useSession } from './session.api';

/**
 * Guard of the login, sign-up and forgot-password pages. A logged-in user (also right after a successful login or
 * sign-up, when the session lands in the cache) goes on to the safe `?next=` page, or `/`.
 */
export function GuestOnly() {
  const session = useSession();
  const [params] = useSearchParams();

  if (session.data === undefined) return <SessionPending query={session} />;
  if (session.data !== null) {
    return <Navigate replace to={afterLoginPath(session.data, params.get(NEXT_PARAM))} />;
  }
  return <Outlet />;
}
