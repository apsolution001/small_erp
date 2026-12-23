import type { HTMLInputAutoCompleteAttribute, ReactNode } from 'react';
import { Input } from '@/components/ui/input';
import { FieldShell } from './FieldShell';
import { useFieldProps } from './use-field-props';

interface TextFieldProps {
  label: string;
  type?: 'text' | 'email' | 'password' | 'tel' | 'time';
  /** Default `off`: master forms should not offer browser autofill. */
  autoComplete?: HTMLInputAutoCompleteAttribute;
  /** Native browser hint only; the backend decides what is valid. */
  required?: boolean;
  description?: ReactNode;
  placeholder?: string;
  disabled?: boolean;
  /** `false`: Enter does not submit the form (a barcode scanner types the code and presses Enter). */
  submitOnEnter?: boolean;
}

/** One-line text input. Values are sent as typed: the backend trims, upper-cases and validates. */
export function TextField({
  label,
  type = 'text',
  autoComplete = 'off',
  required,
  description,
  placeholder,
  disabled,
  submitOnEnter = true,
}: TextFieldProps) {
  const props = useFieldProps<string | null | undefined>(description !== undefined);

  return (
    <FieldShell props={props} label={label} description={description}>
      <Input
        id={props.id}
        name={props.name}
        type={type}
        autoComplete={autoComplete}
        required={required}
        placeholder={placeholder}
        disabled={disabled}
        value={props.value ?? ''}
        aria-invalid={props.invalid || undefined}
        aria-describedby={props.describedBy}
        onBlur={props.onBlur}
        onKeyDown={(event) => {
          if (!submitOnEnter && event.key === 'Enter') event.preventDefault();
        }}
        onChange={(event) => {
          props.onChange(event.target.value);
        }}
      />
    </FieldShell>
  );
}
