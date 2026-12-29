import type { PlatformBillingSettings } from '@erp/shared';
import { CircleAlert, CircleCheck } from 'lucide-react';
import { Alert, AlertDescription } from '@/components/ui/alert';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Field, FieldGroup } from '@/components/ui/field';
import { useAppForm } from '@/core/forms/app-form';
import { applyServerFieldErrors } from '@/core/forms/field-errors';
import { FormAlert } from '@/core/forms/FormAlert';
import { serverFormErrors } from '@/core/forms/server-errors';
import { formatDateTime } from '@/core/page/format';
import { PageHeader } from '@/core/page/PageHeader';
import { PageQueryState } from '@/core/page/PageQueryState';
import { PLATFORM_PATHS } from '../platform-paths';
import {
  BILLING_SETTINGS_ERRORS,
  STATE_OPTIONS,
  toBillingSettingsInput,
  toBillingSettingsValues,
} from './billing-settings-form';
import { useBillingSettings, useSaveBillingSettings } from './billing-settings.api';

type SaveMutation = ReturnType<typeof useSaveBillingSettings>;

/**
 * `/platform/billing-settings`: Cipherverse's own GST details for every subscription invoice.
 * Until they are saved no subscription payment can be taken. Also shows whether the Razorpay
 * keys are set on the server (they are never typed here).
 */
export function BillingSettingsPage() {
  const query = useBillingSettings();
  // Owned by the page: a save remounts the card and its confirmation must survive that.
  const save = useSaveBillingSettings();
  const answer = query.data;

  return (
    <div className="flex max-w-3xl flex-col gap-4">
      <PageHeader
        title="Billing settings"
        description="The seller printed on every subscription GST invoice."
      />
      {answer === undefined ? (
        <PageQueryState query={query} backTo={PLATFORM_PATHS.home} backLabel="Dashboard" />
      ) : (
        <>
          <Alert variant={answer.razorpayConfigured ? 'default' : 'destructive'}>
            {answer.razorpayConfigured ? <CircleCheck /> : <CircleAlert />}
            <AlertDescription>
              {answer.razorpayConfigured
                ? 'Razorpay is connected.'
                : 'Razorpay is not connected: the keys are not set on the server, so organizations cannot pay online.'}
            </AlertDescription>
          </Alert>
          <SellerCard
            key={answer.settings?.updatedAt ?? 'not-saved'}
            settings={answer.settings}
            save={save}
          />
        </>
      )}
    </div>
  );
}

function useSellerForm(settings: PlatformBillingSettings | null, save: SaveMutation) {
  return useAppForm({
    defaultValues: toBillingSettingsValues(settings),
    onSubmit: async ({ value, formApi }) => {
      try {
        await save.mutateAsync(toBillingSettingsInput(value));
      } catch (error) {
        applyServerFieldErrors(formApi, serverFormErrors(error, BILLING_SETTINGS_ERRORS).fields);
      }
    },
  });
}

function SellerCard({
  settings,
  save,
}: {
  settings: PlatformBillingSettings | null;
  save: SaveMutation;
}) {
  const form = useSellerForm(settings, save);
  const saveError = save.isError
    ? serverFormErrors(save.error, BILLING_SETTINGS_ERRORS).form
    : null;

  return (
    <Card>
      <CardHeader>
        <CardTitle>Seller details</CardTitle>
        <CardDescription>
          {settings === null
            ? 'Not saved yet: no subscription payment can be taken until these are saved.'
            : `Last saved on ${formatDateTime(settings.updatedAt)}.`}
        </CardDescription>
      </CardHeader>
      <CardContent>
        <form.AppForm>
          <form.Form>
            <FieldGroup>
              <FormAlert message={saveError} />
              {save.isSuccess && (
                <Alert>
                  <CircleCheck />
                  <AlertDescription>Billing settings saved.</AlertDescription>
                </Alert>
              )}
              <form.AppField name="legalName">
                {(field) => <field.TextField label="Registered name" required />}
              </form.AppField>
              <form.AppField name="gstin">
                {(field) => <field.TextField label="GSTIN" required />}
              </form.AppField>
              <form.AppField name="address">
                {(field) => <field.TextareaField label="Address" required />}
              </form.AppField>
              <form.AppField name="city">
                {(field) => <field.TextField label="City" required />}
              </form.AppField>
              <form.AppField name="stateCode">
                {(field) => (
                  <field.SelectField
                    label="State"
                    options={STATE_OPTIONS}
                    placeholder="Choose a state"
                    required
                  />
                )}
              </form.AppField>
              <form.AppField name="pincode">
                {(field) => <field.TextField label="Pincode" required />}
              </form.AppField>
              <form.AppField name="email">
                {(field) => <field.TextField label="Email" type="email" required />}
              </form.AppField>
              <form.AppField name="sacCode">
                {(field) => (
                  <field.TextField
                    label="SAC code"
                    required
                    description="Service accounting code; confirm it with your accountant."
                  />
                )}
              </form.AppField>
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
