import type { PlatformEmailSettings } from '@erp/shared';
import { CircleAlert, CircleCheck } from 'lucide-react';
import { Alert, AlertDescription } from '@/components/ui/alert';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Field, FieldGroup } from '@/components/ui/field';
import { useAppForm } from '@/core/forms/app-form';
import { applyServerFieldErrors } from '@/core/forms/field-errors';
import { FormAlert } from '@/core/forms/FormAlert';
import { serverFormErrors } from '@/core/forms/server-errors';
import { PageHeader } from '@/core/page/PageHeader';
import { PageQueryState } from '@/core/page/PageQueryState';
import { PLATFORM_PATHS } from '../platform-paths';
import {
  EMAIL_SETTINGS_ERRORS,
  lastSavedText,
  passwordDescription,
  portForSecurity,
  SECURITY_OPTIONS,
  toEmailSettingsValues,
} from './email-settings-form';
import { useEmailSettings, useSaveEmailSettings } from './email-settings.api';
import { ProviderHints } from './ProviderHints';
import { TestEmailCard } from './TestEmailCard';

type SaveMutation = ReturnType<typeof useSaveEmailSettings>;

/**
 * `/platform/email-settings`: the ONE SMTP account the whole app sends email through (Google,
 * ZeptoMail or any provider), then a test email through the saved settings. The password is never
 * shown: once saved, leaving the field empty keeps it.
 */
export function EmailSettingsPage() {
  const settingsQuery = useEmailSettings();
  // Owned by the page, not the card: a save remounts the card (new `updatedAt`, fresh form values
  // and an empty password field) and its confirmation must survive that.
  const saveMutation = useSaveEmailSettings();
  const settings = settingsQuery.data;

  return (
    <div className="flex max-w-3xl flex-col gap-4">
      <PageHeader
        title="Email settings"
        description="The SMTP account every email of the app is sent from."
      />
      {settings === undefined ? (
        <PageQueryState query={settingsQuery} backTo={PLATFORM_PATHS.home} backLabel="Dashboard" />
      ) : (
        <>
          <SmtpSettingsCard
            key={settings.updatedAt ?? 'not-configured'}
            settings={settings}
            saveMutation={saveMutation}
          />
          <ProviderHints />
          <TestEmailCard configured={settings.configured} />
        </>
      )}
    </div>
  );
}

function SmtpSettingsCard({
  settings,
  saveMutation,
}: {
  settings: PlatformEmailSettings;
  saveMutation: SaveMutation;
}) {
  const form = useAppForm({
    defaultValues: toEmailSettingsValues(settings),
    onSubmit: async ({ value, formApi }) => {
      try {
        await saveMutation.mutateAsync(value);
      } catch (error) {
        applyServerFieldErrors(formApi, serverFormErrors(error, EMAIL_SETTINGS_ERRORS).fields);
      }
    },
  });
  const saveError = saveMutation.isError
    ? serverFormErrors(saveMutation.error, EMAIL_SETTINGS_ERRORS).form
    : null;
  const passwordRequired = !settings.passwordSet || settings.passwordNeedsReentry;

  return (
    <Card>
      <CardHeader>
        <CardTitle>SMTP server</CardTitle>
        <CardDescription>{lastSavedText(settings)}</CardDescription>
      </CardHeader>
      <CardContent>
        <form.AppForm>
          <form.Form>
            <FieldGroup>
              <FormAlert message={saveError} />
              {saveMutation.isSuccess && (
                <Alert>
                  <CircleCheck />
                  <AlertDescription>
                    Email settings saved. Send a test email to check them.
                  </AlertDescription>
                </Alert>
              )}
              {settings.passwordNeedsReentry && (
                <Alert variant="destructive">
                  <CircleAlert />
                  <AlertDescription>
                    The saved password can no longer be read by the server (its key changed). Enter
                    the password again and save, or no email can be sent.
                  </AlertDescription>
                </Alert>
              )}
              <div className="grid gap-4 sm:grid-cols-2">
                <form.AppField name="host">
                  {(field) => (
                    <field.TextField label="SMTP server" placeholder="smtp.gmail.com" required />
                  )}
                </form.AppField>
                <form.AppField
                  name="security"
                  listeners={{
                    onChange: ({ value }) => {
                      const port = portForSecurity(form.getFieldValue('port'), value);
                      if (port !== null) form.setFieldValue('port', port);
                    },
                  }}
                >
                  {(field) => (
                    <field.SelectField label="Security" options={SECURITY_OPTIONS} required />
                  )}
                </form.AppField>
                <form.AppField name="port">
                  {(field) => <field.NumberField label="Port" decimals={0} required />}
                </form.AppField>
                <form.AppField name="username">
                  {(field) => <field.TextField label="Username" required />}
                </form.AppField>
                <form.AppField name="password">
                  {(field) => (
                    <field.TextField
                      label="Password"
                      type="password"
                      autoComplete="new-password"
                      required={passwordRequired}
                      description={passwordDescription(settings)}
                    />
                  )}
                </form.AppField>
              </div>
              <div className="grid gap-4 sm:grid-cols-2">
                <form.AppField name="fromAddress">
                  {(field) => (
                    <field.TextField
                      label="From address"
                      type="email"
                      placeholder="noreply@yourdomain.com"
                      required
                      description="An address this SMTP account is allowed to send as."
                    />
                  )}
                </form.AppField>
                <form.AppField name="fromName">
                  {(field) => (
                    <field.TextField label="From name" placeholder="Small ERP" required />
                  )}
                </form.AppField>
              </div>
              <Field orientation="horizontal">
                <form.SubmitButton label="Save settings" pendingLabel="Saving…" />
              </Field>
            </FieldGroup>
          </form.Form>
        </form.AppForm>
      </CardContent>
    </Card>
  );
}
