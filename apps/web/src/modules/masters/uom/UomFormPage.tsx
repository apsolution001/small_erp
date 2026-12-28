import type { Uom } from '@erp/shared';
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
import { uomApi, uomPaths } from './uom.api';

/** Form values: the text the user typed (the backend trims, upper-cases and validates). */
interface UomFormValues {
  code: string;
  name: string;
  decimals: string;
}

const EMPTY: UomFormValues = { code: '', name: '', decimals: '0' };
const ERRORS: ServerFormErrorOptions = { fields: ['code', 'name', 'decimals'] };

function toFormValues(uom: Uom): UomFormValues {
  return { code: uom.code, name: uom.name, decimals: String(uom.decimals) };
}

/** `/masters/uoms/new`. */
export function UomCreatePage() {
  return <UomForm uom={null} />;
}

/** `/masters/uoms/:id/edit`: loads the unit, then the same form. */
export function UomEditPage() {
  const id = useRecordId();
  const query = uomApi.useRecord(id);

  if (id === null || query.data === undefined) {
    return (
      <PageQueryState
        query={id === null ? null : query}
        backTo={uomPaths.list}
        backLabel="All units"
      />
    );
  }
  // Keyed by id: the form starts from this record's values and is not reset by refetches.
  return <UomForm key={query.data.id} uom={query.data} />;
}

/**
 * Create + edit form. The code is typed by the user (a unit's code is its symbol, so units have no
 * auto code). After saving, the unit's View page opens.
 */
function UomForm({ uom }: { uom: Uom | null }) {
  const navigate = useNavigate();
  const create = uomApi.useCreate();
  const update = uomApi.useUpdate(uom?.id ?? '');
  const save = uom === null ? create : update;
  const form = useAppForm({
    defaultValues: uom === null ? EMPTY : toFormValues(uom),
    onSubmit: async ({ value, formApi }) => {
      let saved: Uom;
      try {
        saved = await save.mutateAsync(value);
      } catch (error) {
        applyServerFieldErrors(formApi, serverFormErrors(error, ERRORS).fields);
        return;
      }
      await navigate(uomPaths.view(saved.id), { replace: true });
    },
  });
  const formError = save.isError ? serverFormErrors(save.error, ERRORS).form : null;

  return (
    <div className="flex max-w-xl flex-col gap-4">
      <PageHeader title={uom === null ? 'New unit' : `Edit ${uom.code}`} />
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
                      description="The unit symbol, e.g. KG, NOS, MTR."
                    />
                  )}
                </form.AppField>
                <form.AppField name="name">
                  {(field) => <field.TextField label="Name" required />}
                </form.AppField>
                <form.AppField name="decimals">
                  {(field) => (
                    <field.NumberField
                      label="Decimals"
                      decimals={0}
                      required
                      description="How many decimals a quantity in this unit may have (0 to 3). It can't be lowered once items in this unit are used on a document."
                    />
                  )}
                </form.AppField>
                <form.FormActions cancelTo={uom === null ? uomPaths.list : uomPaths.view(uom.id)} />
              </FieldGroup>
            </form.Form>
          </form.AppForm>
        </CardContent>
      </Card>
    </div>
  );
}
