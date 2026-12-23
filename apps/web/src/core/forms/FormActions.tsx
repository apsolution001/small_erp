import type { ReactNode } from 'react';
import { Link } from 'react-router';
import { Button } from '@/components/ui/button';
import { Field } from '@/components/ui/field';
import { useReturnTo } from '@/core/navigation/use-return-to';
import { SubmitButton } from './SubmitButton';

/**
 * The bottom row of a create / edit form: Save (busy while saving) and Cancel. When the form was
 * opened from another feature's page with a valid `?returnTo=` (`core/navigation`), Cancel goes
 * back there instead of `cancelTo`.
 */
export function FormActions({
  label = 'Save',
  pendingLabel = 'Saving…',
  cancelTo,
  extra,
}: {
  label?: string;
  pendingLabel?: string;
  /** Where Cancel goes without `?returnTo=`: the list (create) or the record (edit). */
  cancelTo: string;
  /** More buttons after Cancel. */
  extra?: ReactNode;
}) {
  const cancelTarget = useReturnTo(cancelTo);
  return (
    <Field orientation="horizontal">
      <SubmitButton label={label} pendingLabel={pendingLabel} />
      <Button variant="outline" asChild>
        <Link to={cancelTarget}>Cancel</Link>
      </Button>
      {extra}
    </Field>
  );
}
