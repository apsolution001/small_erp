/**
 * Resolves the Better Auth session cookie of a request to the full `AuthContext` (user, company,
 * role, permissions), once per request.
 *
 * - No session cookie → null at once, without touching the database (anonymous requests and tests
 *   without a database stay cheap).
 * - Otherwise Better Auth's `getSession` (rejects expired sessions, clears a stale cookie, slides
 *   the expiry once a day), then one transaction bound to the user's company that reads the user,
 *   company, role and permissions. The cookies Better Auth sets are returned so the auth plugin
 *   can add them to the reply.
 * - An inactive user counts as signed out: their sessions stop working at once.
 * - The company's subscription is read in the same query as the user (no extra round trip, no
 *   cache): a suspension or expiry takes effect on the very next request. Enforcement is in the
 *   access hook (core/permissions/access.plugin.ts), not here, so `logout` still finds the user.
 * - The session's last activity is kept (session-activity.ts), for "online now" in the panel.
 */
import { getSessionCookie } from 'better-auth/cookies';
import type { FastifyRequest } from 'fastify';
import type { Db } from '../../db/client.js';
import type { AuthContext } from './auth-context.js';
import { loadSessionSubject } from './auth.repo.js';
import { AUTH_COOKIE_PREFIX, type SmallErpAuth } from './better-auth.js';
import { requestHeaders, setCookiesOf } from './http.js';
import { touchSession } from './session-activity.js';

export interface ResolvedSession {
  context: AuthContext | null;
  /** `Set-Cookie` lines from Better Auth (refreshed or cleared session cookie). */
  setCookies: string[];
}

export const NO_SESSION: ResolvedSession = Object.freeze({ context: null, setCookies: [] });

/** Lazy, so a request without a session cookie never creates Better Auth or touches the database. */
export interface SessionSources {
  auth: () => SmallErpAuth;
  db: () => Db;
}

export async function resolveSession(
  sources: SessionSources,
  request: FastifyRequest,
): Promise<ResolvedSession> {
  const headers = requestHeaders(request);
  if (getSessionCookie(headers, { cookiePrefix: AUTH_COOKIE_PREFIX }) === null) {
    return NO_SESSION;
  }
  const result = await sources.auth().api.getSession({ headers, returnHeaders: true });
  const setCookies = setCookiesOf(result.headers);
  const found = result.response;
  if (!found) return { context: null, setCookies };

  const subject = await loadSessionSubject(sources.db(), found.user.id);
  if (!subject?.isActive) return { context: null, setCookies };
  // An open tab of a suspended organization can do nothing, so it is not activity.
  if (subject.subscription.status !== 'suspended') {
    await touchSession(sources.db(), found.session.id, new Date());
  }
  return {
    context: {
      user: subject.user,
      company: subject.company,
      role: subject.role,
      permissions: subject.permissions,
      subscription: subject.subscription,
      sessionId: found.session.id,
    },
    setCookies,
  };
}
