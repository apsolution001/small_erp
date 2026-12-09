import { Link } from 'react-router';
import { Button } from '@/components/ui/button';

/**
 * What an Edit page shows for a document that is no longer a draft (opened from an old link or
 * Back): posted documents are never edited (cancel and make a new one). The API refuses too.
 *
 *   if (order.status !== 'DRAFT') return <DocumentNotEditable viewTo={paths.view(order.id)} />;
 */
export function DocumentNotEditable({ viewTo }: { viewTo: string }) {
  return (
    <div className="flex max-w-xl flex-col items-start gap-4">
      <h1 className="font-heading text-2xl font-semibold">This document can&apos;t be edited</h1>
      <p className="text-muted-foreground">
        Only a draft can be changed. A posted document can be cancelled, and a new one made in its
        place.
      </p>
      <Button asChild>
        <Link to={viewTo}>Open the document</Link>
      </Button>
    </div>
  );
}
