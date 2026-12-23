import { INDIAN_STATES, type CustomerDetail } from '@erp/shared';
import { useState } from 'react';
import { useNavigate } from 'react-router';
import { ContactPersonsEditor } from '@/components/contact-persons/ContactPersonsEditor';
import type { DuplicateExclude } from '@/components/duplicate-warning/contact-duplicates.api';
import { DuplicateCheckedTextField } from '@/components/duplicate-warning/DuplicateCheckedTextField';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { FieldGroup } from '@/components/ui/field';
import { useAppForm } from '@/core/forms/app-form';
import { applyServerFieldErrors } from '@/core/forms/field-errors';
import { FormAlert } from '@/core/forms/FormAlert';
import { recordOptions } from '@/core/forms/select-options';
import { serverFormErrors } from '@/core/forms/server-errors';
import { PageHeader } from '@/core/page/PageHeader';
import { PageQueryState } from '@/core/page/PageQueryState';
import { useRecordId } from '@/core/page/record-id';
import { customerApi, customerPaths, paymentTermOptions } from './customer.api';
import {
  CUSTOMER_FORM_ERRORS,
  emptyCustomerValues,
  toCustomerFormValues,
  toCustomerRequest,
  type CustomerFormValues,
} from './customer-form';

const STATE_OPTIONS = recordOptions(INDIAN_STATES, { withKey: true });

/** `/masters/customers/new`: waits for the suggested code, then the form. */
export function CustomerCreatePage() {
  const nextCode = customerApi.useNextCode();

  if (nextCode.isPending) {
    return (
      <PageQueryState query={nextCode} backTo={customerPaths.list} backLabel="All customers" />
    );
  }
  // No suggestion (server refused or offline): the form still opens and the user types a code.
  return (
    <CustomerForm
      customer={null}
      suggestedCode={nextCode.data?.code ?? ''}
      codeSuggestionFailed={nextCode.isError}
    />
  );
}

/** `/masters/customers/:id/edit`: loads the customer, then the same form. */
export function CustomerEditPage() {
  const id = useRecordId();
  const query = customerApi.useRecord(id);

  if (id === null || query.data === undefined) {
    return (
      <PageQueryState
        query={id === null ? null : query}
        backTo={customerPaths.list}
        backLabel="All customers"
      />
    );
  }
  // Keyed by id: the form starts from this record's values and is not reset by refetches.
  return <CustomerForm key={query.data.id} customer={query.data} />;
}

/**
 * Create + edit form, one Card per section. The code is suggested on create and editable. After
 * saving, the customer's View page opens.
 */
function CustomerForm({
  customer,
  suggestedCode = '',
  codeSuggestionFailed = false,
}: {
  customer: CustomerDetail | null;
  suggestedCode?: string;
  codeSuggestionFailed?: boolean;
}) {
  const navigate = useNavigate();
  const create = customerApi.useCreate();
  const update = customerApi.useUpdate(customer?.id ?? '');
  const save = customer === null ? create : update;
  // Fixed at mount: later refetches of the record or the suggestion never overwrite typing.
  const [defaultValues] = useState<CustomerFormValues>(() =>
    customer === null ? emptyCustomerValues(suggestedCode) : toCustomerFormValues(customer),
  );
  const form = useAppForm({
    defaultValues,
    onSubmit: async ({ value, formApi }) => {
      let saved: CustomerDetail;
      try {
        saved = await save.mutateAsync(toCustomerRequest(value));
      } catch (error) {
        applyServerFieldErrors(formApi, serverFormErrors(error, CUSTOMER_FORM_ERRORS).fields);
        return;
      }
      await navigate(customerPaths.view(saved.id), { replace: true });
    },
  });
  const formError = save.isError ? serverFormErrors(save.error, CUSTOMER_FORM_ERRORS).form : null;
  // The duplicate mobile / email hints never name this customer or its own people.
  const duplicateExclude: DuplicateExclude | null =
    customer === null ? null : { type: 'CUSTOMER', id: customer.id };

  return (
    <div className="flex max-w-3xl flex-col gap-4">
      <PageHeader title={customer === null ? 'New customer' : `Edit ${customer.code}`} />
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
                          customer === null
                            ? codeSuggestionFailed
                              ? 'No code could be suggested. Type one.'
                              : 'Suggested automatically. You can change it.'
                            : undefined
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
                  The people you deal with at this customer. Turn on Primary for the main one.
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

            <Card>
              <CardHeader>
                <CardTitle>Opening balance</CardTitle>
              </CardHeader>
              <CardContent>
                <FieldGroup>
                  <form.AppField name="openingBalance">
                    {(field) => (
                      <field.NumberField
                        label="Opening balance"
                        description="What this customer owed you when you started using the app. Leave empty for none."
                      />
                    )}
                  </form.AppField>
                  <form.AppField name="openingBalanceDate">
                    {(field) => (
                      <field.DateField
                        label="Opening balance date"
                        description="Needed when there is an opening balance."
                      />
                    )}
                  </form.AppField>
                </FieldGroup>
              </CardContent>
            </Card>

            <form.FormActions
              cancelTo={customer === null ? customerPaths.list : customerPaths.view(customer.id)}
            />
          </div>
        </form.Form>
      </form.AppForm>
    </div>
  );
}
