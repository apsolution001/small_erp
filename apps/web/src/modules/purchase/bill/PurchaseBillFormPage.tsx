import type { GoodsReceipt, PurchaseBill } from '@erp/shared';
import { useSelector } from '@tanstack/react-form';
import { useQueries, useQueryClient, type UseQueryResult } from '@tanstack/react-query';
import { useMemo, useRef, useState } from 'react';
import { useNavigate } from 'react-router';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { FieldGroup } from '@/components/ui/field';
import { documentFormErrors } from '@/components/document/document-errors';
import {
  documentFormTexts,
  type DocumentFormWords,
} from '@/components/document/document-form-texts';
import { formatDate, formatQuantity, todayIso } from '@/components/document/document-format';
import { useCanReadItems, type DocumentItemRef } from '@/components/document/document-items';
import { knownLineUnits } from '@/components/document/document-line-units';
import { previewDocument, previewTaxMode } from '@/components/document/document-math';
import {
  fetchSupplier,
  useCanReadSuppliers,
  useSupplierRecord,
} from '@/components/document/document-parties';
import {
  DocumentLinesEditor,
  type DocumentLineExtraColumn,
} from '@/components/document/DocumentLinesEditor';
import { DocumentNotEditable } from '@/components/document/DocumentNotEditable';
import { DocumentTotals } from '@/components/document/DocumentTotals';
import { useCompanyStateCode } from '@/components/document/use-document-defaults';
import { applyServerFieldErrors, clearServerErrors } from '@/core/forms/field-errors';
import { useAppForm } from '@/core/forms/app-form';
import { FormAlert } from '@/core/forms/FormAlert';
import { serverFormErrors } from '@/core/forms/server-errors';
import { PageHeader } from '@/core/page/PageHeader';
import { PageQueryState } from '@/core/page/PageQueryState';
import { useRecordId } from '@/core/page/record-id';
import { usePermission } from '@/core/permissions/use-permission';
import { paymentTermApi } from '@/modules/masters/payment-term/payment-term.api';
import { supplierApi } from '@/modules/masters/supplier/supplier.api';
import { postedReceiptOptions } from '../return/posted-receipt-options';
import { usePurchasePosting } from '../use-purchase-posting';
import { goodsReceiptQuery, purchaseBillApi, purchaseBillPaths } from './bill.api';
import { billOrderOptions, type KnownOrder } from './bill-order-options';
import { fetchReceiptLines } from './bill-receipt-lines';
import {
  addReceiptLines,
  emptyPurchaseBillLine,
  emptyPurchaseBillValues,
  PURCHASE_BILL_LINE_FIELDS,
  purchaseBillErrorHeader,
  removeReceiptLines,
  toPurchaseBillFormValues,
  toPurchaseBillInput,
  unlinkBillLines,
  type PurchaseBillLineValues,
} from './bill-form';
import { BillReceiptsField, type ChosenReceipt } from './BillReceiptsField';

const WORDS: DocumentFormWords = {
  entity: 'purchase bill',
  posted: 'posted',
  draftNote:
    "The supplier's bill, saved as a draft. Post it when it is final: it then gets its number.",
  savedNote:
    "The supplier's bill. Saving gives it its number and makes it payable. It can't be edited afterwards; cancel it and make a new one instead.",
};

const NO_RECEIPTS: PurchaseBill['goodsReceipts'] = [];

/** `/purchase/bills/new`: a new draft, dated today. */
export function PurchaseBillCreatePage() {
  return <PurchaseBillForm bill={null} />;
}

/** `/purchase/bills/:id/edit`: loads the draft, then the same form. */
export function PurchaseBillEditPage() {
  const id = useRecordId();
  const query = purchaseBillApi.useRecord(id);

  if (id === null || query.data === undefined) {
    return (
      <PageQueryState
        query={id === null ? null : query}
        backTo={purchaseBillPaths.list}
        backLabel="All purchase bills"
      />
    );
  }
  if (query.data.status !== 'DRAFT') {
    return <DocumentNotEditable viewTo={purchaseBillPaths.view(query.data.id)} />;
  }
  // Keyed by id: the form starts from this draft and is not reset by refetches.
  return <PurchaseBillForm key={query.data.id} bill={query.data} />;
}

/** The loaded records of the chosen GRNs, by id (module-level, so TanStack memoizes the result). */
function receiptsById(results: readonly UseQueryResult<GoodsReceipt>[]): Map<string, GoodsReceipt> {
  const byId = new Map<string, GoodsReceipt>();
  for (const result of results) {
    if (result.data !== undefined) byId.set(result.data.id, result.data);
  }
  return byId;
}

/** The chosen GRNs' records (cached with the GRN View page); only asked when allowed. */
function useChosenReceipts(ids: readonly string[], enabled: boolean): Map<string, GoodsReceipt> {
  return useQueries({
    queries: ids.map((id) => ({ ...goodsReceiptQuery(id), enabled })),
    combine: receiptsById,
  });
}

