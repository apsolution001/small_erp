/**
 * The platform session for pages inside `RequirePlatformSession`, which only renders them once the
 * session is known, so they get a `PlatformSessionResponse` and never `null`.
 */
import type { PlatformSessionResponse } from '@erp/shared';
import { createContext, use } from 'react';

export const PlatformSessionContext = createContext<PlatformSessionResponse | null>(null);

export function usePlatformUser(): PlatformSessionResponse['user'] {
  const session = use(PlatformSessionContext);
  if (session === null) {
    throw new Error('usePlatformUser() is only available inside a RequirePlatformSession route.');
  }
  return session.user;
}
