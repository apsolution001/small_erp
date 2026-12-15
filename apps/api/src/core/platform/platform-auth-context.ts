/**
 * The signed-in platform user of a request (`request.platformAuth`) and its contract answer.
 * Platform users have no company, role or permissions: every platform user may use every platform
 * route (the Cipherverse team is small; owner decision 2026-12-15 asked for one separate login).
 */
import type { PlatformSessionResponse } from '@erp/shared';

export interface PlatformUserSummary {
  id: string;
  name: string;
  email: string;
  mustChangePassword: boolean;
}

export interface PlatformAuthContext {
  user: PlatformUserSummary;
  sessionId: string;
  /** Absolute end of the session. */
  expiresAt: Date;
}

export function toPlatformSessionResponse(context: PlatformAuthContext): PlatformSessionResponse {
  return {
    user: { ...context.user },
    expiresAt: context.expiresAt.toISOString(),
  };
}
