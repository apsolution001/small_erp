import type { ReactNode } from 'react';
import { SearchableSelect } from '../options/SearchableSelect';
import { FieldShell } from './FieldShell';
import type { SelectOption } from './select-options';
import { useFieldProps } from './use-field-props';

/**
 * Dropdown for a SMALL fixed list owned by the backend (item type, GST rate, state): the options
 * come from the shared constants via `select-options.ts`, never typed by hand. Large masters use
 * `ComboboxField` (server search) instead.
 */
export function SelectField({
  label,
  options,
  placeholder = 'Choose…',
  required,
  description,
  disabled,
}: {
  label: string;
  options: readonly SelectOption[];
  placeholder?: string;
  required?: boolean;
  description?: ReactNode;
  disabled?: boolean;
}) {
  const props = useFieldProps<string | number | null | undefined>(description !== undefined);
  // The dropdown works with strings; '' shows the placeholder.
  const value = props.value === null || props.value === undefined ? '' : String(props.value);

  return (
    <FieldShell props={props} label={label} description={description}>
      <SearchableSelect
        id={props.id}
        invalid={props.invalid}
        describedBy={props.describedBy}
        placeholder={placeholder}
        options={options}
        name={props.name}
        value={value}
        required={required}
        disabled={disabled}
        onChange={(next) => {
          props.onChange(next);
        }}
        onBlur={props.onBlur}
      />
    </FieldShell>
  );
}
