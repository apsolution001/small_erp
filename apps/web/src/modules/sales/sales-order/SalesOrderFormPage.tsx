import type { Quotation, SalesOrder } from '@erp/shared';
import { useSelector } from '@tanstack/react-form';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useMemo, useState } from 'react';
import { useNavigate, useSearchParams } from 'react-router';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { FieldGroup } from '@/components/ui/field';
import { documentFormErrors } from '@/components/document/document-errors';
import { todayIso } from '@/components/document/document-format';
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
import { applyServerFieldErrors, clearServerErrors } from '@/core/forms/field-errors';
import { useAppForm } from '@/core/forms/app-form';
import { FormAlert } from '@/core/forms/FormAlert';
import { serverFormErrors } from '@/core/forms/server-errors';
import { PageHeader } from '@/core/page/PageHeader';
import { PageQueryState } from '@/core/page/PageQueryState';
import { parseRecordId, useRecordId } from '@/core/page/record-id';
import { customerApi } from '@/modules/masters/customer/customer.api';
import { paymentTermApi } from '@/modules/masters/payment-term/payment-term.api';
import {
  quotationForOrderQuery,
  sentQuotationOptions,
  type KnownQuotation,
} from './order-quotation';
import { salesOrderApi, salesOrderPaths } from './sales-order.api';
import {
  emptySalesOrderLine,
  emptySalesOrderValues,
  linesFromQuotation,
  SALES_ORDER_HEADER_FIELDS,
  SALES_ORDER_LINE_FIELDS,
  toSalesOrderFormValues,
  toSalesOrderInput,
  unlinkLines,
  type SalesOrderFormValues,
  type SalesOrderLineValues,
} from './sales-order-form';

const BACK = { backTo: salesOrderPaths.list, backLabel: 'All sales orders' };

/**
 * `/sales/orders/new[?quotationId=…]`: a new draft, dated today. Opened from a quotation ("Create
 * sales order"), it waits for that quotation and starts from its customer, payment term and lines.
 */
export function SalesOrderCreatePage() {
  const [params] = useSearchParams();
  const quotationId = parseRecordId(params.get('quotationId') ?? undefined);
  const quotation = useQuery({
    ...quotationForOrderQuery(quotationId ?? ''),
    enabled: quotationId !== null,
  });

  if (quotationId !== null && quotation.data === undefined) {
    return <PageQueryState query={quotation} {...BACK} />;
  }
  const from = quotation.data ?? null;
  return (
    <SalesOrderForm
      order={null}
      defaults={emptySalesOrderValues(todayIso(), from)}
      knownQuotation={knownQuotationOf(from)}
      initialQuotation={from}
    />
  );
}

/** `/sales/orders/:id/edit`: loads the draft, then the same form. */
export function SalesOrderEditPage() {
  const id = useRecordId();
  const query = salesOrderApi.useRecord(id);

  if (id === null || query.data === undefined) {
    return <PageQueryState query={id === null ? null : query} {...BACK} />;
  }
  const order = query.data;
  if (order.status !== 'DRAFT') {
    return <DocumentNotEditable viewTo={salesOrderPaths.view(order.id)} />;
  }
  return (
    <SalesOrderForm
      // Keyed by id: the form starts from this draft and is not reset by refetches.
      key={order.id}
      order={order}
      defaults={toSalesOrderFormValues(order)}
      knownQuotation={order.quotation}
      initialQuotation={null}
    />
  );
}

function knownQuotationOf(quotation: Quotation | null): KnownQuotation | null {
  if (quotation?.number == null) return null;
  return { id: quotation.id, number: quotation.number };
}

