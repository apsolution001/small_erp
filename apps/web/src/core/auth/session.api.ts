/**
 * The logged-in session, read from `GET /auth/session` and kept in the TanStack Query cache.
 * `null` = logged out (the API answered 401); it is a normal answer, not an error.
 */
import { AUTH_ROUTES, sessionResponseSchema, type SessionResponse } from '@erp/shared';
import { hashKey, queryOptions, useQuery, type QueryClient } from '@tanstack/react-query';
import { isApiError } from '../api/api-error';
import { api, type ApiClient } from '../api/client';

export const sessionQueryKey = ['auth', 'session'] as const;
const sessionQueryHash = hashKey(sessionQueryKey);

/** The session, or `null` when not logged in. Other failures (offline, 5xx) are thrown. */
export async function fetchSession(
  client: ApiClient,
  signal?: AbortSignal,
): Promise<SessionResponse | null> {
  try {
    return await client.get(AUTH_ROUTES.session, sessionResponseSchema, signal ? { signal } : {});
  } catch (error) {
    if (isApiError(error) && error.status === 401) return null;
    throw error;
  }
}

export function sessionQueryOptions(client: ApiClient = api) {
  return queryOptions({
    queryKey: sessionQueryKey,
    queryFn: ({ signal }) => fetchSession(client, signal),
    // Coming back to the tab re-checks the session, so a logout in another tab is noticed.
    refetchOnWindowFocus: true,
  });
}

/** `data`: `undefined` while the first check runs, `null` when logged out, else the session. */
export function useSession() {
  return useQuery(sessionQueryOptions());
}

/**
 * Starts from an empty cache for a new session (login, sign-up) or none (logout): data cached for
 * one user or company must never be shown to the next. The session entry itself is overwritten,
 * not removed, so the components watching it update at once.
 */
export function replaceSession(queryClient: QueryClient, session: SessionResponse | null): void {
  queryClient.removeQueries({ predicate: (query) => query.queryHash !== sessionQueryHash });
  queryClient.setQueryData(sessionQueryKey, session);
}

/** Updates the session in place (change password), keeping the rest of the cache. */
export function updateSession(queryClient: QueryClient, session: SessionResponse | null): void {
  queryClient.setQueryData(sessionQueryKey, session);
}
