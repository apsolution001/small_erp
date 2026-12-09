import type { ReactNode } from 'react';
import { OptionsCombobox } from '../options/OptionsCombobox';
import type { OptionsSource } from '../options/options';
import { FieldShell } from './FieldShell';
import { useFieldProps } from './use-field-props';

/**
 * Reference to another master (item → unit, invoice → customer), searched on the server. The form
 * value is the record id, `''` when none (the backend answers "Choose a unit." for `''`):
 *
 *   <form.AppField name="uomId">
 *     {(field) => <field.ComboboxField label="Unit" source={uomApi.options} required />}
 *   </form.AppField>
 */
export function ComboboxField({
  label,
  source,
  placeholder,
  description,
  clearable,
  disabled,
}: {
  label: string;
  source: OptionsSource;
  placeholder?: string;
  description?: ReactNode;
  /** Optional reference: offer "Clear". */
  clearable?: boolean;
  disabled?: boolean;
}) {
  const props = useFieldProps<string | null | undefined>(description !== undefined);

  return (
    <FieldShell props={props} label={label} description={description}>
      <OptionsCombobox
        id={props.id}
        source={source}
        value={props.value === undefined || props.value === '' ? null : props.value}
        placeholder={placeholder}
        clearable={clearable}
        disabled={disabled}
        invalid={props.invalid}
        describedBy={props.describedBy}
        onBlur={props.onBlur}
        onChange={(id) => {
          props.onChange(id ?? '');
        }}
      />
    </FieldShell>
  );
}
