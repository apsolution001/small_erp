/**
 * Platform (Cipherverse master admin) authentication building blocks. Design and seams:
 *
 * - Separate login (owner decision 2026-12-15): `platform_users` + `platform_sessions`
 *   (db/schema/platform.ts), cookie `small-erp-platform.session` on `Path=/api/platform`
 *   (platform-session.ts), routes under `/api/platform/auth/*` (platform-auth.routes.ts). The
 *   organization login (core/auth, Better Auth) is not touched and never sees a platform user.
 * - `request.platformAuth`: the signed-in platform user or null. It is filled ONLY by the one access
 *   hook (core/permissions/access.plugin.ts) on routes declaring `config.access: 'platform'` or
 *   `'platform-session'`; on those routes the organization session is not even resolved, so
 *   `request.auth` stays null and no organization guard can pass.
 * - The guard: declare `config: { access: 'platform' }` on every platform route, then read the user
 *   with `requirePlatformUser(request)` (platform-guard.ts). Startup refuses a platform access
 *   outside `/api/platform/` and an organization access inside it.
 * - Platform code runs on `app.db` / `app.db.transaction` (the owner connection), never
 *   `withTenant`; it writes `writePlatformAudit` (platform-audit.ts) in the same transaction as each
 *   change, and reads organizations' subscriptions through core/billing/company-subscription.ts.
 *   It must only COUNT organization business records, never return them (owner decision).
 */
import type { FastifyPluginCallback, FastifyRequest } from 'fastify';
import fp from 'fastify-plugin';
import type { PlatformAuthContext } from './platform-auth-context.js';
import { findLivePlatformSession } from './platform-auth.repo.js';
import {
  clearedPlatformSessionCookie,
  hashPlatformSessionToken,
  platformCookieSettings,
  readPlatformToken,
  type PlatformCookieSettings,
} from './platform-session.js';

export interface ResolvedPlatformSession {
  context: PlatformAuthContext | null;
  /** `Set-Cookie` lines to add (a stale cookie is cleared). */
  setCookies: string[];
}

const NO_PLATFORM_SESSION: ResolvedPlatformSession = Object.freeze({
  context: null,
  setCookies: [],
});

declare module 'fastify' {
  interface FastifyInstance {
    /** Platform cookie name and `Secure` flag. */
    readonly platformCookie: PlatformCookieSettings;
    /** Platform session cookie → PlatformAuthContext (no database work without a cookie). */
    resolvePlatformSession(request: FastifyRequest): Promise<ResolvedPlatformSession>;
  }
  interface FastifyRequest {
    /** The signed-in platform user on platform routes; null elsewhere. Read it with `requirePlatformUser()`. */
    platformAuth: PlatformAuthContext | null;
  }
}

export interface PlatformAuthPluginOptions {
  /** `Secure` cookie with the `__Secure-` prefix; on in production. */
  secureCookies: boolean;
  /** Clock (tests). */
  now?: () => Date;
}

const platformAuthPlugin: FastifyPluginCallback<PlatformAuthPluginOptions> = (
  app,
  options,
  done,
) => {
  const settings = platformCookieSettings(options.secureCookies);
  const now = options.now ?? (() => new Date());

  app.decorate('platformCookie', {
    getter(): PlatformCookieSettings {
      return settings;
    },
  });
  app.decorate(
    'resolvePlatformSession',
    async (request: FastifyRequest): Promise<ResolvedPlatformSession> => {
      const token = readPlatformToken(request.headers.cookie, settings);
      if (token === null) return NO_PLATFORM_SESSION;
      const context = await findLivePlatformSession(app.db, hashPlatformSessionToken(token), now());
      if (!context) return { context: null, setCookies: [clearedPlatformSessionCookie(settings)] };
      return { context, setCookies: [] };
    },
  );
  app.decorateRequest('platformAuth', null);
  done();
};

export default fp(platformAuthPlugin, {
  name: 'erp-platform-auth',
  fastify: '5.x',
  dependencies: ['erp-db'],
});
