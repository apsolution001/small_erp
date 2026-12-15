import type { PlatformLoginRequest } from '@erp/shared';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Field, FieldGroup } from '@/components/ui/field';
import { useAppForm } from '@/core/forms/app-form';
import { applyServerFieldErrors } from '@/core/forms/field-errors';
import { FormAlert } from '@/core/forms/FormAlert';
import { serverFormErrors, type ServerFormErrorOptions } from '@/core/forms/server-errors';
import { usePlatformLogin } from './platform-auth.api';

const EMPTY: PlatformLoginRequest = { email: '', password: '' };
const ERRORS: ServerFormErrorOptions = { fields: ['email', 'password'] };

/**
 * `/platform/login`: the Cipherverse team's own login (not an organization login, no sign-up).
 * On success the session lands in the platform cache and `PlatformGuestOnly` opens the `next` page.
 */
export function PlatformLoginPage() {
  const login = usePlatformLogin();
  const form = useAppForm({
    defaultValues: EMPTY,
    onSubmit: async ({ value, formApi }) => {
      try {
        await login.mutateAsync(value);
      } catch (error) {
        applyServerFieldErrors(formApi, serverFormErrors(error, ERRORS).fields);
      }
    },
  });
  const formError = login.isError ? serverFormErrors(login.error, ERRORS).form : null;

  return (
    <Card>
      <CardHeader>
        <CardTitle>Small ERP platform admin</CardTitle>
        <CardDescription>For the Cipherverse team. Log in with your team account.</CardDescription>
      </CardHeader>
      <CardContent>
        <form.AppForm>
          <form.Form>
            <FieldGroup>
              <FormAlert message={formError} />
              <form.AppField name="email">
                {(field) => (
                  <field.TextField label="Email" type="email" autoComplete="username" required />
                )}
              </form.AppField>
              <form.AppField name="password">
                {(field) => (
                  <field.TextField
                    label="Password"
                    type="password"
                    autoComplete="current-password"
                    required
                  />
                )}
              </form.AppField>
              <Field>
                <form.SubmitButton label="Log in" pendingLabel="Logging in…" />
              </Field>
            </FieldGroup>
          </form.Form>
        </form.AppForm>
      </CardContent>
    </Card>
  );
}