/** Create + edit form of a draft. After saving, the order's View page opens. */
function SalesOrderForm({
  order,
  defaults,
  knownQuotation,
  initialQuotation,
}: {
  order: SalesOrder | null;
  defaults: SalesOrderFormValues;
  knownQuotation: KnownQuotation | null;
  /** The quotation the form was opened from (its items and customer state), else `null`. */
  initialQuotation: Quotation | null;
}) {
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const create = salesOrderApi.useCreate();
  const update = salesOrderApi.useUpdate(order?.id ?? '');
  const save = order === null ? create : update;
  const [formError, setFormError] = useState<string | null>(null);
  const [quotation, setQuotation] = useState<Quotation | null>(initialQuotation);
  const canReadCustomers = useCanReadCustomers();
  const companyStateCode = useCompanyStateCode();

  const form = useAppForm({
    defaultValues: defaults,
    onSubmit: async ({ value, formApi }) => {
      setFormError(null);
      let saved: SalesOrder;
      try {
        saved = await save.mutateAsync(toSalesOrderInput(value));
      } catch (error) {
        const errors = documentFormErrors(error, {
          header: SALES_ORDER_HEADER_FIELDS,
          lineFields: SALES_ORDER_LINE_FIELDS,
          lineCount: value.lines.length,
        });
        applyServerFieldErrors(formApi, errors.fields);
        setFormError(errors.form);
        return;
      }
      await navigate(salesOrderPaths.view(saved.id), { replace: true });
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

  /** Another customer: the quotation (of the old customer) no longer applies. */
  const onCustomerChange = (customerId: string) => {
    if (form.getFieldValue('quotationId') !== '') {
      form.setFieldValue('quotationId', '', { dontRunListeners: true });
      form.setFieldValue('lines', unlinkLines(form.getFieldValue('lines')), {
        dontRunListeners: true,
      });
      setQuotation(null);
    }
    void prefillFromCustomer(customerId);
  };

  /** Picking a quotation fills the customer, payment term and lines from it. */
  const onQuotationChange = async (quotationId: string) => {
    if (quotationId === '') {
      setQuotation(null);
      form.setFieldValue('lines', unlinkLines(form.getFieldValue('lines')), {
        dontRunListeners: true,
      });
      return;
    }
    let picked: Quotation;
    try {
      picked = await queryClient.query(quotationForOrderQuery(quotationId));
    } catch (error) {
      setFormError(serverFormErrors(error, { fields: [] }).form);
      return;
    }
    // The user may have picked another quotation meanwhile.
    if (form.getFieldValue('quotationId') !== quotationId) return;
    clearServerErrors(form);
    setFormError(null);
    setQuotation(picked);
    form.setFieldValue('customerId', picked.customer.id, { dontRunListeners: true });
    form.setFieldValue('paymentTermId', picked.paymentTerm?.id ?? '', { dontRunListeners: true });
    form.setFieldValue('lines', linesFromQuotation(picked), { dontRunListeners: true });
  };

  const customerId = useSelector(form.store, (state) => state.values.customerId);
  const customer = useCustomerRecord(customerId);
  const quotationSource = useMemo(
    () => sentQuotationOptions(customerId, knownQuotation),
    [customerId, knownQuotation],
  );
  const taxMode = previewTaxMode(
    companyStateCode,
    customerGstState(customer, order?.customer ?? quotation?.customer, customerId),
  );
  const knownItems = useMemo(
    () => [
      ...(order?.lines.map((line) => line.item) ?? []),
      ...(quotation?.lines.map((line) => line.item) ?? []),
    ],
    [order, quotation],
  );

  return (
    <div className="flex flex-col gap-4">
      <PageHeader
        title={order === null ? 'New sales order' : 'Edit draft sales order'}
        description="Saved as a draft. Post it when the customer confirms: it then gets its number."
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
                        onCustomerChange(value);
                      },
                    }}
                  >
                    {(field) => (
                      <field.ComboboxField
                        label="Customer"
                        source={customerApi.options}
                        placeholder="Choose a customer"
                      />
                    )}
                  </form.AppField>
                  <form.AppField
                    name="quotationId"
                    listeners={{
                      onChange: ({ value }) => {
                        void onQuotationChange(value);
                      },
                    }}
                  >
                    {(field) => (
                      <field.ComboboxField
                        label="Quotation"
                        source={quotationSource}
                        placeholder="No quotation"
                        description="Optional. Choosing a sent quotation fills the lines from it."
                        clearable
                      />
                    )}
                  </form.AppField>
                  <form.AppField name="documentDate">
                    {(field) => <field.DateField label="Date" required />}
                  </form.AppField>
                  <form.AppField name="expectedDeliveryDate">
                    {(field) => (
                      <field.DateField label="Expected delivery" description="Optional." />
                    )}
                  </form.AppField>
                  <form.AppField name="customerPoNo">
                    {(field) => (
                      <field.TextField
                        label="Customer PO no."
                        description="The customer's own order number. Optional."
                      />
                    )}
                  </form.AppField>
                  <form.AppField name="customerPoDate">
                    {(field) => (
                      <field.DateField label="Customer PO date" description="Optional." />
                    )}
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
                      <DocumentLinesEditor<SalesOrderLineValues>
                        mode="priced"
                        newLine={emptySalesOrderLine}
                        taxMode={taxMode}
                        knownItems={knownItems}
                        isItemLocked={(line) => line.quotationLineId !== null}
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
              label="Save draft"
              cancelTo={order === null ? salesOrderPaths.list : salesOrderPaths.view(order.id)}
            />
          </FieldGroup>
        </form.Form>
      </form.AppForm>
    </div>
  );
}
