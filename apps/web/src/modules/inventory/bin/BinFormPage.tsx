import type { Bin } from '@erp/shared';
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
import { warehouseApi } from '@/modules/masters/warehouse/warehouse.api';
import { binApi, binPaths } from './bin.api';

/** Form values: what the user typed (the backend trims, upper-cases and validates). */
interface BinFormValues {
  warehouseId: string;
  code: string;
  name: string;
}

const ERRORS: ServerFormErrorOptions = { fields: ['warehouseId', 'code', 'name'] };

const CODE_HINT = 'The place in the warehouse, e.g. A-01-03 (aisle A, rack 01, shelf 03).';

/** `/inventory/bins/new`. */
export function BinCreatePage() {
  return <BinForm bin={null} initial={{ warehouseId: '', code: '', name: '' }} />;
}

/** `/inventory/bins/:id/edit`: loads the bin, then the same form (warehouse fixed). */
export function BinEditPage() {
  const id = useRecordId();
  const query = binApi.useRecord(id);

  if (id === null || query.data === undefined) {
    return (
      <PageQueryState
        query={id === null ? null : query}
        backTo={binPaths.list}
        backLabel="All bins"
      />
    );
  }
  const bin = query.data;
  return (
    <BinForm
      key={bin.id}
      bin={bin}
      initial={{ warehouseId: bin.warehouse.id, code: bin.code, name: bin.name }}
    />
  );
}

/** Create + edit form. After saving, the bin's View page opens. */
function BinForm({ bin, initial }: { bin: Bin | null; initial: BinFormValues }) {
  const navigate = useNavigate();
  const create = binApi.useCreate();
  const update = binApi.useUpdate(bin?.id ?? '');
  const save = bin === null ? create : update;
  const form = useAppForm({
    defaultValues: initial,
    onSubmit: async ({ value, formApi }) => {
      let saved: Bin;
      try {
        saved = await save.mutateAsync(value);
      } catch (error) {
        applyServerFieldErrors(formApi, serverFormErrors(error, ERRORS).fields);
        return;
      }
      await navigate(binPaths.view(saved.id), { replace: true });
    },
  });
  const formError = save.isError ? serverFormErrors(save.error, ERRORS).form : null;

  return (
    <div className="flex max-w-xl flex-col gap-4">
      <PageHeader title={bin === null ? 'New bin' : `Edit ${bin.code}`} />
      <Card>
        <CardContent>
          <form.AppForm>
            <form.Form>
              <FieldGroup>
                <FormAlert message={formError} />
                <form.AppField name="warehouseId">
                  {(field) => (
                    <field.ComboboxField
                      label="Warehouse"
                      source={warehouseApi.options}
                      placeholder="Choose a warehouse"
                      disabled={bin !== null}
                      description={
                        bin === null ? undefined : 'A bin stays in the warehouse it was made in.'
                      }
                    />
                  )}
                </form.AppField>
                <form.AppField name="code">
                  {(field) => <field.TextField label="Code" required description={CODE_HINT} />}
                </form.AppField>
                <form.AppField name="name">
                  {(field) => <field.TextField label="Name" required />}
                </form.AppField>
                <form.FormActions cancelTo={bin === null ? binPaths.list : binPaths.view(bin.id)} />
              </FieldGroup>
            </form.Form>
          </form.AppForm>
        </CardContent>
      </Card>
    </div>
  );
}
