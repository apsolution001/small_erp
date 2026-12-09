import type { SignupRequest } from '@erp/shared';
import { Link, useSearchParams } from 'react-router';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Field, FieldDescription, FieldGroup } from '@/components/ui/field';
import { useAppForm } from '../forms/app-form';
import { applyServerFieldErrors } from '../forms/field-errors';
import { FormAlert } from '../forms/FormAlert';
import { serverFormErrors, type ServerFormErrorOptions } from '../forms/server-errors';
import { loginPath, NEXT_PARAM } from './auth-redirects';
import { useSignup } from './auth.api';

const EMPTY: SignupRequest = { companyName: '', name: '', email: '', mobile: '', password: '' };
const ERRORS: ServerFormErrorOptions = {
  fields: ['companyName', 'name', 'email', 'mobile', 'password'],
  codeToField: { email_taken: 'email' },
};

/**
 * `/signup`: creates the company and its first admin user, then logs in (no email verification).
 * On success the session lands in the cache and `GuestOnly` opens the app.
 */
export function SignupPage() {
  const signup = useSignup();
  const [params] = useSearchParams();
  const form = useAppForm({
    defaultValues: EMPTY,
    onSubmit: async ({ value, formApi }) => {
      try {
        await signup.mutateAsync(value);
      } catch (error) {
        applyServerFieldErrors(formApi, serverFormErrors(error, ERRORS).fields);
      }
    },
  });
  const formError = signup.isError ? serverFormErrors(signup.error, ERRORS).form : null;

  return (
    <Card>
      <CardHeader>
        <CardTitle>Create your account</CardTitle>
        <CardDescription>Set up your company on Small ERP. You will be its admin.</CardDescription>
      </CardHeader>
      <CardContent>
        <form.AppForm>
          <form.Form>
            <FieldGroup>
              <FormAlert message={formError} />
              <form.AppField name="companyName">
                {(field) => (
                  <field.TextField
                    label="Company name"
                    type="text"
                    autoComplete="organization"
                    required
                  />
                )}
              </form.AppField>
              <form.AppField name="name">
                {(field) => (
                  <field.TextField label="Your name" type="text" autoComplete="name" required />
                )}
              </form.AppField>
              <form.AppField name="email">
                {(field) => (
                  <field.TextField label="Email" type="email" autoComplete="email" required />
                )}
              </form.AppField>
              <form.AppField name="mobile">
                {(field) => (
                  <field.TextField label="Mobile (optional)" type="tel" autoComplete="tel" />
                )}
              </form.AppField>
              <form.AppField name="password">
                {(field) => (
                  <field.TextField
                    label="Password"
                    type="password"
                    autoComplete="new-password"
                    required
                  />
                )}
              </form.AppField>
              <Field>
                <form.SubmitButton label="Create account" pendingLabel="Creating account…" />
                <FieldDescription className="text-center">
                  Already have an account?{' '}
                  <Link to={loginPath(params.get(NEXT_PARAM) ?? '')}>Log in</Link>
                </FieldDescription>
              </Field>
            </FieldGroup>
          </form.Form>
        </form.AppForm>
      </CardContent>
    </Card>
  );
}
