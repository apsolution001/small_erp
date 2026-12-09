import type { UseQueryResult } from '@tanstack/react-query';
import { CircleAlert } from 'lucide-react';
import { Link } from 'react-router';
import { Alert, AlertDescription, AlertTitle } from '@/components/ui/alert';
import { Button } from '@/components/ui/button';
import { Skeleton } from '@/components/ui/skeleton';
import { isApiError } from '../api/api-error';
import { UNEXPECTED_ERROR_MESSAGE } from '../forms/server-errors';

/**
 * What a View or Edit page shows while its record is not available: a skeleton while loading,
 * "not found" (with a link back to the list) for 404 or a malformed id, or the error with a retry.
 * Render it whenever `query.data` is undefined.
 */
export function PageQueryState({
  query,
  backTo,
  backLabel,
}: {
  /** `null` when the URL id is not a valid id (nothing was requested). */
  query: UseQueryResult | null;
  backTo: string;
  backLabel: string;
}) {
  const notFound = query === null || (isApiError(query.error) && query.error.code === 'not_found');

  if (notFound) {
    return (
      <div className="flex max-w-xl flex-col items-start gap-4">
        <h1 className="font-heading text-2xl font-semibold">Not found</h1>
        <p className="text-muted-foreground">
          This record does not exist or belongs to another company.
        </p>
        <Button asChild>
          <Link to={backTo}>{backLabel}</Link>
        </Button>
      </div>
    );
  }

  if (query.isError) {
    return (
      <div className="flex max-w-xl flex-col items-start gap-4">
        <Alert variant="destructive">
          <CircleAlert />
          <AlertTitle>Could not load this record</AlertTitle>
          <AlertDescription>
            {isApiError(query.error) ? query.error.message : UNEXPECTED_ERROR_MESSAGE}
          </AlertDescription>
        </Alert>
        <Button variant="outline" disabled={query.isFetching} onClick={() => void query.refetch()}>
          {query.isFetching ? 'Trying again…' : 'Try again'}
        </Button>
      </div>
    );
  }

  return (
    <div className="flex max-w-xl flex-col gap-4" role="status" aria-label="Loading">
      <Skeleton className="h-8 w-1/2" />
      <Skeleton className="h-40" />
    </div>
  );
}
