import type { ReactNode } from 'react';
import { Input } from '@/components/ui/input';
import { FieldShell } from '@/core/forms/FieldShell';
import { useFieldProps } from '@/core/forms/use-field-props';

/**
 * A date and time (native `datetime-local` input, the browser's own time zone). The value is the
 * input's text (`YYYY-MM-DDTHH:mm`), `''` when empty; `announcement-form.ts` turns it into the
 * ISO instant the API takes. Render inside `form.AppField` (it reads the field context).
 *
 *   <form.AppField name="startsAt">{() => <DateTimeField label="Starts" />}</form.AppField>
 */
export function DateTimeField({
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
        type="datetime-local"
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
