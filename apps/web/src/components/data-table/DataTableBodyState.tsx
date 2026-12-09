import type { UseQueryResult } from '@tanstack/react-query';
import { CircleAlert } from 'lucide-react';
import { Alert, AlertDescription, AlertTitle } from '@/components/ui/alert';
import { Button } from '@/components/ui/button';
import { Skeleton } from '@/components/ui/skeleton';
import { TableCell, TableRow } from '@/components/ui/table';
import { isApiError } from '@/core/api/api-error';
import { UNEXPECTED_ERROR_MESSAGE } from '@/core/forms/server-errors';
import { isFiltered } from './list-state';
import type { ListController } from './use-list-state';

const SKELETON_ROWS = 5;

/** The table body when there are no rows to show: loading, error with retry, or empty. */
export function DataTableBodyState<S extends string>({
  query,
  list,
  columnCount,
  emptyMessage,
}: {
  query: UseQueryResult<{ total: number }>;
  list: ListController<S>;
  columnCount: number;
  emptyMessage: string;
}) {
  if (query.isError) {
    return (
      <TableRow>
        <TableCell colSpan={columnCount}>
          <div className="flex flex-col items-start gap-2 whitespace-normal">
            <Alert variant="destructive">
              <CircleAlert />
              <AlertTitle>Could not load the list</AlertTitle>
              <AlertDescription>
                {isApiError(query.error) ? query.error.message : UNEXPECTED_ERROR_MESSAGE}
              </AlertDescription>
            </Alert>
            <Button
              variant="outline"
              disabled={query.isFetching}
              onClick={() => void query.refetch()}
            >
              {query.isFetching ? 'Trying again…' : 'Try again'}
            </Button>
          </div>
        </TableCell>
      </TableRow>
    );
  }

  if (query.isPending) {
    return Array.from({ length: SKELETON_ROWS }, (_, row) => (
      <TableRow key={row} aria-hidden>
        {Array.from({ length: columnCount }, (_, cell) => (
          <TableCell key={cell}>
            <Skeleton className="h-5" />
          </TableCell>
        ))}
      </TableRow>
    ));
  }

  const pastLastPage = list.state.page > 1 && query.data.total > 0;
  return (
    <TableRow>
      <TableCell colSpan={columnCount} className="h-24 text-center text-muted-foreground">
        {pastLastPage ? (
          <>
            This page is empty.{' '}
            <Button
              variant="link"
              onClick={() => {
                list.update({ page: 1 });
              }}
            >
              Go to the first page
            </Button>
          </>
        ) : isFiltered(list.state) ? (
          'No records match the search or filter.'
        ) : (
          emptyMessage
        )}
      </TableCell>
    </TableRow>
  );
}
