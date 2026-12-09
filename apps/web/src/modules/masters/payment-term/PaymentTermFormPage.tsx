import type { PaymentTerm } from '@erp/shared';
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
import { paymentTermApi, paymentTermPaths } from './payment-term.api';

/** Form values: the text the user typed (the backend trims, parses and validates). */
interface PaymentTermFormValues {
  name: string;
  days: string;
}

const EMPTY: PaymentTermFormValues = { name: '', days: '' };
const ERRORS: ServerFormErrorOptions = { fields: ['name', 'days'] };

function toFormValues(term: PaymentTerm): PaymentTermFormValues {
  return { name: term.name, days: String(term.days) };
}

/** `/masters/payment-terms/new`. */
export function PaymentTermCreatePage() {
  return <PaymentTermForm term={null} />;
}

/** `/masters/payment-terms/:id/edit`: loads the payment term, then the same form. */
export function PaymentTermEditPage() {
  const id = useRecordId();
  const query = paymentTermApi.useRecord(id);

  if (id === null || query.data === undefined) {
    return (
      <PageQueryState
        query={id === null ? null : query}
        backTo={paymentTermPaths.list}
        backLabel="All payment terms"
      />
    );
  }
  // Keyed by id: the form starts from this record's values and is not reset by refetches.
  return <PaymentTermForm key={query.data.id} term={query.data} />;
}

/** Create + edit form (payment terms have no code). After saving, the View page opens. */
function PaymentTermForm({ term }: { term: PaymentTerm | null }) {
  const navigate = useNavigate();
  const create = paymentTermApi.useCreate();
  const update = paymentTermApi.useUpdate(term?.id ?? '');
  const save = term === null ? create : update;
  const form = useAppForm({
    defaultValues: term === null ? EMPTY : toFormValues(term),
    onSubmit: async ({ value, formApi }) => {
      let saved: PaymentTerm;
      try {
        saved = await save.mutateAsync(value);
      } catch (error) {
        applyServerFieldErrors(formApi, serverFormErrors(error, ERRORS).fields);
        return;
      }
      await navigate(paymentTermPaths.view(saved.id), { replace: true });
    },
  });
  const formError = save.isError ? serverFormErrors(save.error, ERRORS).form : null;

  return (
    <div className="flex max-w-xl flex-col gap-4">
      <PageHeader title={term === null ? 'New payment term' : `Edit ${term.name}`} />
      <Card>
        <CardContent>
          <form.AppForm>
            <form.Form>
              <FieldGroup>
                <FormAlert message={formError} />
                <form.AppField name="name">
                  {(field) => (
                    <field.TextField label="Name" required description="For example, Net 30." />
                  )}
                </form.AppField>
                <form.AppField name="days">
                  {(field) => (
                    <field.NumberField
                      label="Days"
                      decimals={0}
                      required
                      description="Days allowed to pay (0 to 365)."
                    />
                  )}
                </form.AppField>
                <form.FormActions
                  cancelTo={term === null ? paymentTermPaths.list : paymentTermPaths.view(term.id)}
                />
              </FieldGroup>
            </form.Form>
          </form.AppForm>
        </CardContent>
      </Card>
    </div>
  );
}
