import { Button } from '@/components/ui/button';
import { Field, FieldGroup } from '@/components/ui/field';
import { useAppForm } from '../forms/app-form';
import { applyServerFieldErrors } from '../forms/field-errors';
import { FormAlert } from '../forms/FormAlert';
import { serverFormErrors, type ServerFormErrorOptions } from '../forms/server-errors';
import { useSignupResend, useSignupVerify } from './auth.api';
import { OtpCodeField } from './OtpCodeField';
import { ResendCodeButton } from './ResendCodeButton';
import { signupExpiredMessage } from './signup-errors';
import type { SignupProgress } from './signup-progress';
import { SignupStepCard } from './SignupStepCard';

const ERRORS: ServerFormErrorOptions = { fields: ['otp'], codeToField: { otp_invalid: 'otp' } };

/** Step 2: the 6-digit code sent to the email. */
export function SignupCodeStep({
  progress,
  onChange,
  onExpired,
  onChangeEmail,
}: {
  progress: SignupProgress;
  onChange: (progress: SignupProgress) => void;
  onExpired: (message: string) => void;
  onChangeEmail: () => void;
}) {
  const verify = useSignupVerify();
  const resend = useSignupResend();
  const form = useAppForm({
    defaultValues: { otp: '' },
    onSubmit: async ({ value, formApi }) => {
      resend.reset();
      try {
        await verify.mutateAsync({ token: progress.token, otp: value.otp });
        onChange({ ...progress, verified: true });
      } catch (error) {
        const expired = signupExpiredMessage(error);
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
      const resendAt = Date.now() + started.resendAfterSeconds * 1000;
      onChange({ ...progress, token: started.token, sentTo: started.email, resendAt });
    } catch (error) {
      const expired = signupExpiredMessage(error);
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
      description={`We sent a code to ${progress.sentTo}.`}
    >
      <form.AppForm>
        <form.Form>
          <FieldGroup>
            <FormAlert message={formError} />
            <form.AppField name="otp">{() => <OtpCodeField />}</form.AppField>
            <Field>
              <form.SubmitButton label="Verify email" pendingLabel="Checking…" />
              <ResendCodeButton
                key={progress.resendAt}
                resendAt={progress.resendAt}
                pending={resend.isPending}
                onResend={() => void sendAgain()}
              />
              <Button type="button" variant="link" onClick={onChangeEmail}>
                Change email
              </Button>
            </Field>
          </FieldGroup>
        </form.Form>
      </form.AppForm>
    </SignupStepCard>
  );
}
