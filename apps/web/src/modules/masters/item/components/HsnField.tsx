import { Input } from '@/components/ui/input';
import { FieldShell } from '@/core/forms/FieldShell';
import { useFieldProps } from '@/core/forms/use-field-props';
import { isHsnMissing } from '../item-tax';
import { HsnReminder } from './HsnReminder';

/** The HSN code: the app's `TextField` plus the reminder under the input while it is missing. */
export function HsnField({ taxType }: { taxType: string }) {
  const props = useFieldProps<string>(true);
  const reminderId = isHsnMissing(taxType, props.value) ? `${props.name}-reminder` : undefined;
  const describedBy = [reminderId, props.describedBy].filter(Boolean).join(' ') || undefined;

  return (
    <FieldShell props={props} label="HSN code" description="4, 6 or 8 digits. Optional.">
      <Input
        id={props.id}
        name={props.name}
        type="text"
        autoComplete="off"
        value={props.value}
        aria-invalid={props.invalid || undefined}
        aria-describedby={describedBy}
        onBlur={props.onBlur}
        onChange={(event) => {
          props.onChange(event.target.value);
        }}
      />
      {reminderId !== undefined && <HsnReminder id={reminderId} />}
    </FieldShell>
  );
}
