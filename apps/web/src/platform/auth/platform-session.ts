/**
 * The platform (Cipherverse team) session, read from `GET /api/platform/auth/me` and kept in the
 * PLATFORM QueryClient (`platform-query-client.ts`), never in the organization app's cache.
 * `null` = logged out (the API answered 401); it is a normal answer, not an error.
 */
import type { PlatformSessionResponse } from '@erp/shared';
import { hashKey, queryOptions, useQuery, type QueryClient } from '@tanstack/react-query';
import { platformApi, type PlatformApi } from '../platform.api';

export const platformSessionQueryKey = ['platform', 'auth', 'me'] as const;
export const platformSessionQueryHash = hashKey(platformSessionQueryKey);

export function platformSessionQueryOptions(client: PlatformApi = platformApi) {
  return queryOptions({
    queryKey: platformSessionQueryKey,
    queryFn: ({ signal }) => client.me(signal),
    // Coming back to the tab re-checks the session, so a logout in another tab is noticed.
    refetchOnWindowFocus: true,
  });
}

/** `data`: `undefined` while the first check runs, `null` when logged out, else the session. */
export function usePlatformSession() {
  return useQuery(platformSessionQueryOptions());
}

const isOtherQuery = (query: { queryHash: string }) => query.queryHash !== platformSessionQueryHash;

/**
 * Starts from an empty cache for a new session (login) or none (logout): data loaded for one
 * platform user is never shown to the next. The session entry is overwritten, not removed, so the
 * guards watching it update at once.
 */
export function replacePlatformSession(
  queryClient: QueryClient,
  session: PlatformSessionResponse | null,
): void {
  void queryClient.cancelQueries({ predicate: isOtherQuery });
  queryClient.removeQueries({ predicate: isOtherQuery });
  queryClient.setQueryData(platformSessionQueryKey, session);
}

/** Updates the session in place (change password), keeping the rest of the cache. */
export function updatePlatformSession(
  queryClient: QueryClient,
  session: PlatformSessionResponse,
): void {
  queryClient.setQueryData(platformSessionQueryKey, session);
}
