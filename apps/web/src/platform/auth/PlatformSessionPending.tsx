import type { PlatformSessionResponse } from '@erp/shared';
import type { UseQueryResult } from '@tanstack/react-query';
import { SessionError } from '@/core/auth/components/SessionError';
import { SessionLoading } from '@/core/auth/components/SessionLoading';

/** What a platform guard shows while the session is not known: loading, or the error + retry. */
export function PlatformSessionPending({
  query,
}: {
  query: UseQueryResult<PlatformSessionResponse | null>;
}) {
  if (!query.isError) return <SessionLoading />;
  return (
    <SessionError
      error={query.error}
      isRetrying={query.isFetching}
      onRetry={() => void query.refetch()}
    />
  );
}
