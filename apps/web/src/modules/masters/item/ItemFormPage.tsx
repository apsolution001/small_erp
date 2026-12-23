import type { Item } from '@erp/shared';
import { useNavigate } from 'react-router';
import { useAppForm } from '@/core/forms/app-form';
import { applyServerFieldErrors } from '@/core/forms/field-errors';
import { FormAlert } from '@/core/forms/FormAlert';
import { serverFormErrors, type ServerFormErrorOptions } from '@/core/forms/server-errors';
import { PageHeader } from '@/core/page/PageHeader';
import { PageQueryState } from '@/core/page/PageQueryState';
import { useRecordId } from '@/core/page/record-id';
import {
  ItemDetailsCard,
  ItemPricesCard,
  ItemStockCard,
  ItemTaxCard,
} from './components/ItemFormCards';
import { itemApi, itemPaths, useItemNextCode } from './item.api';
import {
  emptyItemValues,
  ITEM_FORM_FIELDS,
  toItemFormValues,
  toItemInput,
} from './item-form-values';
import { itemGstRateOptions } from './item-tax';

const ERRORS: ServerFormErrorOptions = { fields: ITEM_FORM_FIELDS };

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

/** Create + edit form, one Card per group. After saving, the item's View page opens. */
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
    <div className="flex max-w-3xl flex-col gap-4">
      <PageHeader title={item === null ? 'New item' : `Edit ${item.code}`} />
      <form.AppForm>
        <form.Form>
          <div className="flex flex-col gap-4">
            <FormAlert message={formError} />
            <ItemDetailsCard form={form} isNew={item === null} codeHint={codeHint} />
            <ItemTaxCard form={form} gstOptions={itemGstRateOptions(item?.gstRate ?? null)} />
            <ItemPricesCard form={form} />
            <ItemStockCard form={form} />
            <form.FormActions cancelTo={item === null ? itemPaths.list : itemPaths.view(item.id)} />
          </div>
        </form.Form>
      </form.AppForm>
    </div>
  );
}
