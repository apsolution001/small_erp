import { OTP_LENGTH } from '@erp/shared';
import { Input } from '@/components/ui/input';
import { FieldShell } from '../forms/FieldShell';
import { useFieldProps } from '../forms/use-field-props';

/**
 * The emailed code: numeric keyboard, filled by the browser where it can (`one-time-code`), and a
 * pasted "123 456" works (only the digits are kept, so there is no `maxLength` to cut it first).
 */
export function OtpCodeField() {
  const props = useFieldProps<string>(false);

  return (
    <FieldShell props={props} label={`${String(OTP_LENGTH)}-digit code`}>
      <Input
        id={props.id}
        name={props.name}
        type="text"
        inputMode="numeric"
        autoComplete="one-time-code"
        required
        autoFocus
        value={props.value}
        aria-invalid={props.invalid || undefined}
        aria-describedby={props.describedBy}
        onBlur={props.onBlur}
        onChange={(event) => {
          props.onChange(event.target.value.replace(/\D/g, '').slice(0, OTP_LENGTH));
        }}
      />
    </FieldShell>
  );
}
