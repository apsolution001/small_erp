import { PAYMENT_MODES, paiseToMoney, type Payment } from '@erp/shared';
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
import { supplierApi } from '@/modules/masters/supplier/supplier.api';
import { PaymentAllocationsTable } from './components/PaymentAllocationsTable';
import { fillOldestFirst, suggestedTdsPaise } from './payment-allocation';
import { paymentApi, paymentPaths, useOpenItems } from './payment.api';
import { paymentFormErrors } from './payment-errors';
import {
  allocationField,
  allocationRows,
  emptyPaymentValues,
  paiseOrZero,
  toPaymentFormValues,
  toPaymentInput,
} from './payment-form';

/** Payment modes from the backend's fixed list. */
const MODE_OPTIONS = recordOptions(PAYMENT_MODES);

/** `/accounts/payments/new`: a new draft, dated today. */
export function PaymentCreatePage() {
  return <PaymentForm payment={null} />;
}

/** `/accounts/payments/:id/edit`: loads the draft, then the same form. */
export function PaymentEditPage() {
  const id = useRecordId();
  const query = paymentApi.useRecord(id);

  if (id === null || query.data === undefined) {
    return (
      <PageQueryState
        query={id === null ? null : query}
        backTo={paymentPaths.list}
        backLabel="All payments"
      />
    );
  }
  if (query.data.status !== 'DRAFT') {
    return <DocumentNotEditable viewTo={paymentPaths.view(query.data.id)} />;
  }
  // Keyed by id: the form starts from this draft and is not reset by refetches.
  return <PaymentForm key={query.data.id} payment={query.data} />;
}

/**
 * Create + edit form of a draft payment. Choosing the supplier and the date lists its open bills
 * (oldest due first); the user types what to settle per bill or presses "Fill oldest first". The
 * TDS is prefilled from the supplier's TDS % on the settled bills' taxable value until the user
 * types a TDS of their own. After saving, the payment's View page opens.
 */
