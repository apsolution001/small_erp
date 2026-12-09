/**
 * The logged-in session for pages inside `RequireSession`, which only renders them once the
 * session is known, so they get a `SessionResponse` and never `null`.
 */
import type { SessionResponse } from '@erp/shared';
import { createContext, use } from 'react';

export const SessionContext = createContext<SessionResponse | null>(null);

export function useAuthenticatedSession(): SessionResponse {
  const session = use(SessionContext);
  if (session === null) {
    throw new Error('useAuthenticatedSession() is only available inside a RequireSession route.');
  }
  return session;
}
