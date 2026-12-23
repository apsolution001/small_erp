import type { GoodsReceipt } from '@erp/shared';
import { useSelector } from '@tanstack/react-form';
import { useQueryClient } from '@tanstack/react-query';
import { useMemo, useState } from 'react';
import { useNavigate, useSearchParams } from 'react-router';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { FieldGroup } from '@/components/ui/field';
import { documentFormErrors } from '@/components/document/document-errors';
import {
  documentFormTexts,
  type DocumentFormWords,
} from '@/components/document/document-form-texts';
import { formatQuantity, todayIso } from '@/components/document/document-format';
import type { DocumentItemRef } from '@/components/document/document-items';
import { knownLineUnits } from '@/components/document/document-line-units';
import { DocumentFormLoading } from '@/components/document/DocumentFormLoading';
import {
  DocumentLinesEditor,
  type DocumentLineExtraColumn,
} from '@/components/document/DocumentLinesEditor';
import { DocumentNotEditable } from '@/components/document/DocumentNotEditable';
import {
  useDefaultWarehousePrefill,
  useSingleWarehouse,
} from '@/components/document/use-document-defaults';
import { applyServerFieldErrors, clearServerErrors } from '@/core/forms/field-errors';
import { useAppForm } from '@/core/forms/app-form';
import { FormAlert } from '@/core/forms/FormAlert';
import { serverFormErrors } from '@/core/forms/server-errors';
import { PageHeader } from '@/core/page/PageHeader';
import { PageQueryState } from '@/core/page/PageQueryState';
import { parseRecordId, useRecordId } from '@/core/page/record-id';
import { supplierApi } from '@/modules/masters/supplier/supplier.api';
import { warehouseApi } from '@/modules/masters/warehouse/warehouse.api';
import { useBinColumn } from '@/modules/inventory/bin/bin.api';
import { purchaseOrderApi, purchaseOrderPendingQuery } from '../order/order.api';
import { usePurchasePosting } from '../use-purchase-posting';
import { openOrderOptions, type KnownOrder } from './open-order-options';
import { goodsReceiptApi, goodsReceiptPaths } from './receipt.api';
import {
  emptyGoodsReceiptLine,
  emptyGoodsReceiptValues,
  GOODS_RECEIPT_HEADER_FIELDS,
  GOODS_RECEIPT_LINE_FIELDS,
  linesFromPending,
  toGoodsReceiptFormValues,
  toGoodsReceiptInput,
  unlinkLines,
  type GoodsReceiptLineValues,
  type PurchaseOrderPending,
} from './receipt-form';

const WORDS: DocumentFormWords = {
  entity: 'goods receipt',
  posted: 'posted',
  draftNote: 'Saved as a draft. Posting it adds the quantities to stock and gives it its number.',
  savedNote:
    "Saving adds the quantities to stock and gives it its number. It can't be edited afterwards; cancel it and make a new one instead.",
};

const BACK = { backTo: goodsReceiptPaths.list, backLabel: 'All goods receipts' };

/**
 * `/purchase/receipts/new[?purchaseOrderId=…]`: a new draft GRN. Waits for the defaults first: the
 * only active warehouse (preselected) and, when opened from a PO, that PO's pending lines.
 */
export function GoodsReceiptCreatePage() {
  const [params] = useSearchParams();
  const purchaseOrderId = parseRecordId(params.get('purchaseOrderId') ?? undefined);
  const warehouse = useSingleWarehouse();
  const pending = purchaseOrderApi.usePending(purchaseOrderId);

  if (purchaseOrderId !== null && pending.data === undefined) {
    return <PageQueryState query={pending} {...BACK} />;
  }
  if (warehouse.isPending) return <DocumentFormLoading />;
  const fromOrder = pending.data ?? null;
  return (
    <GoodsReceiptForm
      receipt={null}
      defaults={emptyGoodsReceiptValues(todayIso(), warehouse.warehouseId, fromOrder)}
      knownOrder={knownOrderOf(fromOrder)}
    />
  );
}

