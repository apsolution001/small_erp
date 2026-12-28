import type { PurchaseReturn } from '@erp/shared';
import { useSelector } from '@tanstack/react-form';
import { useQueryClient } from '@tanstack/react-query';
import { useMemo, useState } from 'react';
import { useNavigate, useSearchParams } from 'react-router';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { FieldDescription, FieldGroup } from '@/components/ui/field';
import { documentFormErrors } from '@/components/document/document-errors';
import {
  documentFormTexts,
  type DocumentFormWords,
} from '@/components/document/document-form-texts';
import { formatDate, formatQuantity, todayIso } from '@/components/document/document-format';
import type { DocumentItemRef } from '@/components/document/document-items';
import { knownLineUnits } from '@/components/document/document-line-units';
import { DocumentFormLoading } from '@/components/document/DocumentFormLoading';
import {
  DocumentLinesEditor,
  type DocumentLineExtraColumn,
} from '@/components/document/DocumentLinesEditor';
import { DocumentNotEditable } from '@/components/document/DocumentNotEditable';
import { applyServerFieldErrors, clearServerErrors } from '@/core/forms/field-errors';
import { useAppForm } from '@/core/forms/app-form';
import { FormAlert } from '@/core/forms/FormAlert';
import { serverFormErrors } from '@/core/forms/server-errors';
import { DetailItem, DetailList } from '@/core/page/DetailList';
import { PageHeader } from '@/core/page/PageHeader';
import { useBinColumn } from '@/modules/inventory/bin/bin.api';
import { PageQueryState } from '@/core/page/PageQueryState';
import { parseRecordId, useRecordId } from '@/core/page/record-id';
import { usePurchasePosting } from '../use-purchase-posting';
import { returnableReceiptOptions, type KnownReceipt } from './posted-receipt-options';
import {
  purchaseReturnApi,
  purchaseReturnPaths,
  returnableQuery,
  type GoodsReceiptReturnable,
} from './return.api';
import {
  emptyPurchaseReturnValues,
  linesFromReturnable,
  PURCHASE_RETURN_HEADER_FIELDS,
  PURCHASE_RETURN_LINE_FIELDS,
  toFormLineErrors,
  toPurchaseReturnFormValues,
  toPurchaseReturnSubmission,
  type PurchaseReturnFormValues,
  type PurchaseReturnLineValues,
} from './return-form';

const WORDS: DocumentFormWords = {
  entity: 'purchase return',
  posted: 'posted',
  draftNote:
    'Goods sent back to the supplier from a goods receipt. Saved as a draft; posting it takes the quantities out of stock and gives it its number.',
  savedNote:
    "Goods sent back to the supplier from a goods receipt. Saving takes the quantities out of stock and gives it its number. It can't be edited afterwards; cancel it and make a new one instead.",
};

const BACK = { backTo: purchaseReturnPaths.list, backLabel: 'All purchase returns' };

/** Every line of a return is a GRN line: its item is never changed here. */
const ITEM_LOCKED = () => true;

/** Rows are created from the GRN only. */
function noNewLine(): PurchaseReturnLineValues {
  return { itemId: '', qty: '', uomId: null, goodsReceiptLineId: '', binId: '' };
}

/**
 * `/purchase/returns/new[?goodsReceiptId=…]`: a new draft return. Opened from a GRN (its "Return
 * goods"), it waits for that GRN's returnable lines first, so the form opens filled.
 */
export function PurchaseReturnCreatePage() {
  const [params] = useSearchParams();
  const goodsReceiptId = parseRecordId(params.get('goodsReceiptId') ?? undefined);
  const returnable = purchaseReturnApi.useReturnable(goodsReceiptId);

  if (goodsReceiptId !== null && returnable.data === undefined) {
    return <PageQueryState query={returnable} {...BACK} />;
  }
  const fromReceipt = returnable.data ?? null;
  return (
    <PurchaseReturnForm
      draft={null}
      defaults={emptyPurchaseReturnValues(todayIso(), fromReceipt)}
      knownReceipt={knownReceiptOf(fromReceipt)}
    />
  );
}

