import type { SalesReturn } from '@erp/shared';
import { useSelector } from '@tanstack/react-form';
import { useQueryClient } from '@tanstack/react-query';
import { useMemo, useState } from 'react';
import { useNavigate, useSearchParams } from 'react-router';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { FieldDescription, FieldGroup } from '@/components/ui/field';
import { documentFormErrors } from '@/components/document/document-errors';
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
import { returnableChallanOptions, type KnownChallan } from './posted-challan-options';
import {
  returnableQuery,
  salesReturnApi,
  salesReturnPaths,
  type DeliveryChallanReturnable,
} from './sales-return.api';
import {
  emptySalesReturnValues,
  linesFromReturnable,
  SALES_RETURN_HEADER_FIELDS,
  SALES_RETURN_LINE_FIELDS,
  toFormLineErrors,
  toSalesReturnFormValues,
  toSalesReturnSubmission,
  type SalesReturnFormValues,
  type SalesReturnLineValues,
} from './sales-return-form';

const BACK = { backTo: salesReturnPaths.list, backLabel: 'All sales returns' };

/** Every line of a return is a challan line: its item is never changed here. */
const ITEM_LOCKED = () => true;

/** Rows are created from the challan only. */
function noNewLine(): SalesReturnLineValues {
  return { itemId: '', qty: '', uomId: null, deliveryChallanLineId: '', binId: '' };
}

/**
 * `/sales/returns/new[?deliveryChallanId=…]`: a new draft return. Opened from a challan (its
 * "Take goods back"), it waits for that challan's returnable lines first, so the form opens filled.
 */
export function SalesReturnCreatePage() {
  const [params] = useSearchParams();
  const deliveryChallanId = parseRecordId(params.get('deliveryChallanId') ?? undefined);
  const returnable = salesReturnApi.useReturnable(deliveryChallanId);

  if (deliveryChallanId !== null && returnable.data === undefined) {
    return <PageQueryState query={returnable} {...BACK} />;
  }
  const fromChallan = returnable.data ?? null;
  return (
    <SalesReturnForm
      draft={null}
      defaults={emptySalesReturnValues(todayIso(), fromChallan)}
      knownChallan={knownChallanOf(fromChallan)}
    />
  );
}

/** `/sales/returns/:id/edit`: loads the draft and its challan's returnable lines, then the form. */
export function SalesReturnEditPage() {
  const id = useRecordId();
  const query = salesReturnApi.useRecord(id);
  const draft = query.data;
  const returnable = salesReturnApi.useReturnable(
    draft?.status === 'DRAFT' ? draft.deliveryChallan.id : null,
  );

  if (id === null || draft === undefined) {
    return <PageQueryState query={id === null ? null : query} {...BACK} />;
  }
  if (draft.status !== 'DRAFT') {
    return <DocumentNotEditable viewTo={salesReturnPaths.view(draft.id)} />;
  }
  // Without the returnable lines (not allowed, failed) the draft's own lines are still editable.
  if (returnable.isPending) return <DocumentFormLoading />;
  return (
    <SalesReturnForm
      // Keyed by id: the form starts from this draft and is not reset by refetches.
      key={draft.id}
      draft={draft}
      defaults={toSalesReturnFormValues(draft, returnable.data)}
      knownChallan={draft.deliveryChallan}
    />
  );
}

function knownChallanOf(returnable: DeliveryChallanReturnable | null): KnownChallan | null {
  const challan = returnable?.deliveryChallan;
  if (challan === undefined || challan.number === null) return null;
  return { id: challan.id, number: challan.number };
}

