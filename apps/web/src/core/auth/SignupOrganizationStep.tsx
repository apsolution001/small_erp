import { BUSINESS_TYPES, INDIAN_STATES } from '@erp/shared';
import { Button } from '@/components/ui/button';
import { Field, FieldGroup } from '@/components/ui/field';
import { useAppForm } from '../forms/app-form';
import { applyServerFieldErrors } from '../forms/field-errors';
import { FormAlert } from '../forms/FormAlert';
import { recordOptions } from '../forms/select-options';
import { serverFormErrors } from '../forms/server-errors';
import { useSignupComplete } from './auth.api';
import { signupExpiredMessage } from './signup-errors';
import {
  EMPTY_ORGANIZATION,
  ORGANIZATION_ERRORS,
  toOrganizationRequest,
} from './signup-organization-form';
import { SignupStepCard } from './SignupStepCard';
import { SignupWarehouseFields } from './SignupWarehouseFields';

const BUSINESS_OPTIONS = recordOptions(BUSINESS_TYPES);
const STATE_OPTIONS = recordOptions(INDIAN_STATES, { withKey: true });

/** Step 3: the organization. Saving it creates the company and its trial, and logs in. */
export function SignupOrganizationStep({
  token,
  onExpired,
  onChangeEmail,
}: {
  token: string;
  onExpired: (message: string) => void;
  onChangeEmail: () => void;
}) {
  const complete = useSignupComplete();
  const form = useAppForm({
    defaultValues: EMPTY_ORGANIZATION,
    onSubmit: async ({ value, formApi }) => {
      try {
        await complete.mutateAsync({ ...toOrganizationRequest(value), token });
      } catch (error) {
        const expired = signupExpiredMessage(error);
        if (expired !== null) onExpired(expired);
        else {
          applyServerFieldErrors(formApi, serverFormErrors(error, ORGANIZATION_ERRORS).fields);
        }
      }
    },
  });
  const formError = complete.isError
    ? serverFormErrors(complete.error, ORGANIZATION_ERRORS).form
    : null;

  return (
    <SignupStepCard
      step={3}
      title="Set up your organization"
      description="Your email is verified. You will be the admin."
    >
      <form.AppForm>
        <form.Form>
          <FieldGroup>
            <FormAlert message={formError} />
            <form.AppField name="companyName">
              {(field) => (
                <field.TextField label="Company name" autoComplete="organization" required />
              )}
            </form.AppField>
            <form.AppField name="businessType">
              {(field) => (
                <field.SelectField label="Business type" options={BUSINESS_OPTIONS} required />
              )}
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
            <form.AppField name="gstin">
              {(field) => <field.TextField label="GSTIN (optional)" />}
            </form.AppField>
            <SignupWarehouseFields form={form} />
            <Field>
              <form.SubmitButton label="Finish and open Small ERP" pendingLabel="Setting up…" />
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
