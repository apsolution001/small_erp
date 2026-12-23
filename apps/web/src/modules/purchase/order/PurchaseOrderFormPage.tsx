import type { PurchaseOrder } from '@erp/shared';
import { useSelector } from '@tanstack/react-form';
import { useQueryClient } from '@tanstack/react-query';
import { useMemo, useState } from 'react';
import { useNavigate } from 'react-router';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { FieldGroup } from '@/components/ui/field';
import { documentFormErrors } from '@/components/document/document-errors';
import {
  documentFormTexts,
  type DocumentFormWords,
} from '@/components/document/document-form-texts';
import { todayIso } from '@/components/document/document-format';
import { knownLineUnits } from '@/components/document/document-line-units';
import { emptyPricedLine } from '@/components/document/document-lines';
import { previewDocument, previewTaxMode } from '@/components/document/document-math';
import {
  fetchSupplier,
  useCanReadSuppliers,
  useSupplierRecord,
} from '@/components/document/document-parties';
import { DocumentLinesEditor } from '@/components/document/DocumentLinesEditor';
import { DocumentNotEditable } from '@/components/document/DocumentNotEditable';
import { DocumentTotals } from '@/components/document/DocumentTotals';
import { useCompanyStateCode } from '@/components/document/use-document-defaults';
import { useStaysEditable } from '@/components/document/use-stays-editable';
import { applyServerFieldErrors } from '@/core/forms/field-errors';
import { useAppForm } from '@/core/forms/app-form';
import { FormAlert } from '@/core/forms/FormAlert';
import { PageHeader } from '@/core/page/PageHeader';
import { PageQueryState } from '@/core/page/PageQueryState';
import { useRecordId } from '@/core/page/record-id';
import { purchaseItemOptions } from '@/modules/masters/item/item.api';
import { paymentTermApi } from '@/modules/masters/payment-term/payment-term.api';
import { supplierApi } from '@/modules/masters/supplier/supplier.api';
import { usePurchasePosting } from '../use-purchase-posting';
import { purchaseOrderApi, purchaseOrderLockedReason, purchaseOrderPaths } from './order.api';
import {
  emptyPurchaseOrderValues,
  PURCHASE_ORDER_HEADER_FIELDS,
  PURCHASE_ORDER_LINE_FIELDS,
  toPurchaseOrderFormValues,
  toPurchaseOrderInput,
} from './order-form';

const WORDS: DocumentFormWords = {
  entity: 'purchase order',
  posted: 'sent',
  draftNote: 'Saved as a draft. Post it when it is final: it then gets its number.',
  savedNote: 'Saving gives it its number and marks it sent.',
};

/** `/purchase/orders/new`: a new order, dated today. */
export function PurchaseOrderCreatePage() {
  return <PurchaseOrderForm order={null} />;
}

/** `/purchase/orders/:id/edit`: loads the order, then the same form while it is `editable`. */
export function PurchaseOrderEditPage() {
  const id = useRecordId();
  const query = purchaseOrderApi.useRecord(id);

  if (id === null || query.data === undefined) {
    return (
      <PageQueryState
        query={id === null ? null : query}
        backTo={purchaseOrderPaths.list}
        backLabel="All purchase orders"
      />
    );
  }
  // Keyed by id: the form starts from this order and is not reset by refetches.
  return <EditPurchaseOrder key={query.data.id} order={query.data} />;
}

function EditPurchaseOrder({ order }: { order: PurchaseOrder }) {
  const showForm = useStaysEditable(order.editable);
  if (!showForm) {
    return (
      <DocumentNotEditable
        viewTo={purchaseOrderPaths.view(order.id)}
        reason={purchaseOrderLockedReason(order.status)}
      />
    );
  }
  return <PurchaseOrderForm order={order} />;
}

/** Create + edit form. After saving, the PO's View page opens. */
function PurchaseOrderForm({ order }: { order: PurchaseOrder | null }) {
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const create = purchaseOrderApi.useCreate();
  const update = purchaseOrderApi.useUpdate(order?.id ?? '');
  const save = order === null ? create : update;
  const [formError, setFormError] = useState<string | null>(null);
  const { purchaseOrderPostingRequired } = usePurchasePosting();
  const texts = documentFormTexts(WORDS, order, purchaseOrderPostingRequired);
  const canReadSuppliers = useCanReadSuppliers();
  const companyStateCode = useCompanyStateCode();

  const form = useAppForm({
    defaultValues:
      order === null
        ? emptyPurchaseOrderValues(todayIso(), emptyPricedLine)
        : toPurchaseOrderFormValues(order),
    onSubmit: async ({ value, formApi }) => {
      setFormError(null);
      let saved: PurchaseOrder;
      try {
        saved = await save.mutateAsync(toPurchaseOrderInput(value));
      } catch (error) {
        const errors = documentFormErrors(error, {
          header: PURCHASE_ORDER_HEADER_FIELDS,
          lineFields: PURCHASE_ORDER_LINE_FIELDS,
          lineCount: value.lines.length,
        });
        applyServerFieldErrors(formApi, errors.fields);
        setFormError(errors.form);
        return;
      }
      await navigate(purchaseOrderPaths.view(saved.id), { replace: true });
    },
  });

  /** The supplier's default payment term goes into the form when the supplier changes. */
  const prefillFromSupplier = async (supplierId: string) => {
    if (!canReadSuppliers || supplierId === '') return;
    let supplier;
    try {
      supplier = await fetchSupplier(queryClient, supplierId);
    } catch {
      // Only a prefill: the user can still choose the term.
      return;
    }
    if (form.getFieldValue('supplierId') !== supplierId) return;
    form.setFieldValue('paymentTermId', supplier.paymentTerm?.id ?? '');
  };

  const supplierId = useSelector(form.store, (state) => state.values.supplierId);
  const supplier = useSupplierRecord(supplierId);
  const supplierStateCode =
    supplier?.address.stateCode ??
    (order !== null && order.supplier.id === supplierId ? order.supplier.stateCode : undefined);
  const taxMode = previewTaxMode(companyStateCode, supplierStateCode);
  const knownItems = order?.lines.map((line) => line.item);
  const units = useMemo(() => ({ saved: knownLineUnits(order?.lines) }), [order]);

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
                    name="supplierId"
                    listeners={{
                      onChange: ({ value }) => {
                        void prefillFromSupplier(value);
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
                    {(field) => <field.DateField label="Date" required />}
                  </form.AppField>
                  <form.AppField name="expectedDate">
                    {(field) => <field.DateField label="Expected date" description="Optional." />}
                  </form.AppField>
                  <form.AppField name="paymentTermId">
                    {(field) => (
                      <field.ComboboxField
                        label="Payment term"
                        source={paymentTermApi.options}
                        placeholder="No payment term"
                        description="Filled from the supplier; you can change it."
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
                        itemSource={purchaseItemOptions}
                        taxMode={taxMode}
                        knownItems={knownItems}
                        prefillRate="purchasePrice"
                        units={units}
                        showMinOrderHint
                      />
                    )}
                  </form.AppField>
                  <form.Subscribe selector={(state) => state.values.lines}>
                    {(lines) => {
                      const preview = previewDocument(lines, taxMode);
                      return (
                        <DocumentTotals
                          totals={preview.totals}
                          discount={preview.discount}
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
              label={texts.saveLabel}
              cancelTo={
                order === null ? purchaseOrderPaths.list : purchaseOrderPaths.view(order.id)
              }
            />
          </FieldGroup>
        </form.Form>
      </form.AppForm>
    </div>
  );
}
