import { Input } from '@/components/ui/input';
import { FieldShell } from '@/core/forms/FieldShell';
import { useFieldProps } from '@/core/forms/use-field-props';

/**
 * The browser's date (`YYYY-MM-DD`) or time (`HH:mm`) box for the due date and time, rendered
 * inside `form.AppField` (it reads the field from context, like the app's field components):
 *
 *   <form.AppField name="dueDate">{() => <DateTimeInputField label="Due date" type="date" />}</form.AppField>
 *
 * The value is sent as typed; the backend decides what is valid.
 */
export function DateTimeInputField({
  label,
  type,
  required,
}: {
  label: string;
  type: 'date' | 'time';
  required?: boolean;
}) {
  const props = useFieldProps<string | null | undefined>(false);

  return (
    <FieldShell props={props} label={label}>
      <Input
        id={props.id}
        name={props.name}
        type={type}
        required={required}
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
