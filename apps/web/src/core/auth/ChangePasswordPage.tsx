import { useState } from 'react';
import { Navigate, useNavigate, useSearchParams } from 'react-router';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { ACCOUNT_PATHS } from '../account/account.api';
import { FormAlert } from '../forms/FormAlert';
import { serverFormErrors } from '../forms/server-errors';
import { NEXT_PARAM, safeNextPath } from './auth-redirects';
import { useLogout } from './auth.api';
import { ChangePasswordForm } from './ChangePasswordForm';
import { useAuthenticatedSession } from './session-context';

/**
 * `/change-password` (logged in). Forced after an admin reset (`mustChangePassword`): the user can
 * only change the password or log out, then goes on to the safe `next` page, or `/`. Without a
 * pending change the page has moved to Security (`/account/security`), so old links go there.
 */
export function ChangePasswordPage() {
  const { user } = useAuthenticatedSession();
  const logout = useLogout();
  const navigate = useNavigate();
  const [params] = useSearchParams();
  const next = safeNextPath(params.get(NEXT_PARAM));
  // Read once: right after the forced change succeeds the flag clears, and the user must then go
  // on to `next`, not to Security.
  const [forced] = useState(user.mustChangePassword);

  if (!forced) return <Navigate replace to={ACCOUNT_PATHS.security} />;

  const logoutError = logout.isError ? serverFormErrors(logout.error, { fields: [] }).form : null;
  return (
    <Card>
      <CardHeader>
        <CardTitle>Change your password</CardTitle>
        <CardDescription>Your password was reset. Choose a new one to continue.</CardDescription>
      </CardHeader>
      <CardContent>
        <ChangePasswordForm
          onChanged={() => navigate(next, { replace: true })}
          alerts={<FormAlert message={logoutError} />}
          actions={
            <Button
              type="button"
              variant="outline"
              disabled={logout.isPending}
              onClick={() => {
                logout.mutate();
              }}
            >
              {logout.isPending ? 'Logging out…' : 'Log out'}
            </Button>
          }
        />
      </CardContent>
    </Card>
  );
}