/** `/purchase/returns/:id/edit`: loads the draft and its GRN's returnable lines, then the form. */
export function PurchaseReturnEditPage() {
  const id = useRecordId();
  const query = purchaseReturnApi.useRecord(id);
  const draft = query.data;
  const returnable = purchaseReturnApi.useReturnable(
    draft?.status === 'DRAFT' ? draft.goodsReceipt.id : null,
  );

  if (id === null || draft === undefined) {
    return <PageQueryState query={id === null ? null : query} {...BACK} />;
  }
  if (draft.status !== 'DRAFT') {
    return <DocumentNotEditable viewTo={purchaseReturnPaths.view(draft.id)} />;
  }
  // Without the returnable lines (not allowed, failed) the draft's own lines are still editable.
  if (returnable.isPending) return <DocumentFormLoading />;
  return (
    <PurchaseReturnForm
      // Keyed by id: the form starts from this draft and is not reset by refetches.
      key={draft.id}
      draft={draft}
      defaults={toPurchaseReturnFormValues(draft, returnable.data)}
      knownReceipt={draft.goodsReceipt}
    />
  );
}

function knownReceiptOf(returnable: GoodsReceiptReturnable | null): KnownReceipt | null {
  const receipt = returnable?.goodsReceipt;
  if (receipt === undefined || receipt.number === null) return null;
  return { id: receipt.id, number: receipt.number };
}

