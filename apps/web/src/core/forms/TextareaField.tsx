import type { ReactNode } from 'react';
import { Textarea } from '@/components/ui/textarea';
import { FieldShell } from './FieldShell';
import { useFieldProps } from './use-field-props';

/** Multi-line text (address, description). */
export function TextareaField({
  label,
  required,
  description,
  placeholder,
  disabled,
}: {
  label: string;
  required?: boolean;
  description?: ReactNode;
  placeholder?: string;
  disabled?: boolean;
}) {
  const props = useFieldProps<string | null | undefined>(description !== undefined);

  return (
    <FieldShell props={props} label={label} description={description}>
      <Textarea
        id={props.id}
        name={props.name}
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
