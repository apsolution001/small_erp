import { TriangleAlert } from 'lucide-react';
import { Alert, AlertDescription } from '@/components/ui/alert';

/** Shown for a taxable item without an HSN code (`isHsnMissing`). A reminder: never blocks saving. */
export function HsnReminder({ id }: { id?: string }) {
  return (
    // A status, not an alert: it must not interrupt the user typing in the next field.
    <Alert id={id} role="status">
      <TriangleAlert />
      <AlertDescription>HSN code is empty. GST invoices need it.</AlertDescription>
    </Alert>
  );
}
