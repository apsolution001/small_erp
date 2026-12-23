import {
  PRODUCTION_SECTIONS,
  type DailyProduction,
  type ProductionSection,
  type ProductionTemplate,
} from '@erp/shared';
import { useSelector } from '@tanstack/react-form';
import { useMemo, useState } from 'react';
import { useNavigate, useSearchParams } from 'react-router';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { FieldGroup } from '@/components/ui/field';
import { todayIso } from '@/components/document/document-format';
import type { DocumentItemRef } from '@/components/document/document-items';
import { emptyBinQtyLine, type BinQtyLineValues } from '@/components/document/document-lines';
import { DocumentFormLoading } from '@/components/document/DocumentFormLoading';
import { DocumentLinesEditor } from '@/components/document/DocumentLinesEditor';
import { DocumentNotEditable } from '@/components/document/DocumentNotEditable';
import { useSingleWarehouse } from '@/components/document/use-document-defaults';
import { applyServerFieldErrors } from '@/core/forms/field-errors';
import { useAppForm } from '@/core/forms/app-form';
import { FormAlert } from '@/core/forms/FormAlert';
import { PageHeader } from '@/core/page/PageHeader';
import { PageQueryState } from '@/core/page/PageQueryState';
import { parseRecordId, useRecordId } from '@/core/page/record-id';
import { Can } from '@/core/permissions/Can';
import { itemOptionsByType } from '@/modules/masters/item/item.api';
import { shiftApi } from '@/modules/masters/shift/shift.api';
import { warehouseApi } from '@/modules/masters/warehouse/warehouse.api';
import { useBinColumn } from '@/modules/inventory/bin/bin.api';
import { DeleteTemplateButton } from './components/DeleteTemplateButton';
import { SaveTemplateButton } from './components/SaveTemplateButton';
import {
  COPY_FROM_PARAM,
  dailyProductionApi,
  dailyProductionPaths,
  TEMPLATE_PARAM,
  useProductionTemplate,
} from './daily-production.api';
import {
  copyToNewValues,
  dailyProductionFormErrors,
  emptyDailyProductionValues,
  SECTIONS,
  templateToNewValues,
  toDailyProductionFormValues,
  toDailyProductionInput,
  type DailyProductionFormValues,
} from './daily-production-form';

const BACK = { backTo: dailyProductionPaths.list, backLabel: 'All production entries' };

/**
 * `/production/daily-production/new`: a new draft. With `?copyFrom=<id>` it is Copy to New: the
 * entry's items and warehouses, empty quantities, dated today. `?template=<id>` does the same from a
 * saved template. Waits for the only active warehouse
 * first, so the warehouse fields open filled.
 */
export function DailyProductionCreatePage() {
  const [params] = useSearchParams();
  const copyParam = params.get(COPY_FROM_PARAM);
  const copyFrom = copyParam === null ? null : parseRecordId(copyParam);
  const warehouse = useSingleWarehouse();
  const source = dailyProductionApi.useRecord(copyFrom);
  const templateParam = params.get(TEMPLATE_PARAM);
  const templateId = templateParam === null ? null : parseRecordId(templateParam);
  const template = useProductionTemplate(templateId);

  if (copyParam !== null) {
    if (copyFrom === null || source.data === undefined) {
      return <PageQueryState query={copyFrom === null ? null : source} {...BACK} />;
    }
    if (warehouse.isPending) return <DocumentFormLoading />;
    return (
      <DailyProductionForm
        key={copyFrom}
        entry={null}
        copiedFrom={source.data}
        singleWarehouseId={warehouse.warehouseId}
        defaults={copyToNewValues(source.data, todayIso())}
      />
    );
  }
  if (templateParam !== null) {
    if (templateId === null || template.data === undefined) {
      return <PageQueryState query={templateId === null ? null : template} {...BACK} />;
    }
    if (warehouse.isPending) return <DocumentFormLoading />;
    return (
      <DailyProductionForm
        key={templateId}
        entry={null}
        template={template.data}
        singleWarehouseId={warehouse.warehouseId}
        defaults={templateToNewValues(template.data, todayIso(), warehouse.warehouseId)}
      />
    );
  }
  if (warehouse.isPending) return <DocumentFormLoading />;
  return (
    <DailyProductionForm
      entry={null}
      singleWarehouseId={warehouse.warehouseId}
      defaults={emptyDailyProductionValues(todayIso(), warehouse.warehouseId)}
    />
  );
}

/** `/production/daily-production/:id/edit`: loads the draft, then the same form. */
export function DailyProductionEditPage() {
  const id = useRecordId();
  const query = dailyProductionApi.useRecord(id);
  const warehouse = useSingleWarehouse();

  if (id === null || query.data === undefined) {
    return <PageQueryState query={id === null ? null : query} {...BACK} />;
  }
  const entry = query.data;
  if (entry.status !== 'DRAFT') {
    return <DocumentNotEditable viewTo={dailyProductionPaths.view(entry.id)} />;
  }
  if (warehouse.isPending) return <DocumentFormLoading />;
  return (
    <DailyProductionForm
      // Keyed by id: the form starts from this draft and is not reset by refetches.
      key={entry.id}
      entry={entry}
      singleWarehouseId={warehouse.warehouseId}
      defaults={toDailyProductionFormValues(entry)}
    />
  );
}

const SECTION_HINTS: Readonly<Record<ProductionSection, string>> = {
  fgLines: 'Finished goods made. They go into the finished goods warehouse.',
  rmLines: 'Raw material used. It is taken from the raw material warehouse.',
  scrapLines: 'Optional. Scrap goes into the finished goods warehouse.',
};

