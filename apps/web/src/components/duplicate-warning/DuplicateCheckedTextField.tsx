import { Input } from '@/components/ui/input';
import { FieldShell } from '@/core/forms/FieldShell';
import { useFieldProps } from '@/core/forms/use-field-props';
import type { DuplicateExclude, DuplicateField } from './contact-duplicates.api';
import { DuplicateWarning } from './DuplicateWarning';
import { useDuplicateCheck } from './use-duplicate-check';

/**
 * The labelled Mobile / Email field of a customer, supplier, lead or contact person form: the
 * app's `TextField` plus the duplicate hint under the input. Render it inside `form.AppField`:
 *
 *   <form.AppField name="mobile">
 *     {() => <DuplicateCheckedTextField label="Mobile" check="mobile" exclude={exclude} />}
 *   </form.AppField>
 */
export function DuplicateCheckedTextField({
  label,
  check,
  exclude,
}: {
  label: string;
  /** Which value it holds; also the input type (`tel` / `email`). */
  check: DuplicateField;
  /** The record this value belongs to (never its own duplicate); `null` → nothing excluded. */
  exclude: DuplicateExclude | null;
}) {
  const props = useFieldProps<string | null | undefined>(false);
  const duplicates = useDuplicateCheck(check, props.value, exclude);
  const warningId = duplicates.matches.length > 0 ? `${props.name}-duplicates` : undefined;
  const describedBy = [warningId, props.describedBy].filter(Boolean).join(' ') || undefined;

  return (
    <FieldShell props={props} label={label}>
      <Input
        id={props.id}
        name={props.name}
        type={check === 'mobile' ? 'tel' : 'email'}
        autoComplete="off"
        value={props.value ?? ''}
        aria-invalid={props.invalid || undefined}
        aria-describedby={describedBy}
        onBlur={() => {
          props.onBlur();
          duplicates.onBlur();
        }}
        onChange={(event) => {
          props.onChange(event.target.value);
        }}
      />
      <DuplicateWarning id={warningId} matches={duplicates.matches} />
    </FieldShell>
  );
}
