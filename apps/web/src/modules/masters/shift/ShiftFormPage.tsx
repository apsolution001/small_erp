import type { Shift } from '@erp/shared';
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
import { shiftApi, shiftPaths } from './shift.api';

/** Form values: the text the user typed (the backend trims, parses and validates). */
interface ShiftFormValues {
  name: string;
  /** `HH:MM`; `''` = none. */
  startTime: string;
  endTime: string;
}

const EMPTY: ShiftFormValues = { name: '', startTime: '', endTime: '' };
const ERRORS: ServerFormErrorOptions = { fields: ['name', 'startTime', 'endTime'] };

function toFormValues(shift: Shift): ShiftFormValues {
  return { name: shift.name, startTime: shift.startTime ?? '', endTime: shift.endTime ?? '' };
}

/** `/masters/shifts/new`. */
export function ShiftCreatePage() {
  return <ShiftForm shift={null} />;
}

/** `/masters/shifts/:id/edit`: loads the shift, then the same form. */
export function ShiftEditPage() {
  const id = useRecordId();
  const query = shiftApi.useRecord(id);

  if (id === null || query.data === undefined) {
    return (
      <PageQueryState
        query={id === null ? null : query}
        backTo={shiftPaths.list}
        backLabel="All shifts"
      />
    );
  }
  // Keyed by id: the form starts from this record's values and is not reset by refetches.
  return <ShiftForm key={query.data.id} shift={query.data} />;
}

/** Create + edit form (shifts have no code). After saving, the View page opens. */
function ShiftForm({ shift }: { shift: Shift | null }) {
  const navigate = useNavigate();
  const create = shiftApi.useCreate();
  const update = shiftApi.useUpdate(shift?.id ?? '');
  const save = shift === null ? create : update;
  const form = useAppForm({
    defaultValues: shift === null ? EMPTY : toFormValues(shift),
    onSubmit: async ({ value, formApi }) => {
      let saved: Shift;
      try {
        saved = await save.mutateAsync(value);
      } catch (error) {
        applyServerFieldErrors(formApi, serverFormErrors(error, ERRORS).fields);
        return;
      }
      await navigate(shiftPaths.view(saved.id), { replace: true });
    },
  });
  const formError = save.isError ? serverFormErrors(save.error, ERRORS).form : null;

  return (
    <div className="flex max-w-xl flex-col gap-4">
      <PageHeader title={shift === null ? 'New shift' : `Edit ${shift.name}`} />
      <Card>
        <CardContent>
          <form.AppForm>
            <form.Form>
              <FieldGroup>
                <FormAlert message={formError} />
                <form.AppField name="name">
                  {(field) => (
                    <field.TextField
                      label="Name"
                      required
                      description="For example, Day or Night."
                    />
                  )}
                </form.AppField>
                <form.AppField name="startTime">
                  {(field) => <field.TextField type="time" label="Start time" />}
                </form.AppField>
                <form.AppField name="endTime">
                  {(field) => <field.TextField type="time" label="End time" />}
                </form.AppField>
                <form.FormActions
                  cancelTo={shift === null ? shiftPaths.list : shiftPaths.view(shift.id)}
                />
              </FieldGroup>
            </form.Form>
          </form.AppForm>
        </CardContent>
      </Card>
    </div>
  );
}
