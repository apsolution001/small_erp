import { Link } from 'react-router';
import { Button } from '@/components/ui/button';
import { Field } from '@/components/ui/field';
import { SubmitButton } from './SubmitButton';

/** The bottom row of a create / edit form: Save (busy while saving) and Cancel. */
export function FormActions({
  label = 'Save',
  pendingLabel = 'Saving…',
  cancelTo,
}: {
  label?: string;
  pendingLabel?: string;
  /** Where Cancel goes: the list (create) or the record (edit). */
  cancelTo: string;
}) {
  return (
    <Field orientation="horizontal">
      <SubmitButton label={label} pendingLabel={pendingLabel} />
      <Button variant="outline" asChild>
        <Link to={cancelTo}>Cancel</Link>
      </Button>
    </Field>
  );
}
