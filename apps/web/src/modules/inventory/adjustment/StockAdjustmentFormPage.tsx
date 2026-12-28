import { ADJUSTMENT_REASONS, type StockAdjustment } from '@erp/shared';
import { useSelector } from '@tanstack/react-form';
import { useMemo, useState } from 'react';
import { useNavigate } from 'react-router';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { FieldGroup } from '@/components/ui/field';
import { documentFormErrors } from '@/components/document/document-errors';
import { todayIso } from '@/components/document/document-format';
import type { DocumentItemRef } from '@/components/document/document-items';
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
import { recordOptions } from '@/core/forms/select-options';
import { PageHeader } from '@/core/page/PageHeader';
import { PageQueryState } from '@/core/page/PageQueryState';
import { useRecordId } from '@/core/page/record-id';
import { inStockItemOptions, itemApi } from '@/modules/masters/item/item.api';
import { warehouseApi } from '@/modules/masters/warehouse/warehouse.api';
import { useBinColumn } from '../bin/bin.api';
import { stockAdjustmentApi, stockAdjustmentPaths } from './adjustment.api';
import {
  emptyAdjustmentLine,
  emptyStockAdjustmentValues,
  type AdjustmentLineValues,
  STOCK_ADJUSTMENT_HEADER_FIELDS,
  STOCK_ADJUSTMENT_LINE_FIELDS,
  toStockAdjustmentFormValues,
  toStockAdjustmentInput,
  type StockAdjustmentFormValues,
} from './adjustment-form';

const BACK = { backTo: stockAdjustmentPaths.list, backLabel: 'All stock adjustments' };
const REASON_OPTIONS = recordOptions(ADJUSTMENT_REASONS);

/** `/inventory/adjustments/new`: a new draft; waits for the only active warehouse first. */
export function StockAdjustmentCreatePage() {
  const warehouse = useSingleWarehouse();
  if (warehouse.isPending) return <DocumentFormLoading />;
  return (
    <StockAdjustmentForm
      adjustment={null}
      defaults={emptyStockAdjustmentValues(todayIso(), warehouse.warehouseId)}
    />
  );
}

/** `/inventory/adjustments/:id/edit`: loads the draft, then the same form. */
export function StockAdjustmentEditPage() {
  const id = useRecordId();
  const query = stockAdjustmentApi.useRecord(id);

  if (id === null || query.data === undefined) {
    return <PageQueryState query={id === null ? null : query} {...BACK} />;
  }
  const adjustment = query.data;
  if (adjustment.status !== 'DRAFT') {
    return <DocumentNotEditable viewTo={stockAdjustmentPaths.view(adjustment.id)} />;
  }
  return (
    <StockAdjustmentForm
      // Keyed by id: the form starts from this draft and is not reset by refetches.
      key={adjustment.id}
      adjustment={adjustment}
      defaults={toStockAdjustmentFormValues(adjustment)}
    />
  );
}

/** Create + edit form of a draft. After saving, the adjustment's View page opens. */
function StockAdjustmentForm({
  adjustment,
  defaults,
}: {
  adjustment: StockAdjustment | null;
  defaults: StockAdjustmentFormValues;
}) {
  const navigate = useNavigate();
  const create = stockAdjustmentApi.useCreate();
  const update = stockAdjustmentApi.useUpdate(adjustment?.id ?? '');
  const save = adjustment === null ? create : update;
  const [formError, setFormError] = useState<string | null>(null);

  const form = useAppForm({
    defaultValues: defaults,
    onSubmit: async ({ value, formApi }) => {
      setFormError(null);
      let saved: StockAdjustment;
      try {
        saved = await save.mutateAsync(toStockAdjustmentInput(value));
      } catch (error) {
        const errors = documentFormErrors(error, {
          header: STOCK_ADJUSTMENT_HEADER_FIELDS,
          lineFields: STOCK_ADJUSTMENT_LINE_FIELDS,
          lineCount: value.lines.length,
        });
        applyServerFieldErrors(formApi, errors.fields);
        setFormError(errors.form);
        return;
      }
      await navigate(stockAdjustmentPaths.view(saved.id), { replace: true });
    },
  });

  const warehouseId = useSelector(form.store, (state) => state.values.warehouseId);
  const binColumns = useBinColumn(warehouseId);
  // A line that removes needs stock in the warehouse. The item is chosen before "Add or remove", so a
  // line without a direction may still become one that removes: it is checked too.
  const prefillWarehouse = useDefaultWarehousePrefill(form, adjustment === null, (itemId) =>
    form.getFieldValue('lines').some((line) => line.itemId === itemId && line.direction !== 'IN'),
  );

  const knownItems = useMemo<DocumentItemRef[]>(
    () => adjustment?.lines.map((line) => line.item) ?? [],
    [adjustment],
  );

  return (
    <div className="flex flex-col gap-4">
      <PageHeader
        title={adjustment === null ? 'New stock adjustment' : 'Edit draft stock adjustment'}
        description="Saved as a draft. Posting it adds or removes the quantities and gives it its number."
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
                  <form.AppField name="reason">
                    {(field) => (
                      <field.SelectField
                        label="Reason"
                        options={REASON_OPTIONS}
                        placeholder="Choose a reason"
                        required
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
                    <DocumentLinesEditor<AdjustmentLineValues>
                      mode="qty-direction"
                      newLine={emptyAdjustmentLine}
                      knownItems={knownItems}
                      binColumns={binColumns}
                      // Only stock that is there can be removed; anything can be added.
                      itemSource={(line) =>
                        line.direction === 'OUT' ? inStockItemOptions(warehouseId) : itemApi.options
                      }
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
                adjustment === null
                  ? stockAdjustmentPaths.list
                  : stockAdjustmentPaths.view(adjustment.id)
              }
            />
          </FieldGroup>
        </form.Form>
      </form.AppForm>
    </div>
  );
}
