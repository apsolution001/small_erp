import type { ReactNode } from 'react';
import { Input } from '@/components/ui/input';
import { FieldShell } from './FieldShell';
import { useFieldProps } from './use-field-props';

/**
 * Number input (quantity, amount, decimals). The value stays the TEXT the user typed: amounts and
 * quantities travel as strings (`"1234.50"`, see `moneySchema`), and the backend parses and
 * validates. `decimals={0}` shows the numeric keypad without a decimal point on phones.
 */
export function NumberField({
  label,
  decimals,
  required,
  description,
  placeholder,
  disabled,
}: {
  label: string;
  /** Allowed decimals, used only for the phone keypad. */
  decimals?: number;
  required?: boolean;
  description?: ReactNode;
  placeholder?: string;
  disabled?: boolean;
}) {
  const props = useFieldProps<string | number | null | undefined>(description !== undefined);

  return (
    <FieldShell props={props} label={label} description={description}>
      <Input
        id={props.id}
        name={props.name}
        type="text"
        inputMode={decimals === 0 ? 'numeric' : 'decimal'}
        autoComplete="off"
        required={required}
        placeholder={placeholder}
        disabled={disabled}
        value={props.value ?? ''}
        aria-invalid={props.invalid || undefined}
        aria-describedby={props.describedBy}
        onBlur={props.onBlur}
        onChange={(event) => {
          props.onChange(event.target.value);
        }}
      />
    </FieldShell>
  );
}
