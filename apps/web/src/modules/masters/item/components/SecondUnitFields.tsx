/** The item's optional second unit and its size in the main unit: "1 BOX = 12 PCS". */
import { useSelector } from '@tanstack/react-form';
import { useQuery } from '@tanstack/react-query';
import { withForm } from '@/core/forms/app-form';
import { setFieldFromCode } from '@/core/forms/field-errors';
import { optionsQuery } from '@/core/options/options';
import { uomApi } from '../../uom/uom.api';
import { emptyItemValues } from '../item-form-values';

export const SecondUnitFields = withForm({
  defaultValues: emptyItemValues(''),
  render: function SecondUnitFields({ form }) {
    const uomId = useSelector(form.store, (state) => state.values.uomId);
    const secondUomId = useSelector(form.store, (state) => state.values.secondUomId);
    const hasSecondUnit = secondUomId !== '';
    const mainCode = useUnitCode(uomId, hasSecondUnit);
    const secondCode = useUnitCode(secondUomId, hasSecondUnit);

    return (
      <div className="grid items-start gap-4 sm:grid-cols-2">
        <form.AppField
          name="secondUomId"
          listeners={{
            onChange: ({ value }) => {
              // The size field is hidden without a second unit, so it must not keep a value.
              if (value === '') setFieldFromCode(form, 'secondUomFactor', '');
            },
          }}
        >
          {(field) => (
            <field.ComboboxField
              label="Second unit"
              source={uomApi.options}
              placeholder="No second unit"
              description="For buying or selling in boxes, for example, while stock is counted in the main unit."
              clearable
            />
          )}
        </form.AppField>
        {hasSecondUnit && (
          <form.AppField name="secondUomFactor">
            {(field) => (
              <field.NumberField
                label={`1 ${secondCode ?? 'second unit'} = how many ${mainCode ?? 'main units'}?`}
                decimals={3}
                required
              />
            )}
          </form.AppField>
        )}
      </div>
    );
  },
});

/** The code of a chosen unit, or `null` while it is not known (none chosen, loading or failed). */
function useUnitCode(id: string, enabled: boolean): string | null {
  // The dropdown's own request for a saved value, so both share one cache entry.
  const query = optionsQuery('', id);
  const options = useQuery({
    queryKey: [...uomApi.options.key, query],
    queryFn: ({ signal }) => uomApi.options.fetch(query, signal),
    enabled: enabled && id !== '',
  });
  const unit = options.data?.items.find((option) => option.id === id);
  return unit === undefined ? null : (unit.code ?? unit.name);
}
