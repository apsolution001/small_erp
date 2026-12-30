import { Button } from '@/components/ui/button';
import { Field, FieldDescription, FieldGroup } from '@/components/ui/field';
import { useAppForm } from '../forms/app-form';
import { applyServerFieldErrors } from '../forms/field-errors';
import { FormAlert } from '../forms/FormAlert';
import { serverFormErrors, type ServerFormErrorOptions } from '../forms/server-errors';
import { usePasswordResetResend, usePasswordResetVerify } from './auth.api';
import { OtpCodeField } from './OtpCodeField';
import { resetExpiredMessage } from './password-reset-errors';
import { resetProgressOf, type PasswordResetProgress } from './password-reset-progress';
import { ResendCodeButton } from './ResendCodeButton';
import { SignupStepCard } from './SignupStepCard';

const ERRORS: ServerFormErrorOptions = { fields: ['otp'], codeToField: { otp_invalid: 'otp' } };

/** Step 2: the 6-digit code, sent only if the email has an account. */
export function ForgotPasswordCodeStep({
  progress,
  onChange,
  onExpired,
  onChangeEmail,
}: {
  progress: PasswordResetProgress;
  onChange: (progress: PasswordResetProgress) => void;
  onExpired: (message: string) => void;
  onChangeEmail: () => void;
}) {
  const verify = usePasswordResetVerify();
  const resend = usePasswordResetResend();
  const form = useAppForm({
    defaultValues: { otp: '' },
    onSubmit: async ({ value, formApi }) => {
      resend.reset();
      try {
        await verify.mutateAsync({ token: progress.token, otp: value.otp });
        onChange({ ...progress, verified: true });
      } catch (error) {
        const expired = resetExpiredMessage(error);
        if (expired !== null) onExpired(expired);
        else applyServerFieldErrors(formApi, serverFormErrors(error, ERRORS).fields);
      }
    },
  });

  const sendAgain = async () => {
    verify.reset();
    try {
      const started = await resend.mutateAsync(progress.token);
      form.reset();
      onChange(resetProgressOf(started, Date.now()));
    } catch (error) {
      const expired = resetExpiredMessage(error);
      // Other failures show in the alert above the field.
      if (expired !== null) onExpired(expired);
    }
  };

  const failed = resend.error ?? verify.error;
  const formError = failed === null ? null : serverFormErrors(failed, ERRORS).form;

  return (
    <SignupStepCard
      step={2}
      title="Check your email"
      description={`If ${progress.email} has an account, we sent a code to it.`}
    >
      <form.AppForm>
        <form.Form>
          <FieldGroup>
            <FormAlert message={formError} />
            <form.AppField name="otp">{() => <OtpCodeField />}</form.AppField>
            <Field>
              <form.SubmitButton label="Verify code" pendingLabel="Checking…" />
              <ResendCodeButton
                key={progress.resendAt}
                resendAt={progress.resendAt}
                pending={resend.isPending}
                onResend={() => void sendAgain()}
              />
              <Button type="button" variant="link" onClick={onChangeEmail}>
                Change email
              </Button>
              <FieldDescription className="text-center">
                No code? Check your spam folder, or ask your company admin to reset your password.
              </FieldDescription>
            </Field>
          </FieldGroup>
        </form.Form>
      </form.AppForm>
    </SignupStepCard>
  );
}
