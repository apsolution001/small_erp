import type { SignupStartInput } from '@erp/shared';
import { Link, useSearchParams } from 'react-router';
import { Field, FieldDescription, FieldGroup } from '@/components/ui/field';
import { useAppForm } from '../forms/app-form';
import { applyServerFieldErrors } from '../forms/field-errors';
import { FormAlert } from '../forms/FormAlert';
import { serverFormErrors, type ServerFormErrorOptions } from '../forms/server-errors';
import { loginPath, NEXT_PARAM } from './auth-redirects';
import { useSignupStart } from './auth.api';
import { progressFromStart, type SignupDetails, type SignupProgress } from './signup-progress';
import { SignupStepCard } from './SignupStepCard';

const ERRORS: ServerFormErrorOptions = {
  fields: ['name', 'email', 'mobile', 'password'],
  codeToField: { email_taken: 'email' },
};

/** Step 1: name, work email, mobile and password. Sends the code to the email. */
export function SignupDetailsStep({
  details,
  notice,
  onStarted,
}: {
  details: SignupDetails;
  /** Why the sign-up is back at step 1. */
  notice: string | null;
  onStarted: (progress: SignupProgress) => void;
}) {
  const start = useSignupStart();
  const [params] = useSearchParams();
  const defaultValues: SignupStartInput = { ...details, password: '' };
  const form = useAppForm({
    defaultValues,
    onSubmit: async ({ value, formApi }) => {
      try {
        const started = await start.mutateAsync(value);
        const typed = { name: value.name, email: value.email, mobile: value.mobile };
        onStarted(progressFromStart(typed, started, Date.now()));
      } catch (error) {
        applyServerFieldErrors(formApi, serverFormErrors(error, ERRORS).fields);
      }
    },
  });
  const formError = start.isError ? serverFormErrors(start.error, ERRORS).form : notice;

  return (
    <SignupStepCard
      step={1}
      title="Create your account"
      description="14-day free trial. No payment details needed."
    >
      <form.AppForm>
        <form.Form>
          <FieldGroup>
            <FormAlert message={formError} />
            <form.AppField name="name">
              {(field) => (
                <field.TextField label="Your name" type="text" autoComplete="name" required />
              )}
            </form.AppField>
            <form.AppField name="email">
              {(field) => (
                <field.TextField label="Work email" type="email" autoComplete="email" required />
              )}
            </form.AppField>
            <form.AppField name="mobile">
              {(field) => <field.TextField label="Mobile" type="tel" autoComplete="tel" required />}
            </form.AppField>
            <form.AppField name="password">
              {(field) => (
                <field.PasswordField label="Password" autoComplete="new-password" required />
              )}
            </form.AppField>
            <Field>
              <form.SubmitButton label="Start 14-day free trial" pendingLabel="Sending code…" />
              <FieldDescription className="text-center">
                Already have an account?{' '}
                <Link to={loginPath(params.get(NEXT_PARAM) ?? '')}>Log in</Link>
              </FieldDescription>
            </Field>
          </FieldGroup>
        </form.Form>
      </form.AppForm>
    </SignupStepCard>
  );
}
