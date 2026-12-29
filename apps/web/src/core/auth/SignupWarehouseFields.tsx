import { Button } from '@/components/ui/button';
import { Field } from '@/components/ui/field';
import { withForm } from '../forms/app-form';
import { EMPTY_ORGANIZATION } from './signup-organization-form';

/** One warehouse name, with the choice to add (or remove) a second one. */
export const SignupWarehouseFields = withForm({
  defaultValues: EMPTY_ORGANIZATION,
  render: function WarehouseFields({ form }) {
    return (
      <form.AppField name="warehouses" mode="array">
        {(list) => (
          <>
            <form.AppField name="warehouses[0]">
              {(field) => <field.TextField label="Warehouse name" required />}
            </form.AppField>
            {list.state.value.length > 1 && (
              <form.AppField name="warehouses[1]">
                {(field) => <field.TextField label="Second warehouse name" required />}
              </form.AppField>
            )}
            <Field>
              {list.state.value.length > 1 ? (
                <Button
                  type="button"
                  variant="outline"
                  onClick={() => {
                    list.removeValue(1);
                  }}
                >
                  Remove the second warehouse
                </Button>
              ) : (
                <Button
                  type="button"
                  variant="outline"
                  onClick={() => {
                    list.pushValue('');
                  }}
                >
                  Add a second warehouse
                </Button>
              )}
            </Field>
          </>
        )}
      </form.AppField>
    );
  },
});
