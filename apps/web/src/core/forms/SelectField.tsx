import type { ReactNode } from 'react';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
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
  // Radix Select works with strings; '' shows the placeholder.
  const value = props.value === null || props.value === undefined ? '' : String(props.value);

  return (
    <FieldShell props={props} label={label} description={description}>
      <Select
        name={props.name}
        value={value}
        required={required}
        disabled={disabled}
        onValueChange={(next) => {
          props.onChange(next);
        }}
        onOpenChange={(open) => {
          if (!open) props.onBlur();
        }}
      >
        <SelectTrigger
          id={props.id}
          className="w-full"
          aria-invalid={props.invalid || undefined}
          aria-describedby={props.describedBy}
        >
          <SelectValue placeholder={placeholder} />
        </SelectTrigger>
        <SelectContent>
          {options.map((option) => (
            <SelectItem key={option.value} value={option.value}>
              {option.label}
            </SelectItem>
          ))}
        </SelectContent>
      </Select>
    </FieldShell>
  );
}
