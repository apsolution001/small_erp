import type { PlatformChangePasswordRequest } from '@erp/shared';
import { useState } from 'react';
import { Link, useNavigate, useSearchParams } from 'react-router';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Field, FieldGroup } from '@/components/ui/field';
import { useAppForm } from '@/core/forms/app-form';
import { applyServerFieldErrors } from '@/core/forms/field-errors';
import { FormAlert } from '@/core/forms/FormAlert';
import { serverFormErrors, type ServerFormErrorOptions } from '@/core/forms/server-errors';
import { usePlatformChangePassword, usePlatformLogout } from './platform-auth.api';
import { NEXT_PARAM, safePlatformNext } from './platform-redirects';
import { usePlatformUser } from './platform-session-context';

const EMPTY: PlatformChangePasswordRequest = { currentPassword: '', newPassword: '' };
const ERRORS: ServerFormErrorOptions = { fields: ['currentPassword', 'newPassword'] };

/**
 * `/platform/change-password`. Forced while the temporary password from `platform:create-user` is
 * still in use (`mustChangePassword`): the team member can only change it or log out, then goes on
 * to the safe `next` page. Also opened from the user menu to change the password any time; then a
 * Back link returns to the dashboard.
 */
export function PlatformChangePasswordPage() {
  const user = usePlatformUser();
  const logout = usePlatformLogout();
  const changePassword = usePlatformChangePassword();
  const navigate = useNavigate();
  const [params] = useSearchParams();
  const next = safePlatformNext(params.get(NEXT_PARAM));
  // Read once: right after the forced change succeeds the flag clears, and the page must still
  // continue to `next` instead of switching to its optional form.
  const [forced] = useState(user.mustChangePassword);

  const form = useAppForm({
    defaultValues: EMPTY,
    onSubmit: async ({ value, formApi }) => {
      try {
        await changePassword.mutateAsync(value);
      } catch (error) {
        applyServerFieldErrors(formApi, serverFormErrors(error, ERRORS).fields);
        return;
      }
      formApi.reset();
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
          {forced
            ? 'You are using a temporary password. Choose a new one to continue.'
            : 'Choose a new password for your platform account.'}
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
                    label={forced ? 'Temporary password' : 'Current password'}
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
                {forced ? (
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
                  <Button type="button" variant="outline" asChild>
                    <Link to={next}>Back</Link>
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
