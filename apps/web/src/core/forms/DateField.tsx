import type { ReactNode } from 'react';
import { Input } from '@/components/ui/input';
import { FieldShell } from './FieldShell';
import { useFieldProps } from './use-field-props';

/**
 * A calendar date (native date input). The value is `YYYY-MM-DD`, `''` when none: exactly what
 * `requiredDateSchema` / `optionalDateSchema` expect, so the backend validates and an empty
 * optional date becomes `null` there.
 *
 *   <form.AppField name="documentDate">{(f) => <f.DateField label="Date" required />}</form.AppField>
 */
export function DateField({
  label,
  required,
  description,
  disabled,
}: {
  label: string;
  /** Native browser hint only; the backend decides what is valid. */
  required?: boolean;
  description?: ReactNode;
  disabled?: boolean;
}) {
  const props = useFieldProps<string | null | undefined>(description !== undefined);

  return (
    <FieldShell props={props} label={label} description={description}>
      <Input
        id={props.id}
        name={props.name}
        type="date"
        required={required}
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
