import { GST_RATES, ITEM_TYPES, type Item } from '@erp/shared';
import { useNavigate } from 'react-router';
import { Card, CardContent } from '@/components/ui/card';
import { FieldGroup } from '@/components/ui/field';
import { useAppForm } from '@/core/forms/app-form';
import { applyServerFieldErrors } from '@/core/forms/field-errors';
import { FormAlert } from '@/core/forms/FormAlert';
import { listOptions, recordOptions } from '@/core/forms/select-options';
import { serverFormErrors, type ServerFormErrorOptions } from '@/core/forms/server-errors';
import { PageHeader } from '@/core/page/PageHeader';
import { PageQueryState } from '@/core/page/PageQueryState';
import { useRecordId } from '@/core/page/record-id';
import { uomApi } from '../uom/uom.api';
import { itemApi, itemPaths, useItemNextCode } from './item.api';
import {
  emptyItemValues,
  ITEM_FORM_FIELDS,
  toItemFormValues,
  toItemInput,
} from './item-form-values';

const ERRORS: ServerFormErrorOptions = { fields: ITEM_FORM_FIELDS };
const TYPE_OPTIONS = recordOptions(ITEM_TYPES);
const GST_OPTIONS = listOptions(GST_RATES, (rate) => `${String(rate)}%`);

/**
 * `/masters/items/new`: asks for the suggested code (`ITEM-0001` …) first, then opens the form with
 * it filled in (editable). If no code can be suggested, the form opens with an empty code.
 */
export function ItemCreatePage() {
  const nextCode = useItemNextCode();

  if (nextCode.isPending) {
    return <PageQueryState query={nextCode} backTo={itemPaths.list} backLabel="All items" />;
  }
  return <ItemForm item={null} suggestedCode={nextCode.data?.code ?? null} />;
}

/** `/masters/items/:id/edit`: loads the item, then the same form. */
export function ItemEditPage() {
  const id = useRecordId();
  const query = itemApi.useRecord(id);

  if (id === null || query.data === undefined) {
    return (
      <PageQueryState
        query={id === null ? null : query}
        backTo={itemPaths.list}
        backLabel="All items"
      />
    );
  }
  // Keyed by id: the form starts from this record's values and is not reset by refetches.
  return <ItemForm key={query.data.id} item={query.data} suggestedCode={null} />;
}

/** Create + edit form. After saving, the item's View page opens. */
function ItemForm({ item, suggestedCode }: { item: Item | null; suggestedCode: string | null }) {
  const navigate = useNavigate();
  const create = itemApi.useCreate();
  const update = itemApi.useUpdate(item?.id ?? '');
  const save = item === null ? create : update;
  const form = useAppForm({
    defaultValues: item === null ? emptyItemValues(suggestedCode ?? '') : toItemFormValues(item),
    onSubmit: async ({ value, formApi }) => {
      let saved: Item;
      try {
        saved = await save.mutateAsync(toItemInput(value));
      } catch (error) {
        applyServerFieldErrors(formApi, serverFormErrors(error, ERRORS).fields);
        return;
      }
      await navigate(itemPaths.view(saved.id), { replace: true });
    },
  });
  const formError = save.isError ? serverFormErrors(save.error, ERRORS).form : null;
  const codeHint =
    item === null && suggestedCode === null
      ? 'A code could not be suggested. Type one.'
      : 'Suggested automatically; you can change it.';

  return (
    <div className="flex max-w-xl flex-col gap-4">
      <PageHeader title={item === null ? 'New item' : `Edit ${item.code}`} />
      <Card>
        <CardContent>
          <form.AppForm>
            <form.Form>
              <FieldGroup>
                <FormAlert message={formError} />
                <form.AppField name="code">
                  {(field) => (
                    <field.TextField
                      label="Code"
                      required
                      description={item === null ? codeHint : undefined}
                    />
                  )}
                </form.AppField>
                <form.AppField name="name">
                  {(field) => <field.TextField label="Name" required />}
                </form.AppField>
                <form.AppField name="itemType">
                  {(field) => (
                    <field.SelectField
                      label="Item type"
                      options={TYPE_OPTIONS}
                      placeholder="Choose a type"
                      required
                    />
                  )}
                </form.AppField>
                <form.AppField name="uomId">
                  {(field) => (
                    <field.ComboboxField
                      label="Unit (UOM)"
                      source={uomApi.options}
                      placeholder="Choose a unit"
                    />
                  )}
                </form.AppField>
                <form.AppField name="hsnCode">
                  {(field) => (
                    <field.TextField label="HSN code" description="4, 6 or 8 digits. Optional." />
                  )}
                </form.AppField>
                <form.AppField name="gstRate">
                  {(field) => (
                    <field.SelectField
                      label="GST rate"
                      options={GST_OPTIONS}
                      placeholder="Choose a rate"
                      required
                    />
                  )}
                </form.AppField>
                <form.AppField name="salePrice">
                  {(field) => <field.NumberField label="Sale price" decimals={2} />}
                </form.AppField>
                <form.AppField name="purchasePrice">
                  {(field) => <field.NumberField label="Purchase price" decimals={2} />}
                </form.AppField>
                <form.AppField name="reorderLevel">
                  {(field) => (
                    <field.NumberField
                      label="Reorder level"
                      decimals={3}
                      description="In the item's unit."
                    />
                  )}
                </form.AppField>
                <form.AppField name="description">
                  {(field) => <field.TextareaField label="Description" />}
                </form.AppField>
                <form.FormActions
                  cancelTo={item === null ? itemPaths.list : itemPaths.view(item.id)}
                />
              </FieldGroup>
            </form.Form>
          </form.AppForm>
        </CardContent>
      </Card>
    </div>
  );
}
