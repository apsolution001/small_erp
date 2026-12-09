import type { SessionResponse } from '@erp/shared';
import type { UseQueryResult } from '@tanstack/react-query';
import { SessionError } from './SessionError';
import { SessionLoading } from './SessionLoading';

/** What a guard shows while the session is not known yet: loading, or the error with a retry. */
export function SessionPending({ query }: { query: UseQueryResult<SessionResponse | null> }) {
  if (!query.isError) return <SessionLoading />;
  return (
    <SessionError
      error={query.error}
      isRetrying={query.isFetching}
      onRetry={() => void query.refetch()}
    />
  );
}
