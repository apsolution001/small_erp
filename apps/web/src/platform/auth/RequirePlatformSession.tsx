import { Navigate, Outlet, useLocation } from 'react-router';
import { PlatformSessionPending } from './PlatformSessionPending';
import {
  currentPlatformTarget,
  platformChangePasswordPath,
  platformLoginPath,
} from './platform-redirects';
import { PlatformSessionContext } from './platform-session-context';
import { usePlatformSession } from './platform-session';

/**
 * Guard of every logged-in platform route. Logged out → `/platform/login?next=<this page>`. While
 * the temporary password from `platform:create-user` must be changed →
 * `/platform/change-password?next=<this page>`, except on that route itself
 * (`passwordChangeRoute`). The API enforces the same rules (403 `password_change_required`); this
 * only keeps the team member off pages that would fail.
 */
export function RequirePlatformSession({
  passwordChangeRoute = false,
}: {
  passwordChangeRoute?: boolean;
}) {
  const session = usePlatformSession();
  const location = useLocation();

  if (session.data === undefined) return <PlatformSessionPending query={session} />;
  if (session.data === null) {
    return <Navigate replace to={platformLoginPath(currentPlatformTarget(location))} />;
  }
  if (session.data.user.mustChangePassword && !passwordChangeRoute) {
    return <Navigate replace to={platformChangePasswordPath(currentPlatformTarget(location))} />;
  }
  return (
    <PlatformSessionContext value={session.data}>
      <Outlet />
    </PlatformSessionContext>
  );
}

/** The change-password route: logged in, also while the password must be changed. */
export function RequirePlatformSessionForPasswordChange() {
  return <RequirePlatformSession passwordChangeRoute />;
}
