import { PAYMENT_MODES, paiseToMoney, type Receipt } from '@erp/shared';
import { useSelector } from '@tanstack/react-form';
import { useEffect, useMemo, useRef, useState } from 'react';
import { useNavigate } from 'react-router';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { FieldGroup } from '@/components/ui/field';
import { formatAmount, todayIso } from '@/components/document/document-format';
import { DocumentNotEditable } from '@/components/document/DocumentNotEditable';
import { useAppForm } from '@/core/forms/app-form';
import { applyServerFieldErrors } from '@/core/forms/field-errors';
import { FormAlert } from '@/core/forms/FormAlert';
import { recordOptions } from '@/core/forms/select-options';
import { serverFormErrors } from '@/core/forms/server-errors';
import { PageHeader } from '@/core/page/PageHeader';
import { PageQueryState } from '@/core/page/PageQueryState';
import { useRecordId } from '@/core/page/record-id';
import { customerApi } from '@/modules/masters/customer/customer.api';
import { ReceiptAllocationsTable } from './components/ReceiptAllocationsTable';
import { receiptApi, receiptPaths, useReceivableOpenItems } from './receipt.api';
import { receiptFormErrors } from './receipt-errors';
import {
  emptyReceiptValues,
  fillReceiptOldestFirst,
  paiseOrZero,
  receiptAllocationField,
  receiptAllocationRows,
  toReceiptFormValues,
  toReceiptInput,
} from './receipt-form';

/** Receipt modes from the backend's fixed list (the same as payments). */
const MODE_OPTIONS = recordOptions(PAYMENT_MODES);

/** `/accounts/receipts/new`: a new draft, dated today. */
export function ReceiptCreatePage() {
  return <ReceiptForm receipt={null} />;
}

/** `/accounts/receipts/:id/edit`: loads the draft, then the same form. */
export function ReceiptEditPage() {
  const id = useRecordId();
  const query = receiptApi.useRecord(id);

  if (id === null || query.data === undefined) {
    return (
      <PageQueryState
        query={id === null ? null : query}
        backTo={receiptPaths.list}
        backLabel="All receipts"
      />
    );
  }
  if (query.data.status !== 'DRAFT') {
    return <DocumentNotEditable viewTo={receiptPaths.view(query.data.id)} />;
  }
  // Keyed by id: the form starts from this draft and is not reset by refetches.
  return <ReceiptForm key={query.data.id} receipt={query.data} />;
}

/**
 * Create + edit form of a draft receipt. Choosing the customer and the date lists its open
 * invoices (oldest due first); the user types what to settle per invoice or presses "Fill oldest
 * first". The TDS the customer deducted is typed by the user. After saving, the View page opens.
 */
