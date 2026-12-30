import { Link, useSearchParams } from 'react-router';
import { Field, FieldDescription, FieldGroup } from '@/components/ui/field';
import { useAppForm } from '../forms/app-form';
import { applyServerFieldErrors } from '../forms/field-errors';
import { FormAlert } from '../forms/FormAlert';
import { serverFormErrors, type ServerFormErrorOptions } from '../forms/server-errors';
import { loginPath, NEXT_PARAM } from './auth-redirects';
import { usePasswordResetStart } from './auth.api';
import { resetProgressOf, type PasswordResetProgress } from './password-reset-progress';
import { SignupStepCard } from './SignupStepCard';

const ERRORS: ServerFormErrorOptions = { fields: ['email'] };

/** Step 1: the account's email. The answer never tells whether it has an account. */
export function ForgotPasswordEmailStep({
  email,
  notice,
  onStarted,
}: {
  email: string;
  /** Why the reset is back at step 1. */
  notice: string | null;
  onStarted: (progress: PasswordResetProgress) => void;
}) {
  const start = usePasswordResetStart();
  const [params] = useSearchParams();
  const form = useAppForm({
    defaultValues: { email },
    onSubmit: async ({ value, formApi }) => {
      try {
        onStarted(resetProgressOf(await start.mutateAsync(value), Date.now()));
      } catch (error) {
        applyServerFieldErrors(formApi, serverFormErrors(error, ERRORS).fields);
      }
    },
  });
  const formError = start.isError ? serverFormErrors(start.error, ERRORS).form : notice;

  return (
    <SignupStepCard
      step={1}
      title="Forgot your password?"
      description="Enter your email. We will send you a code."
    >
      <form.AppForm>
        <form.Form>
          <FieldGroup>
            <FormAlert message={formError} />
            <form.AppField name="email">
              {(field) => (
                <field.TextField label="Email" type="email" autoComplete="email" required />
              )}
            </form.AppField>
            <Field>
              <form.SubmitButton label="Send code" pendingLabel="Sending code…" />
              <FieldDescription className="text-center">
                <Link to={loginPath(params.get(NEXT_PARAM) ?? '')}>Back to log in</Link>
              </FieldDescription>
            </Field>
          </FieldGroup>
        </form.Form>
      </form.AppForm>
    </SignupStepCard>
  );
}
