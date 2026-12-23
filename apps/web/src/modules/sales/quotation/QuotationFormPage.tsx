import type { LeadDetail, Quotation } from '@erp/shared';
import { useSelector } from '@tanstack/react-form';
import { useQueryClient } from '@tanstack/react-query';
import { useMemo, useState } from 'react';
import { Link, useNavigate, useSearchParams } from 'react-router';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { FieldGroup } from '@/components/ui/field';
import { documentFormErrors } from '@/components/document/document-errors';
import {
  documentFormTexts,
  type DocumentFormWords,
} from '@/components/document/document-form-texts';
import { useStaysEditable } from '@/components/document/use-stays-editable';
import { todayIso } from '@/components/document/document-format';
import { knownLineUnits } from '@/components/document/document-line-units';
import { emptyPricedLine } from '@/components/document/document-lines';
import { previewDocument, previewTaxMode } from '@/components/document/document-math';
import {
  customerGstState,
  fetchCustomer,
  useCanReadCustomers,
  useCustomerRecord,
} from '@/components/document/document-parties';
import { DocumentFormLoading } from '@/components/document/DocumentFormLoading';
import { DocumentLinesEditor } from '@/components/document/DocumentLinesEditor';
import { DocumentNotEditable } from '@/components/document/DocumentNotEditable';
import { DocumentTotals } from '@/components/document/DocumentTotals';
import { useCompanyStateCode } from '@/components/document/use-document-defaults';
import { applyServerFieldErrors } from '@/core/forms/field-errors';
import { useAppForm } from '@/core/forms/app-form';
import { FormAlert } from '@/core/forms/FormAlert';
import { useForwardReturnTo } from '@/core/navigation/use-return-to';
import { PageHeader } from '@/core/page/PageHeader';
import { PageQueryState } from '@/core/page/PageQueryState';
import { parseRecordId, useRecordId } from '@/core/page/record-id';
import { usePermission } from '@/core/permissions/use-permission';
import { leadApi, leadDisplayName, leadPaths } from '@/modules/crm/lead/lead.api';
import { customerApi } from '@/modules/masters/customer/customer.api';
import { paymentTermApi } from '@/modules/masters/payment-term/payment-term.api';
import { useSalesPosting } from '../use-sales-posting';
import {
  QUOTATION_LEAD_PARAM,
  quotationApi,
  quotationLockedReason,
  quotationPaths,
} from './quotation.api';
import {
  emptyQuotationValues,
  QUOTATION_HEADER_FIELDS,
  QUOTATION_LINE_FIELDS,
  toQuotationFormValues,
  toQuotationInput,
  type QuotationFormValues,
  type QuotationLeadPrefill,
} from './quotation-form';

const BACK = { backTo: quotationPaths.list, backLabel: 'All quotations' };

const WORDS: DocumentFormWords = {
  entity: 'quotation',
  posted: 'sent',
  draftNote: 'Saved as a draft. Post it when it is final: it then gets its number.',
  savedNote: 'Saving gives it its number and marks it sent.',
};

/**
 * `/sales/quotations/new[?leadId=…]`: a new quotation, dated today. Opened from a CRM lead
 * ("Create quotation"), it waits for that lead and starts from it. A malformed id is ignored.
 */
export function QuotationCreatePage() {
  const [params] = useSearchParams();
  const leadId = parseRecordId(params.get(QUOTATION_LEAD_PARAM) ?? undefined);
  if (leadId === null) return <NewQuotationForm from={null} />;
  return <QuotationFromLead key={leadId} leadId={leadId} />;
}

/** Loads the lead and its customer (for the payment term), then opens the prefilled form. */
function QuotationFromLead({ leadId }: { leadId: string }) {
  const lead = leadApi.useRecord(leadId);
  const canReadCustomers = useCanReadCustomers();
  const customer = customerApi.useRecord(
    canReadCustomers ? (lead.data?.customer?.id ?? null) : null,
  );

  if (lead.data === undefined) return <PageQueryState query={lead} {...BACK} />;
  if (lead.data.customer === null) {
    // Right after converting, the cached lead still has no customer until its refetch answers.
    if (lead.isFetching) return <DocumentFormLoading />;
    if (lead.isError) return <PageQueryState query={lead} {...BACK} />;
    return <LeadNeedsCustomer lead={lead.data} />;
  }
  // The term is only a prefill: a customer that failed to load does not block the form.
  // `isFetchedAfterMount` stays true, so a later refetch never replaces the open form.
  if (canReadCustomers && customer.data === undefined && !customer.isFetchedAfterMount) {
    return <DocumentFormLoading />;
  }
  return (
    <NewQuotationForm
      from={{
        leadId: lead.data.id,
        customerId: lead.data.customer.id,
        paymentTermId: customer.data?.paymentTerm?.id ?? null,
      }}
    />
  );
}

