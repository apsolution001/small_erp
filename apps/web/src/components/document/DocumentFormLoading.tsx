import { Skeleton } from '@/components/ui/skeleton';

/**
 * Shown while a new document's form waits for its defaults (the only warehouse, a source
 * document's lines), so the form opens already filled instead of changing under the user.
 */
export function DocumentFormLoading() {
  return (
    <div className="flex max-w-xl flex-col gap-4" role="status" aria-label="Loading">
      <Skeleton className="h-8 w-1/2" />
      <Skeleton className="h-40" />
    </div>
  );
}
