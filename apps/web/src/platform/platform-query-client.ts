/**
 * The master admin area's OWN QueryClient (provided by `PlatformRoot` for every `/platform` route).
 *
 * Why a second client: the organization app's client (`core/auth/session-sync.ts`) reacts to
 * every `unauthorized` error by logging the ORGANIZATION user out, and drops every cached query
 * when the organization session changes. The platform login is a separate login with its own
 * cookie (owner decision 2026-12-15), so neither reaction may cross over: a platform session that
 * ended must not log anyone out of an organization, and an organization login in another tab must
 * not empty the admin's screens. Two caches keep the two logins fully apart.
 *
 * App-wide reactions to auth errors of any platform query or mutation:
 * - `unauthorized` (the platform session ended on the server) → session `null` and every other
 *   cached query dropped, so the guards open `/platform/login?next=<this page>`;
 * - `password_change_required` → the session is read again, so the guards open the forced
 *   change-password page.
 */
import type { QueryClient } from '@tanstack/react-query';
import { isApiError } from '@/core/api/api-error';
import { createQueryClient } from '@/core/api/query-client';
import { platformSessionQueryKey, replacePlatformSession } from './auth/platform-session';

export function handlePlatformAuthError(queryClient: QueryClient, error: unknown): void {
  if (!isApiError(error)) return;
  if (error.code === 'unauthorized') {
    // Already logged out: nothing to do (avoids extra cache events).
    if (queryClient.getQueryData(platformSessionQueryKey) === null) return;
    replacePlatformSession(queryClient, null);
    return;
  }
  if (error.code === 'password_change_required') {
    void queryClient.refetchQueries({ queryKey: platformSessionQueryKey, exact: true });
  }
}

export function createPlatformQueryClient(): QueryClient {
  const queryClient: QueryClient = createQueryClient({
    onError: (error) => {
      handlePlatformAuthError(queryClient, error);
    },
  });
  return queryClient;
}
