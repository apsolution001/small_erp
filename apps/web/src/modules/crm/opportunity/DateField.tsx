import type { ReactNode } from 'react';
import { Input } from '@/components/ui/input';
import { FieldShell } from '@/core/forms/FieldShell';
import { useFieldProps } from '@/core/forms/use-field-props';

/**
 * A calendar date (native date input). The value is `YYYY-MM-DD`, `''` when none; the backend
 * validates. Render inside `form.AppField`:
 *
 *   <form.AppField name="expectedCloseDate">{() => <DateField label="Expected close" />}</form.AppField>
 */
export function DateField({ label, description }: { label: string; description?: ReactNode }) {
  const props = useFieldProps<string | null | undefined>(description !== undefined);

  return (
    <FieldShell props={props} label={label} description={description}>
      <Input
        id={props.id}
        name={props.name}
        type="date"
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
