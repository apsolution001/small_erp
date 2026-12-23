import { INDIAN_STATES, type LeadDetail } from '@erp/shared';
import { useState } from 'react';
import { Link, useNavigate, useSearchParams } from 'react-router';
import { ContactPersonsEditor } from '@/components/contact-persons/ContactPersonsEditor';
import type { DuplicateExclude } from '@/components/duplicate-warning/contact-duplicates.api';
import { DuplicateCheckedTextField } from '@/components/duplicate-warning/DuplicateCheckedTextField';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { FieldGroup } from '@/components/ui/field';
import { useAppForm } from '@/core/forms/app-form';
import { applyServerFieldErrors } from '@/core/forms/field-errors';
import { FormAlert } from '@/core/forms/FormAlert';
import { recordOptions } from '@/core/forms/select-options';
import { serverFormErrors } from '@/core/forms/server-errors';
import { setReturnTo } from '@/core/navigation/return-to';
import { useReturnTo } from '@/core/navigation/use-return-to';
import { PageHeader } from '@/core/page/PageHeader';
import { PageQueryState } from '@/core/page/PageQueryState';
import { useRecordId } from '@/core/page/record-id';
import { usePermission } from '@/core/permissions/use-permission';
import {
  customerApi,
  customerPaths,
  paymentTermOptions,
} from '@/modules/masters/customer/customer.api';
import {
  CUSTOMER_FORM_ERRORS,
  toCustomerRequest,
  type CustomerFormValues,
} from '@/modules/masters/customer/customer-form';
import { quotationPaths } from '@/modules/sales/quotation/quotation.api';
import { isQuotationNext, leadApi, leadPaths } from './lead.api';
import { toConvertCustomerValues } from './lead-form';

const STATE_OPTIONS = recordOptions(INDIAN_STATES, { withKey: true });

/**
 * The new quotation of this lead when the page was opened with `?next=quotation` by a user who may
 * create one, else `null`. It keeps the page the flow began on (`?returnTo=`, else the lead).
 */
function useNextQuotationPath(leadId: string): string | null {
  const [params] = useSearchParams();
  // The quotation pages need view as well: create alone would open a page the user may not see.
  const canViewQuotation = usePermission('sales.quotation.view');
  const canCreateQuotation = usePermission('sales.quotation.create') && canViewQuotation;
  const returnTo = useReturnTo(leadPaths.view(leadId));
  return isQuotationNext(params) && canCreateQuotation
    ? setReturnTo(quotationPaths.createFromLead(leadId), returnTo)
    : null;
}

/**
 * `/crm/leads/:id/convert[?next=quotation]`: waits for the lead and the suggested customer code,
 * then the customer form prefilled from the lead. Only a lead without a customer converts (one
 * chosen as "For existing customer", or converted before, already has one). With
 * `next=quotation` the lead's new quotation opens afterwards.
 */
export function LeadConvertPage() {
  const id = useRecordId();
  const query = leadApi.useRecord(id);
  const nextCode = customerApi.useNextCode();
  const nextQuotationPath = useNextQuotationPath(id ?? '');

  if (id === null || query.data === undefined) {
    return (
      <PageQueryState
        query={id === null ? null : query}
        backTo={leadPaths.list}
        backLabel="All leads"
      />
    );
  }
  const lead = query.data;
  if (lead.customer !== null) {
    return (
      <div className="flex max-w-xl flex-col items-start gap-4">
        <h1 className="font-heading text-2xl font-semibold">Already a customer</h1>
        <p className="text-muted-foreground">
          This lead already belongs to the customer {lead.customer.code} — {lead.customer.name}.
        </p>
        <div className="flex flex-wrap gap-2">
          {nextQuotationPath !== null && (
            <Button asChild>
              <Link to={nextQuotationPath} replace>
                Continue to quotation
              </Link>
            </Button>
          )}
          <Button variant={nextQuotationPath === null ? 'default' : 'outline'} asChild>
            <Link to={customerPaths.view(lead.customer.id)}>Open the customer</Link>
          </Button>
        </div>
      </div>
    );
  }
  if (nextCode.isPending) {
    return <PageQueryState query={nextCode} backTo={leadPaths.view(lead.id)} backLabel="Back" />;
  }
  // No suggestion (server refused or offline): the form still opens and the user types a code.
  return (
    <ConvertForm
      lead={lead}
      suggestedCode={nextCode.data?.code ?? ''}
      codeSuggestionFailed={nextCode.isError}
      nextQuotationPath={nextQuotationPath}
    />
  );
}

/**
 * The customer form (same fields as the customer master). Saving creates the customer, links it to
 * the lead (its stage does not change), moves the lead's people to the customer and opens the
 * new customer, or the lead's new quotation when that comes next.
 */
