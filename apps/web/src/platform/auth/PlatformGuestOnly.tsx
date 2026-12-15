import { Navigate, Outlet, useSearchParams } from 'react-router';
import { PlatformSessionPending } from './PlatformSessionPending';
import { afterPlatformLoginPath, NEXT_PARAM } from './platform-redirects';
import { usePlatformSession } from './platform-session';

/**
 * Guard of `/platform/login`. A logged-in team member (also right after a successful login, when
 * the session lands in the cache) goes on to the safe `?next=` page, or the dashboard.
 */
export function PlatformGuestOnly() {
  const session = usePlatformSession();
  const [params] = useSearchParams();

  if (session.data === undefined) return <PlatformSessionPending query={session} />;
  if (session.data !== null) {
    return <Navigate replace to={afterPlatformLoginPath(session.data, params.get(NEXT_PARAM))} />;
  }
  return <Outlet />;
}
