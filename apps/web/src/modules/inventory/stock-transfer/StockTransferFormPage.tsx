import type { StockTransfer } from '@erp/shared';
import { useSelector } from '@tanstack/react-form';
import { useMemo, useState } from 'react';
import { useNavigate } from 'react-router';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { FieldGroup } from '@/components/ui/field';
import { documentFormErrors } from '@/components/document/document-errors';
import { todayIso } from '@/components/document/document-format';
import type { DocumentItemRef } from '@/components/document/document-items';
import { DocumentLinesEditor } from '@/components/document/DocumentLinesEditor';
import { DocumentNotEditable } from '@/components/document/DocumentNotEditable';
import { applyServerFieldErrors } from '@/core/forms/field-errors';
import { useAppForm } from '@/core/forms/app-form';
import { FormAlert } from '@/core/forms/FormAlert';
import { PageHeader } from '@/core/page/PageHeader';
import { PageQueryState } from '@/core/page/PageQueryState';
import { useRecordId } from '@/core/page/record-id';
import { inStockItemOptions } from '@/modules/masters/item/item.api';
import { warehouseApi } from '@/modules/masters/warehouse/warehouse.api';
import { useBinColumn } from '../bin/bin.api';
import { stockTransferApi, stockTransferPaths } from './stock-transfer.api';
import {
  emptyStockTransferValues,
  emptyTransferLine,
  type TransferLineValues,
  STOCK_TRANSFER_HEADER_FIELDS,
  STOCK_TRANSFER_LINE_FIELDS,
  toStockTransferFormValues,
  toStockTransferInput,
  type StockTransferFormValues,
} from './stock-transfer-form';

const BACK = { backTo: stockTransferPaths.list, backLabel: 'All stock transfers' };

/** `/inventory/stock-transfers/new`: a new draft. */
export function StockTransferCreatePage() {
  return <StockTransferForm transfer={null} defaults={emptyStockTransferValues(todayIso())} />;
}

/** `/inventory/stock-transfers/:id/edit`: loads the draft, then the same form. */
export function StockTransferEditPage() {
  const id = useRecordId();
  const query = stockTransferApi.useRecord(id);

  if (id === null || query.data === undefined) {
    return <PageQueryState query={id === null ? null : query} {...BACK} />;
  }
  const transfer = query.data;
  if (transfer.status !== 'DRAFT') {
    return <DocumentNotEditable viewTo={stockTransferPaths.view(transfer.id)} />;
  }
  return (
    <StockTransferForm
      // Keyed by id: the form starts from this draft and is not reset by refetches.
      key={transfer.id}
      transfer={transfer}
      defaults={toStockTransferFormValues(transfer)}
    />
  );
}

/** Create + edit form of a draft. After saving, the transfer's View page opens. */
function StockTransferForm({
  transfer,
  defaults,
}: {
  transfer: StockTransfer | null;
  defaults: StockTransferFormValues;
}) {
  const navigate = useNavigate();
  const create = stockTransferApi.useCreate();
  const update = stockTransferApi.useUpdate(transfer?.id ?? '');
  const save = transfer === null ? create : update;
  const [formError, setFormError] = useState<string | null>(null);

  const form = useAppForm({
    defaultValues: defaults,
    onSubmit: async ({ value, formApi }) => {
      setFormError(null);
      let saved: StockTransfer;
      try {
        saved = await save.mutateAsync(toStockTransferInput(value));
      } catch (error) {
        const errors = documentFormErrors(error, {
          header: STOCK_TRANSFER_HEADER_FIELDS,
          lineFields: STOCK_TRANSFER_LINE_FIELDS,
          lineCount: value.lines.length,
        });
        applyServerFieldErrors(formApi, errors.fields);
        setFormError(errors.form);
        return;
      }
      await navigate(stockTransferPaths.view(saved.id), { replace: true });
    },
  });

  const fromWarehouseId = useSelector(form.store, (state) => state.values.fromWarehouseId);
  const toWarehouseId = useSelector(form.store, (state) => state.values.toWarehouseId);
  const binColumns = [
    ...useBinColumn(fromWarehouseId, 'fromBinId', 'From bin'),
    ...useBinColumn(toWarehouseId, 'toBinId', 'To bin'),
  ];

  const knownItems = useMemo<DocumentItemRef[]>(
    () => transfer?.lines.map((line) => line.item) ?? [],
    [transfer],
  );

  return (
    <div className="flex flex-col gap-4">
      <PageHeader
        title={transfer === null ? 'New stock transfer' : 'Edit draft stock transfer'}
        description="Saved as a draft. Posting it moves the quantities and gives it its number."
      />
      <form.AppForm>
        <form.Form>
          <FieldGroup>
            <FormAlert message={formError} />
            <Card>
              <CardContent>
                <div className="grid gap-4 sm:grid-cols-2">
                  <form.AppField name="documentDate">
                    {(field) => <field.DateField label="Date" required />}
                  </form.AppField>
                  <form.AppField name="fromWarehouseId">
                    {(field) => (
                      <field.ComboboxField
                        label="From warehouse"
                        source={warehouseApi.options}
                        placeholder="Choose a warehouse"
                      />
                    )}
                  </form.AppField>
                  <form.AppField name="toWarehouseId">
                    {(field) => (
                      <field.ComboboxField
                        label="To warehouse"
                        source={warehouseApi.options}
                        placeholder="Choose a warehouse"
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
                    <DocumentLinesEditor<TransferLineValues>
                      mode="qty"
                      newLine={emptyTransferLine}
                      knownItems={knownItems}
                      binColumns={binColumns}
                      itemSource={inStockItemOptions(fromWarehouseId)}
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
              label="Save draft"
              cancelTo={
                transfer === null ? stockTransferPaths.list : stockTransferPaths.view(transfer.id)
              }
            />
          </FieldGroup>
        </form.Form>
      </form.AppForm>
    </div>
  );
}