/** `/purchase/receipts/:id/edit`: loads the draft, then the same form. */
export function GoodsReceiptEditPage() {
  const id = useRecordId();
  const query = goodsReceiptApi.useRecord(id);

  if (id === null || query.data === undefined) {
    return <PageQueryState query={id === null ? null : query} {...BACK} />;
  }
  const receipt = query.data;
  if (receipt.status !== 'DRAFT') {
    return <DocumentNotEditable viewTo={goodsReceiptPaths.view(receipt.id)} />;
  }
  return (
    <GoodsReceiptForm
      // Keyed by id: the form starts from this draft and is not reset by refetches.
      key={receipt.id}
      receipt={receipt}
      defaults={toGoodsReceiptFormValues(receipt)}
      knownOrder={receipt.purchaseOrder}
    />
  );
}

function knownOrderOf(pending: PurchaseOrderPending | null): KnownOrder | null {
  const order = pending?.purchaseOrder;
  if (order === undefined || order.number === null) return null;
  return { id: order.id, number: order.number };
}

/** Create + edit form of a draft. After saving, the GRN's View page opens. */
function GoodsReceiptForm({
  receipt,
  defaults,
  knownOrder,
}: {
  receipt: GoodsReceipt | null;
  defaults: ReturnType<typeof toGoodsReceiptFormValues>;
  knownOrder: KnownOrder | null;
}) {
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const create = goodsReceiptApi.useCreate();
  const update = goodsReceiptApi.useUpdate(receipt?.id ?? '');
  const save = receipt === null ? create : update;
  const [formError, setFormError] = useState<string | null>(null);
  const { goodsReceiptPostingRequired } = usePurchasePosting();
  const texts = documentFormTexts(WORDS, receipt, goodsReceiptPostingRequired);

  const form = useAppForm({
    defaultValues: defaults,
    onSubmit: async ({ value, formApi }) => {
      setFormError(null);
      let saved: GoodsReceipt;
      try {
        saved = await save.mutateAsync(toGoodsReceiptInput(value));
      } catch (error) {
        const errors = documentFormErrors(error, {
          header: GOODS_RECEIPT_HEADER_FIELDS,
          lineFields: GOODS_RECEIPT_LINE_FIELDS,
          lineCount: value.lines.length,
        });
        applyServerFieldErrors(formApi, errors.fields);
        setFormError(errors.form);
        return;
      }
      await navigate(goodsReceiptPaths.view(saved.id), { replace: true });
    },
  });

  /** Picking a PO fills the lines with what is still to receive on it (and its supplier). */
  const onOrderChange = async (orderId: string) => {
    if (orderId === '') {
      form.setFieldValue('lines', unlinkLines(form.getFieldValue('lines')), {
        dontRunListeners: true,
      });
      return;
    }
    let pending: PurchaseOrderPending;
    try {
      pending = await queryClient.query(purchaseOrderPendingQuery(orderId));
    } catch (error) {
      setFormError(serverFormErrors(error, { fields: [] }).form);
      return;
    }
    // The user may have picked another PO meanwhile.
    if (form.getFieldValue('purchaseOrderId') !== orderId) return;
    clearServerErrors(form);
    setFormError(null);
    form.setFieldValue('supplierId', pending.purchaseOrder.supplier.id, { dontRunListeners: true });
    form.setFieldValue('lines', linesFromPending(pending), { dontRunListeners: true });
  };

  /** Another supplier: the PO (of the old supplier) no longer applies. */
  const onSupplierChange = () => {
    if (form.getFieldValue('purchaseOrderId') === '') return;
    form.setFieldValue('purchaseOrderId', '', { dontRunListeners: true });
    form.setFieldValue('lines', unlinkLines(form.getFieldValue('lines')), {
      dontRunListeners: true,
    });
  };

  const supplierId = useSelector(form.store, (state) => state.values.supplierId);
  const orderId = useSelector(form.store, (state) => state.values.purchaseOrderId);
  const warehouseId = useSelector(form.store, (state) => state.values.warehouseId);
  const binColumns = useBinColumn(warehouseId);
  const prefillWarehouse = useDefaultWarehousePrefill(form, receipt === null);
  const orderSource = useMemo(
    () => openOrderOptions(supplierId, knownOrder),
    [supplierId, knownOrder],
  );
  const pending = purchaseOrderApi.usePending(orderId === '' ? null : orderId);
  const knownItems = useMemo<DocumentItemRef[]>(
    () => [
      ...(receipt?.lines.map((line) => line.item) ?? []),
      ...(pending.data?.lines.map((line) => line.item) ?? []),
    ],
    [receipt, pending.data],
  );
  const units = useMemo(
    () => ({
      sources: knownLineUnits(pending.data?.lines, (line) => line.purchaseOrderLineId),
      saved: knownLineUnits(receipt?.lines, (line) => line.purchaseOrderLineId),
      sourceLineId: (line: GoodsReceiptLineValues) => line.purchaseOrderLineId,
    }),
    [receipt, pending.data],
  );
  const extraColumns = useMemo(() => pendingColumn(pending.data), [pending.data]);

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
                  <form.AppField name="supplierId" listeners={{ onChange: onSupplierChange }}>
                    {(field) => (
                      <field.ComboboxField
                        label="Supplier"
                        source={supplierApi.options}
                        placeholder="Choose a supplier"
                      />
                    )}
                  </form.AppField>
                  <form.AppField
                    name="purchaseOrderId"
                    listeners={{
                      onChange: ({ value }) => {
                        void onOrderChange(value);
                      },
                    }}
                  >
                    {(field) => (
                      <field.ComboboxField
                        label="Purchase order"
                        source={orderSource}
                        placeholder="No purchase order"
                        description="Optional. Choosing one fills the lines with what is still to receive."
                        clearable
                      />
                    )}
                  </form.AppField>
                  <form.AppField name="documentDate">
                    {(field) => <field.DateField label="Date" required />}
                  </form.AppField>
                  <form.AppField name="warehouseId">
                    {(field) => (
                      <field.ComboboxField
                        label="Warehouse"
                        source={warehouseApi.options}
                        placeholder="Choose a warehouse"
                      />
                    )}
                  </form.AppField>
                  <form.AppField name="supplierDocNo">
                    {(field) => (
                      <field.TextField
                        label="Supplier document no."
                        description="The supplier's challan or invoice number. Optional."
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
                <form.AppField name="lines" mode="array">
                  {() => (
                    <DocumentLinesEditor<GoodsReceiptLineValues>
                      mode="qty"
                      newLine={emptyGoodsReceiptLine}
                      knownItems={knownItems}
                      isItemLocked={(line) => line.purchaseOrderLineId !== null}
                      extraColumns={extraColumns}
                      binColumns={binColumns}
                      units={units}
                      onItemChosen={prefillWarehouse}
                    />
                  )}
                </form.AppField>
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
                receipt === null ? goodsReceiptPaths.list : goodsReceiptPaths.view(receipt.id)
              }
            />
          </FieldGroup>
        </form.Form>
      </form.AppForm>
    </div>
  );
}

/** "Pending on PO" next to each line linked to a PO line (none without a PO). */
function pendingColumn(
  pending: PurchaseOrderPending | undefined,
): DocumentLineExtraColumn<GoodsReceiptLineValues>[] {
  if (pending === undefined) return [];
  const byLine = new Map(pending.lines.map((line) => [line.purchaseOrderLineId, line]));
  return [
    {
      header: 'Pending on PO',
      align: 'end',
      cell: (line) => {
        const found =
          line.purchaseOrderLineId === null ? undefined : byLine.get(line.purchaseOrderLineId);
        if (found === undefined) return '—';
        return `${formatQuantity(found.pendingQty, found.item.uomDecimals)} ${found.item.uomCode}`;
      },
    },
  ];
}