/** Create + edit form of a draft. After saving, the return's View page opens. */
function SalesReturnForm({
  draft,
  defaults,
  knownChallan,
}: {
  draft: SalesReturn | null;
  defaults: SalesReturnFormValues;
  knownChallan: KnownChallan | null;
}) {
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const create = salesReturnApi.useCreate();
  const update = salesReturnApi.useUpdate(draft?.id ?? '');
  const save = draft === null ? create : update;
  const [formError, setFormError] = useState<string | null>(null);

  const form = useAppForm({
    defaultValues: defaults,
    onSubmit: async ({ value, formApi }) => {
      setFormError(null);
      const { input, formIndexOf } = toSalesReturnSubmission(value);
      let saved: SalesReturn;
      try {
        saved = await save.mutateAsync(input);
      } catch (error) {
        const errors = documentFormErrors(error, {
          header: SALES_RETURN_HEADER_FIELDS,
          lineFields: SALES_RETURN_LINE_FIELDS,
          lineCount: input.lines.length,
        });
        applyServerFieldErrors(formApi, toFormLineErrors(errors.fields, formIndexOf));
        setFormError(errors.form);
        return;
      }
      await navigate(salesReturnPaths.view(saved.id), { replace: true });
    },
  });

  /** Picking a challan fills the rows with its lines still to return. */
  const onChallanChange = async (deliveryChallanId: string) => {
    if (deliveryChallanId === '') {
      form.setFieldValue('lines', [], { dontRunListeners: true });
      return;
    }
    let returnable: DeliveryChallanReturnable;
    try {
      returnable = await queryClient.query(returnableQuery(deliveryChallanId));
    } catch (error) {
      setFormError(serverFormErrors(error, { fields: [] }).form);
      return;
    }
    // The user may have picked another challan meanwhile.
    if (form.getFieldValue('deliveryChallanId') !== deliveryChallanId) return;
    clearServerErrors(form);
    setFormError(null);
    form.setFieldValue('lines', linesFromReturnable(returnable), { dontRunListeners: true });
  };

  const deliveryChallanId = useSelector(form.store, (state) => state.values.deliveryChallanId);
  const lineCount = useSelector(form.store, (state) => state.values.lines.length);
  const challanSource = useMemo(
    () => returnableChallanOptions(knownChallan, 'Saved on this return'),
    [knownChallan],
  );
  const returnable = salesReturnApi.useReturnable(
    deliveryChallanId === '' ? null : deliveryChallanId,
  );
  const challan = returnable.data?.deliveryChallan;
  const binColumns = useBinColumn(challan?.warehouse.id);
  const knownItems = useMemo<DocumentItemRef[]>(
    () => [
      ...(draft?.lines.map((line) => line.item) ?? []),
      ...(returnable.data?.lines.map((line) => line.item) ?? []),
    ],
    [draft, returnable.data],
  );
  const units = useMemo(
    () => ({
      sources: knownLineUnits(returnable.data?.lines, (line) => line.deliveryChallanLineId),
      saved: knownLineUnits(draft?.lines, (line) => line.deliveryChallanLineId),
      sourceLineId: (line: SalesReturnLineValues) => line.deliveryChallanLineId,
    }),
    [draft, returnable.data],
  );
  const extraColumns = useMemo(() => returnableColumn(returnable.data), [returnable.data]);
  const nothingLeft =
    challan !== undefined && returnable.data?.lines.length === 0 && lineCount === 0;

  return (
    <div className="flex flex-col gap-4">
      <PageHeader
        title={draft === null ? 'New sales return' : 'Edit draft sales return'}
        description="Goods taken back from a customer against a delivery challan. Saved as a draft; posting it puts the quantities back into stock and gives it its number."
      />
      <form.AppForm>
        <form.Form>
          <FieldGroup>
            <FormAlert message={formError} />
            <Card>
              <CardContent>
                <FieldGroup>
                  <div className="grid gap-4 sm:grid-cols-2">
                    <form.AppField
                      name="deliveryChallanId"
                      listeners={{
                        onChange: ({ value }) => {
                          void onChallanChange(value);
                        },
                      }}
                    >
                      {(field) => (
                        <field.ComboboxField
                          label="Delivery challan"
                          source={challanSource}
                          placeholder="Choose a delivery challan"
                          description="A posted challan. Its lines still to return are listed below."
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
                          description="Why the goods came back. Optional."
                        />
                      )}
                    </form.AppField>
                  </div>
                  {challan !== undefined && (
                    <DetailList>
                      <DetailItem label="Customer">{`${challan.customer.code} — ${challan.customer.name}`}</DetailItem>
                      <DetailItem label="Warehouse">{`${challan.warehouse.code} — ${challan.warehouse.name}`}</DetailItem>
                      <DetailItem label="Challan date">
                        {formatDate(challan.documentDate)}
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
                      <DocumentLinesEditor<SalesReturnLineValues>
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
                      ? 'Everything on this delivery challan has already been returned.'
                      : 'Type the quantity coming back on each line; lines left empty or 0 are not returned.'}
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
              label="Save draft"
              cancelTo={draft === null ? salesReturnPaths.list : salesReturnPaths.view(draft.id)}
            />
          </FieldGroup>
        </form.Form>
      </form.AppForm>
    </div>
  );
}

/** "Returnable" next to each row: what is still left to return on that challan line. */
function returnableColumn(
  returnable: DeliveryChallanReturnable | undefined,
): DocumentLineExtraColumn<SalesReturnLineValues>[] {
  if (returnable === undefined) return [];
  const byLine = new Map(returnable.lines.map((line) => [line.deliveryChallanLineId, line]));
  return [
    {
      header: 'Returnable',
      align: 'end',
      cell: (line) => {
        const found = byLine.get(line.deliveryChallanLineId);
        if (found === undefined) return '—';
        return `${formatQuantity(found.returnableQty, found.item.uomDecimals)} ${found.item.uomCode}`;
      },
    },
  ];
}
