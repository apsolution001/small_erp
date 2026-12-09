import { CircleAlert } from 'lucide-react';
import { Link, Outlet, useLocation } from 'react-router';
import { Alert, AlertDescription } from '@/components/ui/alert';
import { Button } from '@/components/ui/button';
import { Separator } from '@/components/ui/separator';
import { isApiError } from '../api/api-error';
import { changePasswordPath, currentTarget } from '../auth/auth-redirects';
import { useLogout } from '../auth/auth.api';
import { UNEXPECTED_ERROR_MESSAGE } from '../forms/server-errors';
import { useAuthenticatedSession } from '../auth/session-context';

/**
 * Starter app frame: header (logged-in user, company, change password, log out) + page. The full
 * ERP shell (sidebar with modules, user menu) replaces this when the first module lands.
 */
export function AppLayout() {
  const { user, company } = useAuthenticatedSession();
  const logout = useLogout();
  const location = useLocation();

  return (
    <div className="flex min-h-svh flex-col">
      <header className="flex h-14 items-center gap-4 px-6">
        <Link to="/" className="font-heading text-lg font-semibold">
          Small ERP
        </Link>
        <div className="ml-auto flex items-center gap-4">
          <div className="flex flex-col text-right text-sm leading-tight">
            <span className="font-medium">{user.name}</span>
            <span className="text-muted-foreground">{company.name}</span>
          </div>
          <Button variant="ghost" size="sm" asChild>
            <Link to={changePasswordPath(currentTarget(location))}>Change password</Link>
          </Button>
          <Button
            variant="outline"
            size="sm"
            disabled={logout.isPending}
            onClick={() => {
              logout.mutate();
            }}
          >
            {logout.isPending ? 'Logging out…' : 'Log out'}
          </Button>
        </div>
      </header>
      <Separator />
      <main className="flex flex-1 flex-col gap-6 p-6">
        {logout.isError && (
          <Alert variant="destructive">
            <CircleAlert />
            <AlertDescription>
              {isApiError(logout.error) ? logout.error.message : UNEXPECTED_ERROR_MESSAGE}
            </AlertDescription>
          </Alert>
        )}
        <Outlet />
      </main>
    </div>
  );
}
