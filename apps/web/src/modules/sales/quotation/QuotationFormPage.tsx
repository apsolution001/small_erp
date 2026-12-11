import type { Quotation } from '@erp/shared';
import { useSelector } from '@tanstack/react-form';
import { useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { useNavigate } from 'react-router';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { FieldGroup } from '@/components/ui/field';
import { documentFormErrors } from '@/components/document/document-errors';
import { todayIso } from '@/components/document/document-format';
import { emptyPricedLine } from '@/components/document/document-lines';
import { previewDocument, previewTaxMode } from '@/components/document/document-math';
import {
  customerGstState,
  fetchCustomer,
  useCanReadCustomers,
  useCustomerRecord,
} from '@/components/document/document-parties';
import { DocumentLinesEditor } from '@/components/document/DocumentLinesEditor';
import { DocumentNotEditable } from '@/components/document/DocumentNotEditable';
import { DocumentTotals } from '@/components/document/DocumentTotals';
import { useCompanyStateCode } from '@/components/document/use-document-defaults';
import { applyServerFieldErrors } from '@/core/forms/field-errors';
import { useAppForm } from '@/core/forms/app-form';
import { FormAlert } from '@/core/forms/FormAlert';
import { PageHeader } from '@/core/page/PageHeader';
import { PageQueryState } from '@/core/page/PageQueryState';
import { useRecordId } from '@/core/page/record-id';
import { opportunityApi } from '@/modules/crm/opportunity/opportunity.api';
import { customerApi } from '@/modules/masters/customer/customer.api';
import { paymentTermApi } from '@/modules/masters/payment-term/payment-term.api';
import { quotationApi, quotationPaths } from './quotation.api';
import {
  emptyQuotationValues,
  QUOTATION_HEADER_FIELDS,
  QUOTATION_LINE_FIELDS,
  toQuotationFormValues,
  toQuotationInput,
} from './quotation-form';

/** `/sales/quotations/new`: a new draft, dated today. */
export function QuotationCreatePage() {
  return <QuotationForm quotation={null} />;
}

/** `/sales/quotations/:id/edit`: loads the draft, then the same form. */
export function QuotationEditPage() {
  const id = useRecordId();
  const query = quotationApi.useRecord(id);

  if (id === null || query.data === undefined) {
    return (
      <PageQueryState
        query={id === null ? null : query}
        backTo={quotationPaths.list}
        backLabel="All quotations"
      />
    );
  }
  if (query.data.status !== 'DRAFT') {
    return <DocumentNotEditable viewTo={quotationPaths.view(query.data.id)} />;
  }
  // Keyed by id: the form starts from this draft and is not reset by refetches.
  return <QuotationForm key={query.data.id} quotation={query.data} />;
}

/** Create + edit form of a draft. After saving, the quotation's View page opens. */
function QuotationForm({ quotation }: { quotation: Quotation | null }) {
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const create = quotationApi.useCreate();
  const update = quotationApi.useUpdate(quotation?.id ?? '');
  const save = quotation === null ? create : update;
  const [formError, setFormError] = useState<string | null>(null);
  const canReadCustomers = useCanReadCustomers();
  const companyStateCode = useCompanyStateCode();

  const form = useAppForm({
    defaultValues:
      quotation === null
        ? emptyQuotationValues(todayIso(), emptyPricedLine)
        : toQuotationFormValues(quotation),
    onSubmit: async ({ value, formApi }) => {
      setFormError(null);
      let saved: Quotation;
      try {
        saved = await save.mutateAsync(toQuotationInput(value));
      } catch (error) {
        const errors = documentFormErrors(error, {
          header: QUOTATION_HEADER_FIELDS,
          lineFields: QUOTATION_LINE_FIELDS,
          lineCount: value.lines.length,
        });
        applyServerFieldErrors(formApi, errors.fields);
        setFormError(errors.form);
        return;
      }
      await navigate(quotationPaths.view(saved.id), { replace: true });
    },
  });

  /** The customer's default payment term goes into the form when the customer changes. */
  const prefillFromCustomer = async (customerId: string) => {
    if (!canReadCustomers || customerId === '') return;
    let customer;
    try {
      customer = await fetchCustomer(queryClient, customerId);
    } catch {
      // Only a prefill: the user can still choose the term.
      return;
    }
    if (form.getFieldValue('customerId') !== customerId) return;
    form.setFieldValue('paymentTermId', customer.paymentTerm?.id ?? '');
  };

  const customerId = useSelector(form.store, (state) => state.values.customerId);
  const customer = useCustomerRecord(customerId);
  const taxMode = previewTaxMode(
    companyStateCode,
    customerGstState(customer, quotation?.customer, customerId),
  );
  const knownItems = quotation?.lines.map((line) => line.item);

  return (
    <div className="flex flex-col gap-4">
      <PageHeader
        title={quotation === null ? 'New quotation' : 'Edit draft quotation'}
        description="Saved as a draft. Post it when it is final: it then gets its number."
      />
      <form.AppForm>
        <form.Form>
          <FieldGroup>
            <FormAlert message={formError} />
            <Card>
              <CardContent>
                <div className="grid gap-4 sm:grid-cols-2">
                  <form.AppField
                    name="customerId"
                    listeners={{
                      onChange: ({ value }) => {
                        void prefillFromCustomer(value);
                      },
                    }}
                  >
                    {(field) => (
                      <field.ComboboxField
                        label="Customer"
                        source={customerApi.options}
                        placeholder="Choose a customer"
                        description="A lead must be converted to a customer first."
                      />
                    )}
                  </form.AppField>
                  <form.AppField name="documentDate">
                    {(field) => <field.DateField label="Date" required />}
                  </form.AppField>
                  <form.AppField name="validUntil">
                    {(field) => <field.DateField label="Valid until" description="Optional." />}
                  </form.AppField>
                  <form.AppField name="paymentTermId">
                    {(field) => (
                      <field.ComboboxField
                        label="Payment term"
                        source={paymentTermApi.options}
                        placeholder="No payment term"
                        description="Filled from the customer; you can change it."
                        clearable
                      />
                    )}
                  </form.AppField>
                  <form.AppField name="opportunityId">
                    {(field) => (
                      <field.ComboboxField
                        label="Opportunity"
                        source={opportunityApi.options}
                        placeholder="No opportunity"
                        description="Optional link to a CRM opportunity."
                        clearable
                      />
                    )}
                  </form.AppField>
                </div>
              </CardContent>
            </Card>
            <Card>
              <CardHeader>
                <CardTitle>Lines</CardTitle>
              </CardHeader>
              <CardContent>
                <FieldGroup>
                  <form.AppField name="lines" mode="array">
                    {() => (
                      <DocumentLinesEditor
                        mode="priced"
                        newLine={emptyPricedLine}
                        taxMode={taxMode}
                        knownItems={knownItems}
                        prefillRate="salePrice"
                      />
                    )}
                  </form.AppField>
                  <form.Subscribe selector={(state) => state.values.lines}>
                    {(lines) => {
                      const preview = previewDocument(lines, taxMode);
                      return (
                        <DocumentTotals
                          totals={preview.totals}
                          taxMode={taxMode}
                          preview
                          skipped={preview.skipped}
                        />
                      );
                    }}
                  </form.Subscribe>
                </FieldGroup>
              </CardContent>
            </Card>
            <Card>
              <CardContent>
                <form.AppField name="notes">
                  {(field) => <field.TextareaField label="Notes" />}
                </form.AppField>
              </CardContent>
            </Card>
            <form.FormActions
              label="Save draft"
              cancelTo={
                quotation === null ? quotationPaths.list : quotationPaths.view(quotation.id)
              }
            />
          </FieldGroup>
        </form.Form>
      </form.AppForm>
    </div>
  );
}