function ConvertForm({
  lead,
  suggestedCode,
  codeSuggestionFailed,
  nextQuotationPath,
}: {
  lead: LeadDetail;
  suggestedCode: string;
  codeSuggestionFailed: boolean;
  /** Where to go after saving instead of the customer's page; `null` = the customer's page. */
  nextQuotationPath: string | null;
}) {
  const navigate = useNavigate();
  const convert = leadApi.useConvert(lead.id);
  // Fixed at mount: later refetches of the lead or the suggestion never overwrite typing.
  const [defaultValues] = useState<CustomerFormValues>(() =>
    toConvertCustomerValues(lead, suggestedCode),
  );
  const form = useAppForm({
    defaultValues,
    onSubmit: async ({ value, formApi }) => {
      let customerId: string;
      try {
        customerId = (await convert.mutateAsync(toCustomerRequest(value))).customer.id;
      } catch (error) {
        applyServerFieldErrors(formApi, serverFormErrors(error, CUSTOMER_FORM_ERRORS).fields);
        return;
      }
      await navigate(nextQuotationPath ?? customerPaths.view(customerId), { replace: true });
    },
  });
  const formError = convert.isError
    ? serverFormErrors(convert.error, CUSTOMER_FORM_ERRORS).form
    : null;
  // The new customer is this lead: the duplicate hints never name the lead or its own people
  // (they move to the customer).
  const duplicateExclude: DuplicateExclude = { type: 'LEAD', id: lead.id };

  return (
    <div className="flex max-w-3xl flex-col gap-4">
      <PageHeader
        title="Convert to customer"
        description={
          nextQuotationPath === null
            ? `Creates a customer from the lead ${lead.personName}.`
            : `A quotation needs a customer. First create one from the lead ${lead.personName}; the new quotation opens next.`
        }
      />
      <form.AppForm>
        <form.Form>
          <div className="flex flex-col gap-4">
            <FormAlert message={formError} />
            <Card>
              <CardHeader>
                <CardTitle>Details</CardTitle>
              </CardHeader>
              <CardContent>
                <FieldGroup>
                  <form.AppField name="code">
                    {(field) => (
                      <field.TextField
                        label="Code"
                        required
                        description={
                          codeSuggestionFailed
                            ? 'No code could be suggested. Type one.'
                            : 'Suggested automatically. You can change it.'
                        }
                      />
                    )}
                  </form.AppField>
                  <form.AppField name="name">
                    {(field) => <field.TextField label="Name" required />}
                  </form.AppField>
                  <form.AppField name="mobile">
                    {() => (
                      <DuplicateCheckedTextField
                        label="Mobile"
                        check="mobile"
                        exclude={duplicateExclude}
                      />
                    )}
                  </form.AppField>
                  <form.AppField name="email">
                    {() => (
                      <DuplicateCheckedTextField
                        label="Email"
                        check="email"
                        exclude={duplicateExclude}
                      />
                    )}
                  </form.AppField>
                  <form.AppField name="gstin">
                    {(field) => <field.TextField label="GSTIN" />}
                  </form.AppField>
                </FieldGroup>
              </CardContent>
            </Card>

            <Card>
              <CardHeader>
                <CardTitle>Contact persons</CardTitle>
                <CardDescription>
                  These people move from the lead to the new customer.
                </CardDescription>
              </CardHeader>
              <CardContent>
                <form.AppField name="contactPersons" mode="array">
                  {() => <ContactPersonsEditor withPrimary duplicateExclude={duplicateExclude} />}
                </form.AppField>
              </CardContent>
            </Card>

            <Card>
              <CardHeader>
                <CardTitle>Billing address</CardTitle>
              </CardHeader>
              <CardContent>
                <FieldGroup>
                  <form.AppField name="billing.address">
                    {(field) => <field.TextareaField label="Address" />}
                  </form.AppField>
                  <form.AppField name="billing.city">
                    {(field) => <field.TextField label="City" />}
                  </form.AppField>
                  <form.AppField name="billing.stateCode">
                    {(field) => (
                      <field.SelectField
                        label="State"
                        options={STATE_OPTIONS}
                        placeholder="Choose a state"
                        required
                      />
                    )}
                  </form.AppField>
                  <form.AppField name="billing.pincode">
                    {(field) => <field.TextField label="Pincode" />}
                  </form.AppField>
                </FieldGroup>
              </CardContent>
            </Card>

            <Card>
              <CardHeader>
                <CardTitle>Shipping address</CardTitle>
              </CardHeader>
              <CardContent>
                <FieldGroup>
                  <form.AppField name="shippingSameAsBilling">
                    {(field) => <field.SwitchField label="Same as billing" />}
                  </form.AppField>
                  <form.Subscribe selector={(state) => state.values.shippingSameAsBilling}>
                    {(sameAsBilling) =>
                      !sameAsBilling && (
                        <>
                          <form.AppField name="shipping.address">
                            {(field) => <field.TextareaField label="Address" />}
                          </form.AppField>
                          <form.AppField name="shipping.city">
                            {(field) => <field.TextField label="City" />}
                          </form.AppField>
                          <form.AppField name="shipping.stateCode">
                            {(field) => (
                              <field.SelectField
                                label="State"
                                options={STATE_OPTIONS}
                                placeholder="Choose a state"
                                required
                              />
                            )}
                          </form.AppField>
                          <form.AppField name="shipping.pincode">
                            {(field) => <field.TextField label="Pincode" />}
                          </form.AppField>
                        </>
                      )
                    }
                  </form.Subscribe>
                </FieldGroup>
              </CardContent>
            </Card>

            <Card>
              <CardHeader>
                <CardTitle>Payment term</CardTitle>
              </CardHeader>
              <CardContent>
                <FieldGroup>
                  <form.AppField name="paymentTermId">
                    {(field) => (
                      <field.ComboboxField
                        label="Default payment term"
                        source={paymentTermOptions}
                        placeholder="No payment term"
                        clearable
                      />
                    )}
                  </form.AppField>
                </FieldGroup>
              </CardContent>
            </Card>

            <form.FormActions
              label="Convert to customer"
              pendingLabel="Converting…"
              cancelTo={leadPaths.view(lead.id)}
            />
          </div>
        </form.Form>
      </form.AppForm>
    </div>
  );
}
