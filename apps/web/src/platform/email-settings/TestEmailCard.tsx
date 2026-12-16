import type { PlatformEmailTestInput } from '@erp/shared';
import { CircleAlert, CircleCheck } from 'lucide-react';
import { Alert, AlertDescription } from '@/components/ui/alert';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Field, FieldGroup } from '@/components/ui/field';
import { useAppForm } from '@/core/forms/app-form';
import { applyServerFieldErrors } from '@/core/forms/field-errors';
import { FormAlert } from '@/core/forms/FormAlert';
import { serverFormErrors, type ServerFormErrorOptions } from '@/core/forms/server-errors';
import { usePlatformUser } from '../auth/platform-session-context';
import { useSendTestEmail } from './email-settings.api';

const TEST_ERRORS: ServerFormErrorOptions = { fields: ['to'] };

/**
 * Sends one test email through the SAVED settings (save first). The answer shows below the
 * button: sent, or the SMTP server's reason. Starts with the team member's own address.
 */
export function TestEmailCard({ configured }: { configured: boolean }) {
  const user = usePlatformUser();
  const sendTest = useSendTestEmail();

  const form = useAppForm({
    defaultValues: { to: user.email } satisfies PlatformEmailTestInput,
    onSubmit: async ({ value, formApi }) => {
      try {
        await sendTest.mutateAsync(value);
      } catch (error) {
        applyServerFieldErrors(formApi, serverFormErrors(error, TEST_ERRORS).fields);
      }
    },
  });
  const requestError = sendTest.isError ? serverFormErrors(sendTest.error, TEST_ERRORS).form : null;
  const result = sendTest.data;

  return (
    <Card>
      <CardHeader>
        <CardTitle>Send test email</CardTitle>
        <CardDescription>
          {configured
            ? 'Sends one email through the saved settings. Save any change first.'
            : 'Save the SMTP settings first.'}
        </CardDescription>
      </CardHeader>
      <CardContent>
        <form.AppForm>
          <form.Form>
            <FieldGroup>
              <FormAlert message={requestError} />
              <form.AppField name="to">
                {(field) => (
                  <field.TextField
                    label="Send to"
                    type="email"
                    autoComplete="email"
                    required
                    disabled={!configured}
                  />
                )}
              </form.AppField>
              {configured && (
                <Field orientation="horizontal">
                  <form.SubmitButton label="Send test email" pendingLabel="Sending…" />
                </Field>
              )}
              {result !== undefined && (
                <Alert variant={result.ok ? 'default' : 'destructive'}>
                  {result.ok ? <CircleCheck /> : <CircleAlert />}
                  <AlertDescription>{result.message}</AlertDescription>
                </Alert>
              )}
            </FieldGroup>
          </form.Form>
        </form.AppForm>
      </CardContent>
    </Card>
  );
}
