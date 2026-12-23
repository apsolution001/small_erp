import type { SalesInvoice, SalesInvoiceBillable } from '@erp/shared';
import { useSelector } from '@tanstack/react-form';
import { useQueries, useQuery, useQueryClient, type UseQueryResult } from '@tanstack/react-query';
import { useMemo, useRef, useState } from 'react';
import { useNavigate, useSearchParams } from 'react-router';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { FieldGroup } from '@/components/ui/field';
import { documentFormErrors } from '@/components/document/document-errors';
import { formatDate, formatQuantity, todayIso } from '@/components/document/document-format';
import type { DocumentItemRef } from '@/components/document/document-items';
import { knownLineUnits } from '@/components/document/document-line-units';
import { previewDocument, previewTaxMode } from '@/components/document/document-math';
import {
  customerGstState,
  fetchCustomer,
  useCanReadCustomers,
  useCustomerRecord,
} from '@/components/document/document-parties';
import {
  DocumentLinesEditor,
  type DocumentLineExtraColumn,
} from '@/components/document/DocumentLinesEditor';
import { DocumentFormLoading } from '@/components/document/DocumentFormLoading';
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
import { salesInvoiceApi, salesInvoicePaths } from './sales-invoice.api';
import {
  billableChallanOptions,
  billableQuery,
  challanOrderOptions,
  fetchBillable,
  type KnownOrder,
} from './sales-invoice-billable';
import {
  addChallanLines,
  commonSalesOrderId,
  emptySalesInvoiceLine,
  emptySalesInvoiceValues,
  linesFromBillable,
  removeChallanLines,
  SALES_INVOICE_LINE_FIELDS,
  salesInvoiceErrorHeader,
  toSalesInvoiceFormValues,
  toSalesInvoiceInput,
  type SalesInvoiceFormValues,
  type SalesInvoiceLineValues,
} from './sales-invoice-form';
import { SalesInvoiceChallansField, type ChosenChallan } from './SalesInvoiceChallansField';

const BACK = { backTo: salesInvoicePaths.list, backLabel: 'All sales invoices' };

/**
 * `/sales/invoices/new[?deliveryChallanId=…]`: a new draft, dated today. Opened from a challan, it
 * waits for that challan's lines left to invoice (and its customer's payment term) and starts
 * filled (customer, term, challan, sales order, lines); a challan that can't be invoiced shows the
 * server's reason.
 */
export function SalesInvoiceCreatePage() {
  const [params] = useSearchParams();
  const deliveryChallanId = parseRecordId(params.get('deliveryChallanId') ?? undefined);
  const canReadCustomers = useCanReadCustomers();
  const billable = useQuery({
    ...billableQuery(deliveryChallanId ?? ''),
    enabled: deliveryChallanId !== null,
  });
  const customerId = billable.data?.deliveryChallan.customer.id ?? null;
  // The customer's default payment term (only a prefill: not readable → none).
  const customer = customerApi.useRecord(canReadCustomers ? customerId : null);

  if (deliveryChallanId !== null && billable.data === undefined) {
    return <PageQueryState query={billable} {...BACK} />;
  }
  if (customerId !== null && canReadCustomers && customer.isPending) {
    return <DocumentFormLoading />;
  }
  const fromChallan = billable.data ?? null;
  return (
    <SalesInvoiceForm
      invoice={null}
      defaults={emptySalesInvoiceValues(todayIso(), fromChallan, customer.data?.paymentTerm?.id)}
    />
  );
}

/** `/sales/invoices/:id/edit`: loads the draft, then the same form. */
export function SalesInvoiceEditPage() {
  const id = useRecordId();
  const query = salesInvoiceApi.useRecord(id);

  if (id === null || query.data === undefined) {
    return <PageQueryState query={id === null ? null : query} {...BACK} />;
  }
  if (query.data.status !== 'DRAFT') {
    return <DocumentNotEditable viewTo={salesInvoicePaths.view(query.data.id)} />;
  }
  // Keyed by id: the form starts from this draft and is not reset by refetches.
  return (
    <SalesInvoiceForm
      key={query.data.id}
      invoice={query.data}
      defaults={toSalesInvoiceFormValues(query.data)}
    />
  );
}

/** The loaded billable lines of the chosen challans, by challan id (module-level for memoizing). */
function billableById(
  results: readonly UseQueryResult<SalesInvoiceBillable>[],
): Map<string, SalesInvoiceBillable> {
  const byId = new Map<string, SalesInvoiceBillable>();
  for (const result of results) {
    if (result.data !== undefined) byId.set(result.data.deliveryChallan.id, result.data);
  }
  return byId;
}

function useChosenChallans(ids: readonly string[]): Map<string, SalesInvoiceBillable> {
  return useQueries({ queries: ids.map((id) => billableQuery(id)), combine: billableById });
}