function ReceiptForm({ receipt }: { receipt: Receipt | null }) {
  const navigate = useNavigate();
  const create = receiptApi.useCreate();
  const update = receiptApi.useUpdate(receipt?.id ?? '');
  const save = receipt === null ? create : update;
  const [formError, setFormError] = useState<string | null>(null);
  const rowsRef = useRef<ReturnType<typeof receiptAllocationRows>>([]);

  const form = useAppForm({
    defaultValues: receipt === null ? emptyReceiptValues(todayIso()) : toReceiptFormValues(receipt),
    onSubmit: async ({ value, formApi }) => {
      setFormError(null);
      const { input, keys } = toReceiptInput(value, rowsRef.current);
      let saved: Receipt;
      try {
        saved = await save.mutateAsync(input);
      } catch (error) {
        const errors = receiptFormErrors(error, keys);
        applyServerFieldErrors(formApi, errors.fields);
        setFormError(errors.form);
        return;
      }
      await navigate(receiptPaths.view(saved.id), { replace: true });
    },
  });

  const customerId = useSelector(form.store, (state) => state.values.customerId);
  const documentDate = useSelector(form.store, (state) => state.values.documentDate);
  const openItems = useReceivableOpenItems(customerId, documentDate, true);
  const answer = openItems.data?.customer.id === customerId ? openItems.data : undefined;
  const rows = useMemo(
    () =>
      receiptAllocationRows(
        answer?.items ?? [],
        receipt !== null && receipt.customer.id === customerId ? receipt : null,
      ),
    [answer, receipt, customerId],
  );
  // The form's submit reads the rows shown from here.
  useEffect(() => {
    rowsRef.current = rows;
  }, [rows]);

  /** Another customer: the old customer's amounts no longer apply. */
  const lastCustomerId = useRef(receipt?.customer.id ?? '');
  const onCustomerChange = (next: string) => {
    if (next === lastCustomerId.current) return;
    lastCustomerId.current = next;
    form.setFieldValue('allocations', {}, { dontRunListeners: true });
  };

  const fillOldest = () => {
    const values = form.state.values;
    const gross = paiseOrZero(values.amount) + paiseOrZero(values.tdsAmount);
    const amounts = fillReceiptOldestFirst(rows, gross);
    const allocations: Record<string, string> = {};
    for (const row of rows) {
      const amount = amounts.get(row.key);
      allocations[row.key] = amount === undefined ? '' : paiseToMoney(amount);
    }
    form.setFieldValue('allocations', allocations, { dontRunListeners: true });
    for (const row of rows) {
      form.setFieldMeta(receiptAllocationField(row.key), (meta) => ({ ...meta, errorMap: {} }));
    }
  };

  return (
    <div className="flex flex-col gap-4">
      <PageHeader
        title={receipt === null ? 'New receipt' : 'Edit draft receipt'}
        description="Money received from a customer, saved as a draft. Post it when it is final: it then gets its number and settles the invoices."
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
                    {(field) => (
                      <field.DateField
                        label="Date"
                        required
                        description="Invoices dated after it can't be settled by this receipt."
                      />
                    )}
                  </form.AppField>
                  <form.AppField name="mode">
                    {(field) => (
                      <field.SelectField
                        label="Received by"
                        options={MODE_OPTIONS}
                        placeholder="Choose how it was received"
                        required
                      />
                    )}
                  </form.AppField>
                  <form.AppField name="amount">
                    {(field) => (
                      <field.NumberField
                        label="Amount received"
                        required
                        description="What reached you (after the customer's TDS)."
                      />
                    )}
                  </form.AppField>
                  <form.AppField name="tdsAmount">
                    {(field) => (
                      <field.NumberField
                        label="TDS deducted by the customer"
                        description="As on the customer's TDS certificate; it settles invoices like money received."
                      />
                    )}
                  </form.AppField>
                  <form.AppField name="referenceNo">
                    {(field) => (
                      <field.TextField
                        label="Reference no."
                        description="Cheque, UTR or UPI reference."
                      />
                    )}
                  </form.AppField>
                  <form.AppField name="referenceDate">
                    {(field) => <field.DateField label="Reference date" />}
                  </form.AppField>
                </div>
              </CardContent>
            </Card>
            <Card>
              <CardHeader>
                <CardTitle>Invoices to settle</CardTitle>
                {answer !== undefined && answer.onAccount !== '0.00' && (
                  <CardDescription>
                    {`${formatAmount(answer.onAccount)} is already on account from this customer from earlier receipts.`}
                  </CardDescription>
                )}
              </CardHeader>
              <CardContent>
                {customerId === '' ? (
                  <p className="text-sm text-muted-foreground">
                    Choose the customer to see its open invoices.
                  </p>
                ) : openItems.isError ? (
                  <FormAlert message={serverFormErrors(openItems.error, { fields: [] }).form} />
                ) : (
                  <ReceiptAllocationsTable form={form} rows={rows} onFill={fillOldest} />
                )}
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
              cancelTo={receipt === null ? receiptPaths.list : receiptPaths.view(receipt.id)}
            />
          </FieldGroup>
        </form.Form>
      </form.AppForm>
    </div>
  );
}
