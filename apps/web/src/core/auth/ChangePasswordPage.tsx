import type { ChangePasswordRequest } from '@erp/shared';
import { Link, useNavigate, useSearchParams } from 'react-router';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Field, FieldGroup } from '@/components/ui/field';
import { useAppForm } from '../forms/app-form';
import { applyServerFieldErrors } from '../forms/field-errors';
import { FormAlert } from '../forms/FormAlert';
import { serverFormErrors, type ServerFormErrorOptions } from '../forms/server-errors';
import { NEXT_PARAM, safeNextPath } from './auth-redirects';
import { useChangePassword, useLogout } from './auth.api';
import { useAuthenticatedSession } from './session-context';

const EMPTY: ChangePasswordRequest = { currentPassword: '', newPassword: '' };
const ERRORS: ServerFormErrorOptions = { fields: ['currentPassword', 'newPassword'] };

/**
 * `/change-password` (logged in). Forced after an admin reset (`mustChangePassword`): the user can
 * only change the password or log out. Otherwise opened from the app header and can be cancelled.
 * Afterwards the user goes on to the safe `next` page, or `/`.
 */
export function ChangePasswordPage() {
  const { user } = useAuthenticatedSession();
  const changePassword = useChangePassword();
  const logout = useLogout();
  const navigate = useNavigate();
  const [params] = useSearchParams();
  const next = safeNextPath(params.get(NEXT_PARAM));
  const form = useAppForm({
    defaultValues: EMPTY,
    onSubmit: async ({ value, formApi }) => {
      try {
        await changePassword.mutateAsync(value);
      } catch (error) {
        applyServerFieldErrors(formApi, serverFormErrors(error, ERRORS).fields);
        return;
      }
      await navigate(next, { replace: true });
    },
  });
  const formError = changePassword.isError
    ? serverFormErrors(changePassword.error, ERRORS).form
    : null;
  const logoutError = logout.isError ? serverFormErrors(logout.error, { fields: [] }).form : null;

  return (
    <Card>
      <CardHeader>
        <CardTitle>Change your password</CardTitle>
        <CardDescription>
          {user.mustChangePassword
            ? 'Your company admin has reset your password. Choose a new password to continue.'
            : 'Enter your current password, then choose a new one.'}
        </CardDescription>
      </CardHeader>
      <CardContent>
        <form.AppForm>
          <form.Form>
            {/* Tells password managers which account the new password belongs to. */}
            <input type="email" autoComplete="username" value={user.email} readOnly hidden />
            <FieldGroup>
              <FormAlert message={formError} />
              <FormAlert message={logoutError} />
              <form.AppField name="currentPassword">
                {(field) => (
                  <field.TextField
                    label={user.mustChangePassword ? 'Temporary password' : 'Current password'}
                    type="password"
                    autoComplete="current-password"
                    required
                  />
                )}
              </form.AppField>
              <form.AppField name="newPassword">
                {(field) => (
                  <field.TextField
                    label="New password"
                    type="password"
                    autoComplete="new-password"
                    required
                  />
                )}
              </form.AppField>
              <Field>
                <form.SubmitButton label="Change password" pendingLabel="Changing password…" />
                {user.mustChangePassword ? (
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
                ) : (
                  <Button variant="outline" asChild>
                    <Link to={next}>Cancel</Link>
                  </Button>
                )}
              </Field>
            </FieldGroup>
          </form.Form>
        </form.AppForm>
      </CardContent>
    </Card>
  );
}