/** Create + edit form of a draft. After saving, the entry's View page opens. */
function DailyProductionForm({
  entry,
  copiedFrom = null,
  template = null,
  singleWarehouseId,
  defaults,
}: {
  entry: DailyProduction | null;
  /** Copy to New: the entry the items come from. */
  copiedFrom?: DailyProduction | null;
  /** The saved template the items come from. */
  template?: ProductionTemplate | null;
  /** The company's only active warehouse, or `null`. */
  singleWarehouseId: string | null;
  defaults: DailyProductionFormValues;
}) {
  const navigate = useNavigate();
  const create = dailyProductionApi.useCreate();
  const update = dailyProductionApi.useUpdate(entry?.id ?? '');
  const save = entry === null ? create : update;
  const [formError, setFormError] = useState<string | null>(null);

  const form = useAppForm({
    defaultValues: defaults,
    onSubmit: async ({ value, formApi }) => {
      setFormError(null);
      let saved: DailyProduction;
      try {
        saved = await save.mutateAsync(toDailyProductionInput(value));
      } catch (error) {
        const errors = dailyProductionFormErrors(error, {
          fgLines: value.fgLines.length,
          rmLines: value.rmLines.length,
          scrapLines: value.scrapLines.length,
        });
        applyServerFieldErrors(formApi, errors.fields);
        setFormError(errors.form);
        return;
      }
      await navigate(dailyProductionPaths.view(saved.id), { replace: true });
    },
  });

  // Items the screen already has (saved or copied lines): their unit shows without a lookup.
  const knownItems = useMemo<DocumentItemRef[]>(() => {
    if (template !== null) return SECTIONS.flatMap((section) => template[section]);
    const from = entry ?? copiedFrom;
    return from === null ? [] : SECTIONS.flatMap((section) => from[section].map((l) => l.item));
  }, [entry, copiedFrom, template]);

  // Bins: RM lines use bins of the RM warehouse, FG and scrap lines bins of the FG warehouse.
  const rmWarehouseId = useSelector(form.store, (state) => state.values.rmWarehouseId);
  const fgWarehouseId = useSelector(form.store, (state) => state.values.fgWarehouseId);
  const rmBins = useBinColumn(rmWarehouseId);
  const fgBins = useBinColumn(fgWarehouseId);

  // Skill: with one warehouse both are set and read-only. Only when both already hold it, so a
  // draft or copy that still names an old (now inactive) warehouse can be corrected.
  const warehousesLocked =
    singleWarehouseId !== null &&
    defaults.rmWarehouseId === singleWarehouseId &&
    defaults.fgWarehouseId === singleWarehouseId;

  const title =
    entry !== null
      ? 'Edit draft production entry'
      : copiedFrom !== null
        ? `New production entry (copy of ${copiedFrom.number ?? 'a draft'})`
        : template !== null
          ? `New production entry (${template.name})`
          : 'New production entry';

  return (
    <div className="flex flex-col gap-4">
      <PageHeader
        title={title}
        description="Saved as a draft. Posting it moves the stock and gives it its number."
        actions={
          <>
            {template !== null && (
              <Can permission="production.dailyProduction.edit">
                <DeleteTemplateButton template={template} />
              </Can>
            )}
            <Can permission="production.dailyProduction.create">
              <SaveTemplateButton getValues={() => form.state.values} />
            </Can>
          </>
        }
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
                  <form.AppField name="shiftId">
                    {(field) => (
                      <field.ComboboxField
                        label="Shift"
                        source={shiftApi.options}
                        placeholder="No shift"
                        clearable
                      />
                    )}
                  </form.AppField>
                  <form.AppField name="rmWarehouseId">
                    {(field) => (
                      <field.ComboboxField
                        label="Raw material warehouse"
                        source={warehouseApi.options}
                        placeholder="Choose a warehouse"
                        description="Raw material is taken from here."
                        disabled={warehousesLocked}
                      />
                    )}
                  </form.AppField>
                  <form.AppField name="fgWarehouseId">
                    {(field) => (
                      <field.ComboboxField
                        label="Finished goods warehouse"
                        source={warehouseApi.options}
                        placeholder="Choose a warehouse"
                        description="Finished goods and scrap go here."
                        disabled={warehousesLocked}
                      />
                    )}
                  </form.AppField>
                </div>
              </CardContent>
            </Card>
            {SECTIONS.map((section) => (
              <Card key={section}>
                <CardHeader>
                  <CardTitle>{PRODUCTION_SECTIONS[section].label}</CardTitle>
                  <CardDescription>{SECTION_HINTS[section]}</CardDescription>
                </CardHeader>
                <CardContent>
                  <form.AppField name={section} mode="array">
                    {() => (
                      <DocumentLinesEditor<BinQtyLineValues>
                        mode="qty"
                        newLine={emptyBinQtyLine}
                        knownItems={knownItems}
                        binColumns={section === 'rmLines' ? rmBins : fgBins}
                        itemSource={itemOptionsByType[PRODUCTION_SECTIONS[section].itemType]}
                      />
                    )}
                  </form.AppField>
                </CardContent>
              </Card>
            ))}
            <Card>
              <CardContent>
                <form.AppField name="notes">
                  {(field) => <field.TextareaField label="Remarks" />}
                </form.AppField>
              </CardContent>
            </Card>
            <form.FormActions
              label="Save draft"
              cancelTo={
                entry === null ? dailyProductionPaths.list : dailyProductionPaths.view(entry.id)
              }
            />
          </FieldGroup>
        </form.Form>
      </form.AppForm>
    </div>
  );
}
