import type { Warehouse } from '@erp/shared';
import { useNavigate } from 'react-router';
import { Card, CardContent } from '@/components/ui/card';
import { FieldGroup } from '@/components/ui/field';
import { useAppForm } from '@/core/forms/app-form';
import { applyServerFieldErrors } from '@/core/forms/field-errors';
import { FormAlert } from '@/core/forms/FormAlert';
import { serverFormErrors, type ServerFormErrorOptions } from '@/core/forms/server-errors';
import { PageHeader } from '@/core/page/PageHeader';
import { PageQueryState } from '@/core/page/PageQueryState';
import { useRecordId } from '@/core/page/record-id';
import { useWarehouseNextCode, warehouseApi, warehousePaths } from './warehouse.api';

/** Form values: the text the user typed (the backend trims, upper-cases and validates). */
interface WarehouseFormValues {
  code: string;
  name: string;
  address: string;
  usesBins: boolean;
}

const ERRORS: ServerFormErrorOptions = { fields: ['code', 'name', 'address', 'usesBins'] };

const CODE_HINT = 'Suggested automatically; you can change it.';
const CODE_HINT_UNAVAILABLE = 'No code could be suggested right now; type one.';

function toFormValues(warehouse: Warehouse): WarehouseFormValues {
  return {
    code: warehouse.code,
    name: warehouse.name,
    address: warehouse.address ?? '',
    usesBins: warehouse.usesBins,
  };
}

/**
 * `/masters/warehouses/new`: waits for the suggested code (`GET …/next-code`), then opens the form
 * with it filled in. If no code can be suggested the form still opens with an empty code, so a
 * failing suggestion never blocks creating a warehouse.
 */
export function WarehouseCreatePage() {
  const nextCode = useWarehouseNextCode();

  if (nextCode.isPending) {
    return (
      <PageQueryState query={nextCode} backTo={warehousePaths.list} backLabel="All warehouses" />
    );
  }
  const suggested = nextCode.data?.code ?? '';
  return (
    <WarehouseForm
      warehouse={null}
      initial={{ code: suggested, name: '', address: '', usesBins: false }}
      codeHint={nextCode.isError ? CODE_HINT_UNAVAILABLE : CODE_HINT}
    />
  );
}

/** `/masters/warehouses/:id/edit`: loads the warehouse, then the same form. */
export function WarehouseEditPage() {
  const id = useRecordId();
  const query = warehouseApi.useRecord(id);

  if (id === null || query.data === undefined) {
    return (
      <PageQueryState
        query={id === null ? null : query}
        backTo={warehousePaths.list}
        backLabel="All warehouses"
      />
    );
  }
  // Keyed by id: the form starts from this record's values and is not reset by refetches.
  return (
    <WarehouseForm
      key={query.data.id}
      warehouse={query.data}
      initial={toFormValues(query.data)}
      codeHint={undefined}
    />
  );
}

/** Create + edit form. After saving, the warehouse's View page opens. */
function WarehouseForm({
  warehouse,
  initial,
  codeHint,
}: {
  warehouse: Warehouse | null;
  initial: WarehouseFormValues;
  codeHint: string | undefined;
}) {
  const navigate = useNavigate();
  const create = warehouseApi.useCreate();
  const update = warehouseApi.useUpdate(warehouse?.id ?? '');
  const save = warehouse === null ? create : update;
  const form = useAppForm({
    defaultValues: initial,
    onSubmit: async ({ value, formApi }) => {
      let saved: Warehouse;
      try {
        saved = await save.mutateAsync(value);
      } catch (error) {
        applyServerFieldErrors(formApi, serverFormErrors(error, ERRORS).fields);
        return;
      }
      await navigate(warehousePaths.view(saved.id), { replace: true });
    },
  });
  const formError = save.isError ? serverFormErrors(save.error, ERRORS).form : null;

  return (
    <div className="flex max-w-xl flex-col gap-4">
      <PageHeader title={warehouse === null ? 'New warehouse' : `Edit ${warehouse.code}`} />
      <Card>
        <CardContent>
          <form.AppForm>
            <form.Form>
              <FieldGroup>
                <FormAlert message={formError} />
                <form.AppField name="code">
                  {(field) => <field.TextField label="Code" required description={codeHint} />}
                </form.AppField>
                <form.AppField name="name">
                  {(field) => <field.TextField label="Name" required />}
                </form.AppField>
                <form.AppField name="address">
                  {(field) => <field.TextareaField label="Address" />}
                </form.AppField>
                <form.AppField name="usesBins">
                  {(field) => (
                    <field.SwitchField
                      label="Uses bins"
                      description="Keep stock per bin (rack / shelf). It can't be changed once stock has moved in the warehouse."
                    />
                  )}
                </form.AppField>
                <form.FormActions
                  cancelTo={
                    warehouse === null ? warehousePaths.list : warehousePaths.view(warehouse.id)
                  }
                />
              </FieldGroup>
            </form.Form>
          </form.AppForm>
        </CardContent>
      </Card>
    </div>
  );
}
