/**
 * Keeps the whole query cache in step with WHO is logged in, whatever the cause of a change:
 *
 * - Identity change: whenever the cached session moves to another user or company, or to `null`
 *   (logged out), every other cached query is dropped, so data of one user or company is never
 *   shown to the next. This also covers changes this tab did not make itself: a logout or a login
 *   as someone else in another tab is noticed by the session refetch (window focus) and handled
 *   the same way as this tab's own login and logout.
 * - Auth errors from any query or mutation: `unauthorized` (the session ended on the server) →
 *   session `null`, so the route guards open `/login?next=<this page>`;
 *   `password_change_required` → refetch the session, so the guards open the change-password page;
 *   `organization_suspended` → the session cookie is cleared on the server, the API's message is
 *   kept for the login page (`sessionEndQueryKey`) and the session becomes `null`.
 *
 * `createAppQueryClient()` wires both into the app's QueryClient (`main.tsx`).
 */
import type { SessionResponse } from '@erp/shared';
import { hashKey, type QueryClient } from '@tanstack/react-query';
import { isApiError } from '../api/api-error';
import { api, type ApiClient } from '../api/client';
import { createQueryClient } from '../api/query-client';
import {
  clearServerSession,
  isSessionEndingError,
  sessionEndQueryKey,
  sessionQueryKey,
  setSessionEndMessage,
} from './session.api';

const sessionQueryHash = hashKey(sessionQueryKey);
const sessionEndQueryHash = hashKey(sessionEndQueryKey);

/**
 * Who the session belongs to: `user:company`, `null` when logged out, `undefined` while unknown
 * (not checked yet). A change of user OR company is a new identity.
 */
export function sessionIdentity(
  session: SessionResponse | null | undefined,
): string | null | undefined {
  if (session === undefined) return undefined;
  if (session === null) return null;
  return `${session.user.id}:${session.company.id}`;
}

/** Every query except the session and the session end message (the login page shows it). */
const isOtherQuery = (query: { queryHash: string }) =>
  query.queryHash !== sessionQueryHash && query.queryHash !== sessionEndQueryHash;

/**
 * Drops every cached query except the session. When logged out, nothing is refetched (the guards
 * leave the page) and the session end message stays for the login page. For a new identity,
 * queries still on screen are reset and refetched for the new user instead of keeping the old
 * user's rows (in-flight requests are cancelled), and the old session's end message is dropped.
 */
export function clearOtherQueries(queryClient: QueryClient, loggedOut: boolean): void {
  if (loggedOut) {
    void queryClient.cancelQueries({ predicate: isOtherQuery });
    queryClient.removeQueries({ predicate: isOtherQuery });
    return;
  }
  queryClient.removeQueries({ queryKey: sessionEndQueryKey, exact: true });
  queryClient.removeQueries({ predicate: isOtherQuery, type: 'inactive' });
  void queryClient.resetQueries({ predicate: isOtherQuery, type: 'active' });
}

/**
 * Watches the session entry of the cache and clears the other queries when the identity changes.
 * The first known session (app start) clears nothing. Returns the unsubscribe function.
 */
export function watchSessionIdentity(queryClient: QueryClient): () => void {
  let known = sessionIdentity(queryClient.getQueryData<SessionResponse | null>(sessionQueryKey));
  return queryClient.getQueryCache().subscribe((event) => {
    if (event.query.queryHash !== sessionQueryHash) return;
    if (event.type === 'removed') {
      known = undefined;
      return;
    }
    if (event.type !== 'updated' || event.action.type !== 'success') return;

    const next = sessionIdentity(event.query.state.data as SessionResponse | null | undefined);
    const previous = known;
    known = next;
    if (previous === undefined || previous === next) return;
    clearOtherQueries(queryClient, next === null);
  });
}

/** App-wide reaction to auth errors of any query or mutation (`client` clears the cookie). */
export function handleAuthError(
  queryClient: QueryClient,
  error: unknown,
  client: ApiClient = api,
): void {
  if (!isApiError(error)) return;
  if (isSessionEndingError(error)) {
    // Already logged out: nothing to do (several requests can fail at once).
    if (queryClient.getQueryData(sessionQueryKey) === null) return;
    // The message first: the session turning null clears every other query, but not this one.
    setSessionEndMessage(queryClient, error.message);
    queryClient.setQueryData(sessionQueryKey, null);
    void clearServerSession(client);
    return;
  }
  if (error.code === 'unauthorized') {
    // Already logged out: nothing to do (avoids extra cache events).
    if (queryClient.getQueryData(sessionQueryKey) === null) return;
    queryClient.setQueryData(sessionQueryKey, null);
    return;
  }
  if (error.code === 'password_change_required') {
    void queryClient.refetchQueries({ queryKey: sessionQueryKey, exact: true });
  }
}

/** The app's QueryClient: auth errors handled globally, cache cleared on identity change. */
export function createAppQueryClient(client: ApiClient = api): QueryClient {
  const queryClient: QueryClient = createQueryClient({
    onError: (error) => {
      handleAuthError(queryClient, error, client);
    },
  });
  watchSessionIdentity(queryClient);
  return queryClient;
}