/** Create + edit form of a draft. After saving, the return's View page opens. */
function PurchaseReturnForm({
  draft,
  defaults,
  knownReceipt,
}: {
  draft: PurchaseReturn | null;
  defaults: PurchaseReturnFormValues;
  knownReceipt: KnownReceipt | null;
}) {
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const create = purchaseReturnApi.useCreate();
  const update = purchaseReturnApi.useUpdate(draft?.id ?? '');
  const save = draft === null ? create : update;
  const [formError, setFormError] = useState<string | null>(null);
  const { purchaseReturnPostingRequired } = usePurchasePosting();
  const texts = documentFormTexts(WORDS, draft, purchaseReturnPostingRequired);

  const form = useAppForm({
    defaultValues: defaults,
    onSubmit: async ({ value, formApi }) => {
      setFormError(null);
      const { input, formIndexOf } = toPurchaseReturnSubmission(value);
      let saved: PurchaseReturn;
      try {
        saved = await save.mutateAsync(input);
      } catch (error) {
        const errors = documentFormErrors(error, {
          header: PURCHASE_RETURN_HEADER_FIELDS,
          lineFields: PURCHASE_RETURN_LINE_FIELDS,
          lineCount: input.lines.length,
        });
        applyServerFieldErrors(formApi, toFormLineErrors(errors.fields, formIndexOf));
        setFormError(errors.form);
        return;
      }
      await navigate(purchaseReturnPaths.view(saved.id), { replace: true });
    },
  });

  /** Picking a GRN fills the rows with its lines still to return. */
  const onReceiptChange = async (goodsReceiptId: string) => {
    if (goodsReceiptId === '') {
      form.setFieldValue('lines', [], { dontRunListeners: true });
      return;
    }
    let returnable: GoodsReceiptReturnable;
    try {
      returnable = await queryClient.query(returnableQuery(goodsReceiptId));
    } catch (error) {
      setFormError(serverFormErrors(error, { fields: [] }).form);
      return;
    }
    // The user may have picked another GRN meanwhile.
    if (form.getFieldValue('goodsReceiptId') !== goodsReceiptId) return;
    clearServerErrors(form);
    setFormError(null);
    form.setFieldValue('lines', linesFromReturnable(returnable), { dontRunListeners: true });
  };

  const goodsReceiptId = useSelector(form.store, (state) => state.values.goodsReceiptId);
  const lineCount = useSelector(form.store, (state) => state.values.lines.length);
  const receiptSource = useMemo(
    () => returnableReceiptOptions(knownReceipt, 'Saved on this return'),
    [knownReceipt],
  );
  const returnable = purchaseReturnApi.useReturnable(goodsReceiptId === '' ? null : goodsReceiptId);
  const receipt = returnable.data?.goodsReceipt;
  const binColumns = useBinColumn(receipt?.warehouse.id);
  const knownItems = useMemo<DocumentItemRef[]>(
    () => [
      ...(draft?.lines.map((line) => line.item) ?? []),
      ...(returnable.data?.lines.map((line) => line.item) ?? []),
    ],
    [draft, returnable.data],
  );
  const units = useMemo(
    () => ({
      sources: knownLineUnits(returnable.data?.lines, (line) => line.goodsReceiptLineId),
      saved: knownLineUnits(draft?.lines, (line) => line.goodsReceiptLineId),
      sourceLineId: (line: PurchaseReturnLineValues) => line.goodsReceiptLineId,
    }),
    [draft, returnable.data],
  );
  const extraColumns = useMemo(() => returnableColumn(returnable.data), [returnable.data]);
  const nothingLeft =
    receipt !== undefined && returnable.data?.lines.length === 0 && lineCount === 0;

  return (
    <div className="flex flex-col gap-4">
      <PageHeader title={texts.title} description={texts.description} />
      <form.AppForm>
        <form.Form>
          <FieldGroup>
            <FormAlert message={formError} />
            <Card>
              <CardContent>
                <FieldGroup>
                  <div className="grid gap-4 sm:grid-cols-2">
                    <form.AppField
                      name="goodsReceiptId"
                      listeners={{
                        onChange: ({ value }) => {
                          void onReceiptChange(value);
                        },
                      }}
                    >
                      {(field) => (
                        <field.ComboboxField
                          label="Goods receipt"
                          source={receiptSource}
                          placeholder="Choose a goods receipt"
                          description="A posted receipt. Its lines still to return are listed below."
                        />
                      )}
                    </form.AppField>
                    <form.AppField name="documentDate">
                      {(field) => <field.DateField label="Date" required />}
                    </form.AppField>
                    <form.AppField name="reason">
                      {(field) => (
                        <field.TextField
                          label="Reason"
                          description="Why the goods go back. Optional."
                        />
                      )}
                    </form.AppField>
                  </div>
                  {receipt !== undefined && (
                    <DetailList>
                      <DetailItem label="Supplier">{`${receipt.supplier.code} — ${receipt.supplier.name}`}</DetailItem>
                      <DetailItem label="Warehouse">{`${receipt.warehouse.code} — ${receipt.warehouse.name}`}</DetailItem>
                      <DetailItem label="Receipt date">
                        {formatDate(receipt.documentDate)}
                      </DetailItem>
                    </DetailList>
                  )}
                </FieldGroup>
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
                      <DocumentLinesEditor<PurchaseReturnLineValues>
                        mode="qty"
                        newLine={noNewLine}
                        knownItems={knownItems}
                        isItemLocked={ITEM_LOCKED}
                        extraColumns={extraColumns}
                        binColumns={binColumns}
                        units={units}
                        fixedLines
                      />
                    )}
                  </form.AppField>
                  <FieldDescription>
                    {nothingLeft
                      ? 'Everything on this goods receipt has already been returned.'
                      : 'Type the quantity to return on each line; lines left empty or 0 are not returned.'}
                  </FieldDescription>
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
                draft === null ? purchaseReturnPaths.list : purchaseReturnPaths.view(draft.id)
              }
            />
          </FieldGroup>
        </form.Form>
      </form.AppForm>
    </div>
  );
}

/** "Returnable" next to each row: what is still left to return on that GRN line. */
function returnableColumn(
  returnable: GoodsReceiptReturnable | undefined,
): DocumentLineExtraColumn<PurchaseReturnLineValues>[] {
  if (returnable === undefined) return [];
  const byLine = new Map(returnable.lines.map((line) => [line.goodsReceiptLineId, line]));
  return [
    {
      header: 'Returnable',
      align: 'end',
      cell: (line) => {
        const found = byLine.get(line.goodsReceiptLineId);
        if (found === undefined) return '—';
        return `${formatQuantity(found.returnableQty, found.item.uomDecimals)} ${found.item.uomCode}`;
      },
    },
  ];
}