/** Create + edit form of a draft. After saving, the invoice's View page opens. */
function SalesInvoiceForm({
  invoice,
  defaults,
}: {
  invoice: SalesInvoice | null;
  defaults: SalesInvoiceFormValues;
}) {
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const create = salesInvoiceApi.useCreate();
  const update = salesInvoiceApi.useUpdate(invoice?.id ?? '');
  const save = invoice === null ? create : update;
  const [formError, setFormError] = useState<string | null>(null);
  const canReadCustomers = useCanReadCustomers();
  const companyStateCode = useCompanyStateCode();

  const form = useAppForm({
    defaultValues: defaults,
    onSubmit: async ({ value, formApi }) => {
      setFormError(null);
      let saved: SalesInvoice;
      try {
        saved = await save.mutateAsync(toSalesInvoiceInput(value));
      } catch (error) {
        const errors = documentFormErrors(error, {
          header: salesInvoiceErrorHeader(value.deliveryChallanIds.length),
          lineFields: SALES_INVOICE_LINE_FIELDS,
          lineCount: value.lines.length,
        });
        applyServerFieldErrors(formApi, errors.fields);
        setFormError(errors.form);
        return;
      }
      await navigate(salesInvoicePaths.view(saved.id), { replace: true });
    },
  });

  const lastCustomerId = useRef(defaults.customerId);

  /** The customer's default payment term goes into the form (only a prefill). */
  const prefillPaymentTerm = async (customerId: string) => {
    if (!canReadCustomers || customerId === '') return;
    let customer;
    try {
      customer = await fetchCustomer(queryClient, customerId);
    } catch {
      return;
    }
    if (form.getFieldValue('customerId') !== customerId) return;
    form.setFieldValue('paymentTermId', customer.paymentTerm?.id ?? '');
  };

  /**
   * Another customer: its payment term is prefilled, and the challans (of the old customer) no
   * longer apply, so they, their lines and the sales order are cleared.
   */
  const onCustomerChange = (customerId: string) => {
    if (customerId === lastCustomerId.current) return;
    lastCustomerId.current = customerId;
    if (form.getFieldValue('deliveryChallanIds').length > 0) {
      form.setFieldValue('deliveryChallanIds', [], { dontRunListeners: true });
      form.setFieldValue('lines', [], { dontRunListeners: true });
    }
    if (form.getFieldValue('salesOrderId') !== '') {
      form.setFieldValue('salesOrderId', '', { dontRunListeners: true });
    }
    void prefillPaymentTerm(customerId);
  };

  /** A challan was added: its lines left to invoice are appended; a common sales order is set. */
  const onChallanAdded = async (deliveryChallanId: string) => {
    let billable: SalesInvoiceBillable;
    try {
      billable = await fetchBillable(queryClient, deliveryChallanId);
    } catch (error) {
      // The challan stays chosen; the server names its problem on save.
      setFormError(serverFormErrors(error, { fields: [] }).form);
      return;
    }
    // The user may have removed it (or changed the customer) meanwhile.
    const ids = form.getFieldValue('deliveryChallanIds');
    if (!ids.includes(deliveryChallanId)) return;
    clearServerErrors(form);
    setFormError(null);
    form.setFieldValue(
      'lines',
      addChallanLines(form.getFieldValue('lines'), linesFromBillable(billable)),
      {
        dontRunListeners: true,
      },
    );
    if (form.getFieldValue('salesOrderId') === '') {
      const known = ids.flatMap((id) => {
        const data = queryClient.getQueryData<SalesInvoiceBillable>(billableQuery(id).queryKey);
        return data === undefined ? [] : [data.deliveryChallan];
      });
      form.setFieldValue('salesOrderId', commonSalesOrderId(known), { dontRunListeners: true });
    }
  };

  /** A challan was removed: the lines taken from it go too (when its lines are known). */
  const onChallanRemoved = (deliveryChallanId: string) => {
    const billable = queryClient.getQueryData<SalesInvoiceBillable>(
      billableQuery(deliveryChallanId).queryKey,
    );
    if (billable === undefined) return;
    clearServerErrors(form);
    const lineIds = new Set(billable.lines.map((line) => line.deliveryChallanLineId));
    form.setFieldValue('lines', removeChallanLines(form.getFieldValue('lines'), lineIds), {
      dontRunListeners: true,
    });
  };

  const customerId = useSelector(form.store, (state) => state.values.customerId);
  const challanIds = useSelector(form.store, (state) => state.values.deliveryChallanIds);
  const customer = useCustomerRecord(customerId);
  const taxMode = previewTaxMode(
    companyStateCode,
    customerGstState(customer, invoice?.customer, customerId),
  );

  const challans = useChosenChallans(challanIds);
  const challanSource = useMemo(() => billableChallanOptions(customerId), [customerId]);
  const knownOrders = useMemo<KnownOrder[]>(
    () => [
      ...(invoice?.salesOrder ? [invoice.salesOrder] : []),
      ...[...challans.values()].flatMap((data) =>
        data.deliveryChallan.salesOrder === null ? [] : [data.deliveryChallan.salesOrder],
      ),
    ],
    [invoice, challans],
  );
  const orderSource = useMemo(() => challanOrderOptions(knownOrders), [knownOrders]);

  const chosenChallan = (id: string): ChosenChallan => {
    const data = challans.get(id);
    if (data !== undefined) {
      return {
        number: data.deliveryChallan.number,
        details: formatDate(data.deliveryChallan.documentDate),
      };
    }
    const saved = invoice?.deliveryChallans.find((challan) => challan.id === id);
    return { number: saved?.number ?? 'Delivery challan', details: '' };
  };

  const knownItems = useMemo<DocumentItemRef[]>(
    () => [
      ...(invoice?.lines.map((line) => line.item) ?? []),
      ...[...challans.values()].flatMap((data) => data.lines.map((line) => line.item)),
    ],
    [invoice, challans],
  );
  const units = useMemo(
    () => ({
      sources: [...challans.values()].flatMap((data) =>
        knownLineUnits(data.lines, (line) => line.deliveryChallanLineId),
      ),
      saved: knownLineUnits(invoice?.lines, (line) => line.deliveryChallanLineId),
      sourceLineId: (line: SalesInvoiceLineValues) => line.deliveryChallanLineId,
    }),
    [invoice, challans],
  );
  const extraColumns = useMemo(() => billableColumns(challans), [challans]);

  return (
    <div className="flex flex-col gap-4">
      <PageHeader
        title={invoice === null ? 'New sales invoice' : 'Edit draft sales invoice'}
        description="Bills goods delivered on posted challans. Saved as a draft; post it when it is final: it then gets its number."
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
                  <form.AppField name="documentDate">
                    {(field) => <field.DateField label="Date" required />}
                  </form.AppField>
                  <form.AppField name="dueDate">
                    {(field) => (
                      <field.DateField
                        label="Due date"
                        description="Leave empty to set it from the payment term (invoice date + the term's days)."
                      />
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
                  <form.AppField name="salesOrderId">
                    {(field) => (
                      <field.ComboboxField
                        label="Sales order"
                        source={orderSource}
                        placeholder="No sales order"
                        description="Optional. Set from the chosen challans when they share one order."
                        clearable
                      />
                    )}
                  </form.AppField>
                </div>
              </CardContent>
            </Card>
            <Card>
              <CardContent>
                <form.AppField name="deliveryChallanIds" mode="array">
                  {() => (
                    <SalesInvoiceChallansField
                      source={challanSource}
                      chosen={chosenChallan}
                      disabled={customerId === ''}
                      onAdd={(id) => {
                        void onChallanAdded(id);
                      }}
                      onRemove={onChallanRemoved}
                    />
                  )}
                </form.AppField>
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
                      <DocumentLinesEditor<SalesInvoiceLineValues>
                        mode="priced"
                        newLine={emptySalesInvoiceLine}
                        taxMode={taxMode}
                        knownItems={knownItems}
                        isItemLocked={(line) => line.deliveryChallanLineId !== null}
                        extraColumns={extraColumns}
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
                invoice === null ? salesInvoicePaths.list : salesInvoicePaths.view(invoice.id)
              }
            />
          </FieldGroup>
        </form.Form>
      </form.AppForm>
    </div>
  );
}

/** "Challan" and "Left to invoice" next to each line taken from a challan (none while none is loaded). */
function billableColumns(
  challans: ReadonlyMap<string, SalesInvoiceBillable>,
): DocumentLineExtraColumn<SalesInvoiceLineValues>[] {
  if (challans.size === 0) return [];
  const byLine = new Map(
    [...challans.values()].flatMap((data) =>
      data.lines.map((line) => [line.deliveryChallanLineId, { data, line }] as const),
    ),
  );
  const found = (line: SalesInvoiceLineValues) =>
    line.deliveryChallanLineId === null ? undefined : byLine.get(line.deliveryChallanLineId);
  return [
    {
      header: 'Challan',
      cell: (line) => found(line)?.data.deliveryChallan.number ?? '—',
    },
    {
      header: 'Left to invoice',
      align: 'end',
      cell: (line) => {
        const entry = found(line);
        if (entry === undefined) return '—';
        const { item, billableQty } = entry.line;
        return `${formatQuantity(billableQty, item.uomDecimals)} ${item.uomCode}`;
      },
    },
  ];
}
