import { Link } from 'react-router';
import { Button } from '@/components/ui/button';

/**
 * What an Edit page shows for a document that can't be edited (opened from an old link or Back).
 * Most documents are only edited as a draft (cancel and make a new one), which is the default
 * text; a document with other rules passes its own `reason`. The API refuses too.
 *
 *   if (order.status !== 'DRAFT') return <DocumentNotEditable viewTo={paths.view(order.id)} />;
 */
export function DocumentNotEditable({
  viewTo,
  reason = 'Only a draft can be changed. A posted document can be cancelled, and a new one made in its place.',
}: {
  viewTo: string;
  reason?: string;
}) {
  return (
    <div className="flex max-w-xl flex-col items-start gap-4">
      <h1 className="font-heading text-2xl font-semibold">This document can&apos;t be edited</h1>
      <p className="text-muted-foreground">{reason}</p>
      <Button asChild>
        <Link to={viewTo}>Open the document</Link>
      </Button>
    </div>
  );
}