/** Shown instead of the form: a quotation is always for a customer. */
function LeadNeedsCustomer({ lead }: { lead: LeadDetail }) {
  const canEditLead = usePermission('crm.lead.edit');
  const canCreateCustomer = usePermission('masters.customer.create');
  const canConvert = canEditLead && canCreateCustomer;
  const forward = useForwardReturnTo();

  return (
    <div className="flex max-w-xl flex-col items-start gap-4">
      <h1 className="font-heading text-2xl font-semibold">This lead is not a customer yet</h1>
      <p className="text-muted-foreground">
        A quotation needs a customer.{' '}
        {canConvert
          ? `Convert the lead ${leadDisplayName(lead)} to a customer first; the quotation comes next.`
          : `Ask someone who may convert leads to convert ${leadDisplayName(lead)} to a customer first.`}
      </p>
      <div className="flex flex-wrap gap-2">
        {canConvert && (
          <Button asChild>
            <Link to={forward(leadPaths.convertForQuotation(lead.id))} replace>
              Convert to customer
            </Link>
          </Button>
        )}
        <Button variant="outline" asChild>
          <Link to={leadPaths.view(lead.id)}>Open the lead</Link>
        </Button>
      </div>
    </div>
  );
}

function NewQuotationForm({ from }: { from: QuotationLeadPrefill | null }) {
  // Fixed at mount: later refetches of the lead or the customer never overwrite typing.
  const [defaults] = useState(() => emptyQuotationValues(todayIso(), emptyPricedLine, from));
  return <QuotationForm quotation={null} defaults={defaults} />;
}

/** `/sales/quotations/:id/edit`: loads the quotation, then the same form while it is `editable`. */
export function QuotationEditPage() {
  const id = useRecordId();
  const query = quotationApi.useRecord(id);

  if (id === null || query.data === undefined) {
    return <PageQueryState query={id === null ? null : query} {...BACK} />;
  }
  // Keyed by id: the form starts from this quotation and is not reset by refetches.
  return <EditQuotation key={query.data.id} quotation={query.data} />;
}

function EditQuotation({ quotation }: { quotation: Quotation }) {
  const showForm = useStaysEditable(quotation.editable);
  if (!showForm) {
    return (
      <DocumentNotEditable
        viewTo={quotationPaths.view(quotation.id)}
        reason={quotationLockedReason(quotation)}
      />
    );
  }
  return <QuotationForm quotation={quotation} defaults={toQuotationFormValues(quotation)} />;
}

/** Create + edit form. After saving, the quotation's View page opens. */
function QuotationForm({
  quotation,
  defaults,
}: {
  quotation: Quotation | null;
  defaults: QuotationFormValues;
}) {
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const create = quotationApi.useCreate();
  const update = quotationApi.useUpdate(quotation?.id ?? '');
  const save = quotation === null ? create : update;
  const [formError, setFormError] = useState<string | null>(null);
  const canReadCustomers = useCanReadCustomers();
  const companyStateCode = useCompanyStateCode();
  const { quotationPostingRequired } = useSalesPosting();
  const texts = documentFormTexts(WORDS, quotation, quotationPostingRequired);

  const form = useAppForm({
    defaultValues: defaults,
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
  const units = useMemo(() => ({ saved: knownLineUnits(quotation?.lines) }), [quotation]);

  return (
    <div className="flex flex-col gap-4">
      <PageHeader title={texts.title} description={texts.description} />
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
                  <form.AppField name="leadId">
                    {(field) => (
                      <field.ComboboxField
                        label="Lead"
                        source={leadApi.options}
                        placeholder="No lead"
                        description="Optional link to the CRM lead (deal) this quotation is for."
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
                        units={units}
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
                          discount={preview.discount}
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
              label={texts.saveLabel}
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
