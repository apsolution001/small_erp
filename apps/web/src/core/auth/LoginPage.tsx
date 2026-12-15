import type { LoginRequest } from '@erp/shared';
import { Link, useSearchParams } from 'react-router';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Field, FieldDescription, FieldGroup } from '@/components/ui/field';
import { useAppForm } from '../forms/app-form';
import { applyServerFieldErrors } from '../forms/field-errors';
import { FormAlert } from '../forms/FormAlert';
import { serverFormErrors, type ServerFormErrorOptions } from '../forms/server-errors';
import { NEXT_PARAM, signupPath } from './auth-redirects';
import { useLogin } from './auth.api';
import { useSessionEndMessage } from './session.api';

const EMPTY: LoginRequest = { email: '', password: '' };
const ERRORS: ServerFormErrorOptions = { fields: ['email', 'password'] };

/**
 * `/login`. On success the session lands in the cache and `GuestOnly` opens the `next` page. When
 * the last session ended on its own (organization suspended), the API's message shows until the
 * user tries to log in (the login answer then speaks for itself).
 */
export function LoginPage() {
  const login = useLogin();
  const sessionEndMessage = useSessionEndMessage();
  const [params] = useSearchParams();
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
  const loginError = login.isError ? serverFormErrors(login.error, ERRORS).form : null;
  const formError = login.isIdle ? sessionEndMessage : loginError;

  return (
    <Card>
      <CardHeader>
        <CardTitle>Log in to Small ERP</CardTitle>
        <CardDescription>Enter your email and password.</CardDescription>
      </CardHeader>
      <CardContent>
        <form.AppForm>
          <form.Form>
            <FieldGroup>
              <FormAlert message={formError} />
              <form.AppField name="email">
                {(field) => (
                  <field.TextField label="Email" type="email" autoComplete="email" required />
                )}
              </form.AppField>
              <form.AppField name="password">
                {(field) => (
                  <field.TextField
                    label="Password"
                    type="password"
                    autoComplete="current-password"
                    required
                    description="Forgot your password? Your company admin can reset it, or contact Small ERP support."
                  />
                )}
              </form.AppField>
              <Field>
                <form.SubmitButton label="Log in" pendingLabel="Logging in…" />
                <FieldDescription className="text-center">
                  New to Small ERP?{' '}
                  <Link to={signupPath(params.get(NEXT_PARAM) ?? '')}>Create an account</Link>
                </FieldDescription>
              </Field>
            </FieldGroup>
          </form.Form>
        </form.AppForm>
      </CardContent>
    </Card>
  );
}
