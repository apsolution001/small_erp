import { useSelector } from '@tanstack/react-form';
import { Button } from '@/components/ui/button';
import { useFormContext } from './form-context';

/** Submit button that is disabled, with a "working" label, while the form is submitting. */
export function SubmitButton({ label, pendingLabel }: { label: string; pendingLabel: string }) {
  const form = useFormContext();
  const isSubmitting = useSelector(form.store, (state) => state.isSubmitting);
  return (
    <Button type="submit" disabled={isSubmitting} aria-busy={isSubmitting}>
      {isSubmitting ? pendingLabel : label}
    </Button>
  );
}
