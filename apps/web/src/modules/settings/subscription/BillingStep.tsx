import type { BillingDetails } from '@erp/shared';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { FieldGroup } from '@/components/ui/field';
import { useAppForm } from '@/core/forms/app-form';
import { applyServerFieldErrors } from '@/core/forms/field-errors';
import { FormAlert } from '@/core/forms/FormAlert';
import { serverFormErrors, type ServerFormErrorOptions } from '@/core/forms/server-errors';
import { useSaveBillingDetails } from './checkout.api';
import { BILLING_FIELDS, STATE_OPTIONS, toBillingInput, toBillingValues } from './choose-plan-form';

const ERRORS: ServerFormErrorOptions = { fields: BILLING_FIELDS };

/** Step 2: who the GST invoice is made out to; saved before the price is worked out. */
export function BillingStep({
  details,
  onBack,
  onNext,
}: {
  details: BillingDetails;
  onBack: () => void;
  onNext: () => void;
}) {
  const save = useSaveBillingDetails();
  const form = useAppForm({
    defaultValues: toBillingValues(details),
    onSubmit: async ({ value, formApi }) => {
      try {
        await save.mutateAsync(toBillingInput(value));
      } catch (error) {
        applyServerFieldErrors(formApi, serverFormErrors(error, ERRORS).fields);
        return;
      }
      onNext();
    },
  });
  const formError = save.isError ? serverFormErrors(save.error, ERRORS).form : null;

  return (
    <Card>
      <CardHeader>
        <CardTitle>2. Billing details</CardTitle>
        <CardDescription>These are printed on your GST invoice.</CardDescription>
      </CardHeader>
      <CardContent>
        <form.AppForm>
          <form.Form>
            <FieldGroup>
              <FormAlert message={formError} />
              <form.AppField name="name">
                {(field) => <field.TextField label="Billing name" required />}
              </form.AppField>
              <form.AppField name="email">
                {(field) => <field.TextField label="Email" type="email" required />}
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
              <form.AppField name="gstin">
                {(field) => <field.TextField label="GSTIN (optional)" />}
              </form.AppField>
              <div className="flex gap-2">
                <form.SubmitButton label="Continue" pendingLabel="Saving…" />
                <Button type="button" variant="outline" onClick={onBack}>
                  Back
                </Button>
              </div>
            </FieldGroup>
          </form.Form>
        </form.AppForm>
      </CardContent>
    </Card>
  );
}
