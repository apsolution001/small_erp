/**
 * The logged-in session, read from `GET /auth/session` and kept in the TanStack Query cache.
 * `null` = logged out (the API answered 401); it is a normal answer, not an error.
 *
 * A suspended organization (403 `organization_suspended`) also counts as logged out: its session
 * can never be used again, so the cookie is cleared on the server and the login page shows why
 * (the "session end message", kept in the cache next to the session).
 */
import { AUTH_ROUTES, sessionResponseSchema, type SessionResponse } from '@erp/shared';
import {
  hashKey,
  queryOptions,
  skipToken,
  useQuery,
  type QueryClient,
} from '@tanstack/react-query';
import { z } from 'zod';
import { isApiError, type ApiError } from '../api/api-error';
import { api, type ApiClient } from '../api/client';

export const sessionQueryKey = ['auth', 'session'] as const;
const sessionQueryHash = hashKey(sessionQueryKey);

/**
 * Why the session ended without the user logging out (the organization was suspended), shown on
 * the login page. Kept when the session turns `null` (`session-sync.ts`); dropped by
 * `replaceSession` (login, sign-up, logout) and when another user or company logs in.
 */
export const sessionEndQueryKey = ['auth', 'session-end'] as const;

/** API answers that end the session for good: treated as logged out, with the API's message. */
export function isSessionEndingError(
  error: unknown,
): error is ApiError & { readonly code: 'organization_suspended' } {
  return isApiError(error) && error.code === 'organization_suspended';
}

/**
 * Clears the session cookie on the server (the public logout route). Errors are ignored: the
 * session is unusable either way, and the user is sent to the login page regardless.
 */
export async function clearServerSession(client: ApiClient): Promise<void> {
  try {
    await client.post(AUTH_ROUTES.logout, z.undefined());
  } catch {
    // Offline or already logged out: there is nothing more to clear.
  }
}

/** Records why the session ended, for the login page. */
export function setSessionEndMessage(queryClient: QueryClient, message: string): void {
  queryClient.setQueryData(sessionEndQueryKey, message);
}

/**
 * The session, or `null` when not logged in (401) or when the organization is suspended: then the
 * cookie is cleared and, given the `queryClient`, the API's message is kept for the login page.
 * Other failures (offline, 5xx) are thrown.
 */
export async function fetchSession(
  client: ApiClient,
  signal?: AbortSignal,
  queryClient?: QueryClient,
): Promise<SessionResponse | null> {
  try {
    return await client.get(AUTH_ROUTES.session, sessionResponseSchema, signal ? { signal } : {});
  } catch (error) {
    if (isApiError(error) && error.status === 401) return null;
    if (isSessionEndingError(error)) {
      await clearServerSession(client);
      if (queryClient) setSessionEndMessage(queryClient, error.message);
      return null;
    }
    throw error;
  }
}

export function sessionQueryOptions(client: ApiClient = api) {
  return queryOptions({
    queryKey: sessionQueryKey,
    queryFn: ({ signal, client: queryClient }) => fetchSession(client, signal, queryClient),
    // Coming back to the tab re-checks the session, so a logout in another tab is noticed.
    refetchOnWindowFocus: true,
  });
}

/** `data`: `undefined` while the first check runs, `null` when logged out, else the session. */
export function useSession() {
  return useQuery(sessionQueryOptions());
}

/** Why the last session ended (see `sessionEndQueryKey`), or `null`. Read only, never fetched. */
export function useSessionEndMessage(): string | null {
  const query = useQuery<string>({
    queryKey: sessionEndQueryKey,
    queryFn: skipToken,
    staleTime: Infinity,
  });
  return query.data ?? null;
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
