import type { OpeningStock } from '@erp/shared';
import { useSelector } from '@tanstack/react-form';
import { useMemo, useState } from 'react';
import { useNavigate } from 'react-router';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { FieldGroup } from '@/components/ui/field';
import { documentFormErrors } from '@/components/document/document-errors';
import { todayIso } from '@/components/document/document-format';
import type { DocumentItemRef } from '@/components/document/document-items';
import { emptyBinQtyLine, type BinQtyLineValues } from '@/components/document/document-lines';
import { DocumentFormLoading } from '@/components/document/DocumentFormLoading';
import { DocumentLinesEditor } from '@/components/document/DocumentLinesEditor';
import { DocumentNotEditable } from '@/components/document/DocumentNotEditable';
import {
  useDefaultWarehousePrefill,
  useSingleWarehouse,
} from '@/components/document/use-document-defaults';
import { applyServerFieldErrors } from '@/core/forms/field-errors';
import { useAppForm } from '@/core/forms/app-form';
import { FormAlert } from '@/core/forms/FormAlert';
import { PageHeader } from '@/core/page/PageHeader';
import { PageQueryState } from '@/core/page/PageQueryState';
import { useRecordId } from '@/core/page/record-id';
import { warehouseApi } from '@/modules/masters/warehouse/warehouse.api';
import { useBinColumn } from '../bin/bin.api';
import { openingStockApi, openingStockPaths } from './opening-stock.api';
import {
  emptyOpeningStockValues,
  OPENING_STOCK_HEADER_FIELDS,
  OPENING_STOCK_LINE_FIELDS,
  toOpeningStockFormValues,
  toOpeningStockInput,
  type OpeningStockFormValues,
} from './opening-stock-form';

const BACK = { backTo: openingStockPaths.list, backLabel: 'All opening stock' };

/** `/inventory/opening-stock/new`: a new draft; waits for the only active warehouse first. */
export function OpeningStockCreatePage() {
  const warehouse = useSingleWarehouse();
  if (warehouse.isPending) return <DocumentFormLoading />;
  return (
    <OpeningStockForm
      record={null}
      defaults={emptyOpeningStockValues(todayIso(), warehouse.warehouseId)}
    />
  );
}

/** `/inventory/opening-stock/:id/edit`: loads the draft, then the same form. */
export function OpeningStockEditPage() {
  const id = useRecordId();
  const query = openingStockApi.useRecord(id);

  if (id === null || query.data === undefined) {
    return <PageQueryState query={id === null ? null : query} {...BACK} />;
  }
  const record = query.data;
  if (record.status !== 'DRAFT') {
    return <DocumentNotEditable viewTo={openingStockPaths.view(record.id)} />;
  }
  return (
    <OpeningStockForm
      // Keyed by id: the form starts from this draft and is not reset by refetches.
      key={record.id}
      record={record}
      defaults={toOpeningStockFormValues(record)}
    />
  );
}

/** Create + edit form of a draft. After saving, the document's View page opens. */
function OpeningStockForm({
  record,
  defaults,
}: {
  record: OpeningStock | null;
  defaults: OpeningStockFormValues;
}) {
  const navigate = useNavigate();
  const create = openingStockApi.useCreate();
  const update = openingStockApi.useUpdate(record?.id ?? '');
  const save = record === null ? create : update;
  const [formError, setFormError] = useState<string | null>(null);

  const form = useAppForm({
    defaultValues: defaults,
    onSubmit: async ({ value, formApi }) => {
      setFormError(null);
      let saved: OpeningStock;
      try {
        saved = await save.mutateAsync(toOpeningStockInput(value));
      } catch (error) {
        const errors = documentFormErrors(error, {
          header: OPENING_STOCK_HEADER_FIELDS,
          lineFields: OPENING_STOCK_LINE_FIELDS,
          lineCount: value.lines.length,
        });
        applyServerFieldErrors(formApi, errors.fields);
        setFormError(errors.form);
        return;
      }
      await navigate(openingStockPaths.view(saved.id), { replace: true });
    },
  });

  const warehouseId = useSelector(form.store, (state) => state.values.warehouseId);
  const binColumns = useBinColumn(warehouseId);
  const prefillWarehouse = useDefaultWarehousePrefill(form, record === null);

  const knownItems = useMemo<DocumentItemRef[]>(
    () => record?.lines.map((line) => line.item) ?? [],
    [record],
  );

  return (
    <div className="flex flex-col gap-4">
      <PageHeader
        title={record === null ? 'New opening stock' : 'Edit draft opening stock'}
        description="Saved as a draft. Posting it adds the quantities to stock and gives it its number."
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
                  <form.AppField name="warehouseId">
                    {(field) => (
                      <field.ComboboxField
                        label="Warehouse"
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
                    <DocumentLinesEditor<BinQtyLineValues>
                      mode="qty"
                      newLine={emptyBinQtyLine}
                      knownItems={knownItems}
                      binColumns={binColumns}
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
              label="Save draft"
              cancelTo={
                record === null ? openingStockPaths.list : openingStockPaths.view(record.id)
              }
            />
          </FieldGroup>
        </form.Form>
      </form.AppForm>
    </div>
  );
}