/** Create + edit form of a draft. After saving, the bill's View page opens. */
function PurchaseBillForm({ bill }: { bill: PurchaseBill | null }) {
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const create = purchaseBillApi.useCreate();
  const update = purchaseBillApi.useUpdate(bill?.id ?? '');
  const save = bill === null ? create : update;
  const [formError, setFormError] = useState<string | null>(null);
  const { purchaseBillPostingRequired } = usePurchasePosting();
  const texts = documentFormTexts(WORDS, bill, purchaseBillPostingRequired);
  const canReadSuppliers = useCanReadSuppliers();
  const canReadReceipts = usePermission('purchase.receipt.view');
  const canReadOrders = usePermission('purchase.order.view');
  const canReadItems = useCanReadItems();
  const companyStateCode = useCompanyStateCode();

  const form = useAppForm({
    defaultValues:
      bill === null ? emptyPurchaseBillValues(todayIso()) : toPurchaseBillFormValues(bill),
    onSubmit: async ({ value, formApi }) => {
      setFormError(null);
      let saved: PurchaseBill;
      try {
        saved = await save.mutateAsync(toPurchaseBillInput(value));
      } catch (error) {
        const errors = documentFormErrors(error, {
          header: purchaseBillErrorHeader(value.goodsReceiptIds.length),
          lineFields: PURCHASE_BILL_LINE_FIELDS,
          lineCount: value.lines.length,
        });
        applyServerFieldErrors(formApi, errors.fields);
        setFormError(errors.form);
        return;
      }
      await navigate(purchaseBillPaths.view(saved.id), { replace: true });
    },
  });

  const lastSupplierId = useRef(bill?.supplier.id ?? '');

  /**
   * Another supplier: its default payment term is prefilled, and the PO and GRNs (of the old
   * supplier) no longer apply, so they are cleared and the lines unlinked from them.
   */
  const onSupplierChange = async (supplierId: string) => {
    // Choosing the same supplier again changes nothing (keeps the PO, GRNs and links).
    if (supplierId === lastSupplierId.current) return;
    lastSupplierId.current = supplierId;
    setFormError(null);
    if (form.getFieldValue('purchaseOrderId') !== '') {
      form.setFieldValue('purchaseOrderId', '', { dontRunListeners: true });
    }
    if (form.getFieldValue('goodsReceiptIds').length > 0) {
      form.setFieldValue('goodsReceiptIds', [], { dontRunListeners: true });
      form.setFieldValue('lines', unlinkBillLines(form.getFieldValue('lines')), {
        dontRunListeners: true,
      });
    }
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

  /**
   * A GRN was added: its lines are appended, priced from its PO (or the item master). A GRN returned
   * in full has none; the form says so.
   */
  const onReceiptAdded = async (goodsReceiptId: string) => {
    let receipt: GoodsReceipt;
    let added: PurchaseBillLineValues[];
    try {
      ({ receipt, lines: added } = await fetchReceiptLines(queryClient, goodsReceiptId, {
        canReadOrders,
        canReadItems,
      }));
    } catch (error) {
      // The GRN stays chosen; its lines can be added by hand.
      setFormError(serverFormErrors(error, { fields: [] }).form);
      return;
    }
    // The user may have removed it (or changed the supplier) meanwhile.
    if (!form.getFieldValue('goodsReceiptIds').includes(goodsReceiptId)) return;
    clearServerErrors(form);
    setFormError(
      added.length > 0
        ? null
        : `Everything on ${receipt.number ?? 'this goods receipt'} was returned to the supplier, so nothing on it is left to bill. Remove it from the bill.`,
    );
    form.setFieldValue('lines', addReceiptLines(form.getFieldValue('lines'), added), {
      dontRunListeners: true,
    });
  };

  /** A GRN was removed: the lines taken from it go too (when its lines are known). */
  const onReceiptRemoved = (goodsReceiptId: string) => {
    // The message may be about this GRN (returned in full, or its lines could not be read).
    setFormError(null);
    const receipt = queryClient.getQueryData<GoodsReceipt>(
      goodsReceiptQuery(goodsReceiptId).queryKey,
    );
    if (receipt === undefined) return;
    clearServerErrors(form);
    const lineIds = new Set(receipt.lines.map((line) => line.id));
    form.setFieldValue('lines', removeReceiptLines(form.getFieldValue('lines'), lineIds), {
      dontRunListeners: true,
    });
  };

  const supplierId = useSelector(form.store, (state) => state.values.supplierId);
  const receiptIds = useSelector(form.store, (state) => state.values.goodsReceiptIds);
  const supplier = useSupplierRecord(supplierId);
  const supplierStateCode =
    supplier?.address.stateCode ??
    (bill !== null && bill.supplier.id === supplierId ? bill.supplier.stateCode : undefined);
  const taxMode = previewTaxMode(companyStateCode, supplierStateCode);

  const knownOrder: KnownOrder | null = bill?.purchaseOrder ?? null;
  const knownReceipts = bill?.goodsReceipts ?? NO_RECEIPTS;
  const orderSource = useMemo(
    () => billOrderOptions(supplierId, knownOrder),
    [supplierId, knownOrder],
  );
  const receiptSource = useMemo(() => postedReceiptOptions(supplierId, null, ''), [supplierId]);
  const receipts = useChosenReceipts(receiptIds, canReadReceipts);

  const chosenReceipt = (id: string): ChosenReceipt => {
    const record = receipts.get(id);
    if (record !== undefined) {
      return {
        number: record.number ?? 'Draft goods receipt',
        details: `${formatDate(record.documentDate)}, ${record.warehouse.name}`,
      };
    }
    const saved = knownReceipts.find((receipt) => receipt.id === id);
    return { number: saved?.number ?? 'Goods receipt', details: '' };
  };

  const knownItems = useMemo<DocumentItemRef[]>(
    () => [
      ...(bill?.lines.map((line) => line.item) ?? []),
      ...[...receipts.values()].flatMap((receipt) => receipt.lines.map((line) => line.item)),
    ],
    [bill, receipts],
  );
  const units = useMemo(
    () => ({
      sources: [...receipts.values()].flatMap((receipt) =>
        knownLineUnits(receipt.lines, (line) => line.id),
      ),
      saved: knownLineUnits(bill?.lines, (line) => line.goodsReceiptLineId),
      sourceLineId: (line: PurchaseBillLineValues) => line.goodsReceiptLineId,
    }),
    [bill, receipts],
  );
  const extraColumns = useMemo(() => receivedColumns(receipts), [receipts]);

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
                        void onSupplierChange(value);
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
                  <form.AppField name="purchaseOrderId">
                    {(field) => (
                      <field.ComboboxField
                        label="Purchase order"
                        source={orderSource}
                        placeholder="No purchase order"
                        description={
                          supplierId === ''
                            ? 'Choose the supplier first.'
                            : 'Optional. Sent orders of this supplier.'
                        }
                        disabled={supplierId === ''}
                        clearable
                      />
                    )}
                  </form.AppField>
                  <form.AppField name="supplierBillNo">
                    {(field) => (
                      <field.TextField
                        label="Supplier bill no."
                        description="The number on the supplier's bill."
                      />
                    )}
                  </form.AppField>
                  <form.AppField name="supplierBillDate">
                    {(field) => <field.DateField label="Supplier bill date" required />}
                  </form.AppField>
                  <form.AppField name="documentDate">
                    {(field) => <field.DateField label="Date" required />}
                  </form.AppField>
                  <form.AppField name="dueDate">
                    {(field) => (
                      <field.DateField
                        label="Due date"
                        description="Leave empty to set it from the payment term (supplier bill date + the term's days)."
                      />
                    )}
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
              <CardContent>
                <form.AppField name="goodsReceiptIds" mode="array">
                  {() => (
                    <BillReceiptsField
                      source={receiptSource}
                      chosen={chosenReceipt}
                      disabled={supplierId === ''}
                      onAdd={(id) => {
                        void onReceiptAdded(id);
                      }}
                      onRemove={onReceiptRemoved}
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
                      <DocumentLinesEditor<PurchaseBillLineValues>
                        mode="priced"
                        newLine={emptyPurchaseBillLine}
                        taxMode={taxMode}
                        knownItems={knownItems}
                        isItemLocked={(line) => line.goodsReceiptLineId !== null}
                        extraColumns={extraColumns}
                        prefillRate="purchasePrice"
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
              label={texts.saveLabel}
              cancelTo={bill === null ? purchaseBillPaths.list : purchaseBillPaths.view(bill.id)}
            />
          </FieldGroup>
        </form.Form>
      </form.AppForm>
    </div>
  );
}

/** "GRN", "Received" and "Returned" next to each line taken from a GRN (none while none is loaded). */
function receivedColumns(
  receipts: ReadonlyMap<string, GoodsReceipt>,
): DocumentLineExtraColumn<PurchaseBillLineValues>[] {
  if (receipts.size === 0) return [];
  const byLine = new Map(
    [...receipts.values()].flatMap((receipt) =>
      receipt.lines.map((line) => [line.id, { receipt, line }] as const),
    ),
  );
  const found = (line: PurchaseBillLineValues) =>
    line.goodsReceiptLineId === null ? undefined : byLine.get(line.goodsReceiptLineId);
  return [
    {
      header: 'GRN',
      cell: (line) => found(line)?.receipt.number ?? '—',
    },
    {
      header: 'Received',
      align: 'end',
      cell: (line) => {
        const entry = found(line);
        if (entry === undefined) return '—';
        const { item, qty } = entry.line;
        return `${formatQuantity(qty, item.uomDecimals)} ${item.uomCode}`;
      },
    },
    {
      header: 'Returned',
      align: 'end',
      cell: (line) => {
        const entry = found(line);
        if (entry === undefined) return '—';
        const { item, returnedQty } = entry.line;
        return `${formatQuantity(returnedQty, item.uomDecimals)} ${item.uomCode}`;
      },
    },
  ];
}