function PaymentForm({ payment }: { payment: Payment | null }) {
  const navigate = useNavigate();
  const create = paymentApi.useCreate();
  const update = paymentApi.useUpdate(payment?.id ?? '');
  const save = payment === null ? create : update;
  const [formError, setFormError] = useState<string | null>(null);
  // A saved draft keeps its TDS; a new payment follows the prefill until the user types one.
  const tdsTyped = useRef(payment !== null);
  const rowsRef = useRef<ReturnType<typeof allocationRows>>([]);
  const tdsPctRef = useRef('0');

  const form = useAppForm({
    defaultValues: payment === null ? emptyPaymentValues(todayIso()) : toPaymentFormValues(payment),
    listeners: {
      onChange: ({ fieldApi, formApi }) => {
        const name = String(fieldApi.name);
        if (name === 'tdsAmount') {
          tdsTyped.current = true;
          return;
        }
        if (!name.startsWith('allocations.') || tdsTyped.current) return;
        const tds = suggestedTdsPaise(
          rowsRef.current,
          formApi.state.values.allocations,
          tdsPctRef.current,
        );
        formApi.setFieldValue('tdsAmount', tds === 0n ? '' : paiseToMoney(tds), {
          dontRunListeners: true,
        });
      },
    },
    onSubmit: async ({ value, formApi }) => {
      setFormError(null);
      const { input, keys } = toPaymentInput(value, rowsRef.current);
      let saved: Payment;
      try {
        saved = await save.mutateAsync(input);
      } catch (error) {
        const errors = paymentFormErrors(error, keys);
        applyServerFieldErrors(formApi, errors.fields);
        setFormError(errors.form);
        return;
      }
      await navigate(paymentPaths.view(saved.id), { replace: true });
    },
  });

  const supplierId = useSelector(form.store, (state) => state.values.supplierId);
  const documentDate = useSelector(form.store, (state) => state.values.documentDate);
  const openItems = useOpenItems(supplierId, documentDate, true);
  const answer = openItems.data?.supplier.id === supplierId ? openItems.data : undefined;
  const rows = useMemo(
    () =>
      allocationRows(
        answer?.items ?? [],
        payment !== null && payment.supplier.id === supplierId ? payment : null,
      ),
    [answer, payment, supplierId],
  );
  const tdsPct = answer?.supplier.tdsPct ?? '0';
  // The form's listeners and submit read the rows shown and the supplier's TDS % from these.
  useEffect(() => {
    rowsRef.current = rows;
    tdsPctRef.current = tdsPct;
  }, [rows, tdsPct]);

  /** Another supplier: the old supplier's amounts no longer apply. */
  const lastSupplierId = useRef(payment?.supplier.id ?? '');
  const onSupplierChange = (next: string) => {
    if (next === lastSupplierId.current) return;
    lastSupplierId.current = next;
    form.setFieldValue('allocations', {}, { dontRunListeners: true });
    if (!tdsTyped.current) form.setFieldValue('tdsAmount', '', { dontRunListeners: true });
  };

  const fillOldest = () => {
    const values = form.state.values;
    const result = fillOldestFirst(rows, paiseOrZero(values.amount), tdsPct);
    const allocations: Record<string, string> = {};
    for (const row of rows) {
      const amount = result.amounts.get(row.key);
      allocations[row.key] = amount === undefined ? '' : paiseToMoney(amount);
    }
    form.setFieldValue('allocations', allocations, { dontRunListeners: true });
    // The fill computes the TDS it deducts; typing a TDS later takes over again.
    form.setFieldValue('tdsAmount', result.tds === 0n ? '' : paiseToMoney(result.tds), {
      dontRunListeners: true,
    });
    tdsTyped.current = false;
    for (const row of rows) {
      form.setFieldMeta(allocationField(row.key), (meta) => ({ ...meta, errorMap: {} }));
    }
  };

  return (
    <div className="flex flex-col gap-4">
      <PageHeader
        title={payment === null ? 'New payment' : 'Edit draft payment'}
        description="A payment to a supplier, saved as a draft. Post it when it is final: it then gets its number and settles the bills."
      />
      <form.AppForm>
        <form.Form>
          <FieldGroup>
            <FormAlert message={formError} />
            <Card>
              <CardContent>
                <div className="grid gap-4 sm:grid-cols-2">
                  <form.AppField
                    name="supplierId"
                    listeners={{
                      onChange: ({ value }) => {
                        onSupplierChange(value);
                      },
                    }}
                  >
                    {(field) => (
                      <field.ComboboxField
                        label="Supplier"
                        source={supplierApi.options}
                        placeholder="Choose a supplier"
                      />
                    )}
                  </form.AppField>
                  <form.AppField name="documentDate">
                    {(field) => (
                      <field.DateField
                        label="Date"
                        required
                        description="Bills dated after it can't be settled by this payment."
                      />
                    )}
                  </form.AppField>
                  <form.AppField name="mode">
                    {(field) => (
                      <field.SelectField
                        label="Paid by"
                        options={MODE_OPTIONS}
                        placeholder="Choose how it was paid"
                        required
                      />
                    )}
                  </form.AppField>
                  <form.AppField name="amount">
                    {(field) => (
                      <field.NumberField
                        label="Amount paid"
                        required
                        description="What the supplier receives (after TDS)."
                      />
                    )}
                  </form.AppField>
                  <form.AppField name="tdsAmount">
                    {(field) => (
                      <field.NumberField
                        label="TDS deducted"
                        description={
                          answer === undefined
                            ? 'Prefilled from the supplier’s TDS %; you can change it.'
                            : `${answer.supplier.tdsPct}% of the settled bills’ taxable value; you can change it.`
                        }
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
                <CardTitle>Bills to settle</CardTitle>
                {answer !== undefined && answer.onAccount !== '0.00' && (
                  <CardDescription>
                    {`${formatAmount(answer.onAccount)} is already on account with this supplier from earlier payments.`}
                  </CardDescription>
                )}
              </CardHeader>
              <CardContent>
                {supplierId === '' ? (
                  <p className="text-sm text-muted-foreground">
                    Choose the supplier to see its open bills.
                  </p>
                ) : openItems.isError ? (
                  <FormAlert message={serverFormErrors(openItems.error, { fields: [] }).form} />
                ) : (
                  <PaymentAllocationsTable form={form} rows={rows} onFill={fillOldest} />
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
              cancelTo={payment === null ? paymentPaths.list : paymentPaths.view(payment.id)}
            />
          </FieldGroup>
        </form.Form>
      </form.AppForm>
    </div>
  );
}
