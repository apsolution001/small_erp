import { useNavigate, useSearchParams } from 'react-router';
import { Field, FieldGroup } from '@/components/ui/field';
import { useAppForm } from '../forms/app-form';
import { applyServerFieldErrors } from '../forms/field-errors';
import { FormAlert } from '../forms/FormAlert';
import { serverFormErrors, type ServerFormErrorOptions } from '../forms/server-errors';
import { loginPath, NEXT_PARAM, type LoginPageState } from './auth-redirects';
import { usePasswordResetComplete } from './auth.api';
import { resetExpiredMessage } from './password-reset-errors';
import type { PasswordResetProgress } from './password-reset-progress';
import { SignupStepCard } from './SignupStepCard';

const ERRORS: ServerFormErrorOptions = { fields: ['newPassword'] };

/** Step 3: the new password. Then the login page, which says that it changed. */
export function ForgotPasswordNewStep({
  progress,
  onExpired,
}: {
  progress: PasswordResetProgress;
  onExpired: (message: string) => void;
}) {
  const complete = usePasswordResetComplete();
  const navigate = useNavigate();
  const [params] = useSearchParams();
  const form = useAppForm({
    defaultValues: { newPassword: '' },
    onSubmit: async ({ value, formApi }) => {
      try {
        await complete.mutateAsync({ token: progress.token, newPassword: value.newPassword });
      } catch (error) {
        const expired = resetExpiredMessage(error);
        if (expired !== null) onExpired(expired);
        else applyServerFieldErrors(formApi, serverFormErrors(error, ERRORS).fields);
        return;
      }
      const state: LoginPageState = { passwordReset: true };
      await navigate(loginPath(params.get(NEXT_PARAM) ?? ''), { replace: true, state });
    },
  });
  const formError = complete.isError ? serverFormErrors(complete.error, ERRORS).form : null;

  return (
    <SignupStepCard
      step={3}
      title="Set a new password"
      description="You will be logged out on every device."
    >
      <form.AppForm>
        <form.Form>
          {/* Tells password managers which account the new password belongs to. */}
          <input type="email" autoComplete="username" value={progress.email} readOnly hidden />
          <FieldGroup>
            <FormAlert message={formError} />
            <form.AppField name="newPassword">
              {(field) => (
                <field.PasswordField label="New password" autoComplete="new-password" required />
              )}
            </form.AppField>
            <Field>
              <form.SubmitButton label="Save password" pendingLabel="Saving…" />
            </Field>
          </FieldGroup>
        </form.Form>
      </form.AppForm>
    </SignupStepCard>
  );
}
