/**
 * The Better Auth instance (better-auth 1.7, Drizzle adapter on our PostgreSQL).
 *
 * Division of work:
 * - Better Auth owns sessions: the signed, HTTP-only session cookie, the `session` rows, session
 *   lookup and sliding refresh (`getSession`) and the scrypt password hash format.
 * - Our auth service (`auth.service.ts`) owns sign-up, login with lockout, logout and change
 *   password, because the contract needs things Better Auth does not do (a company created with its
 *   first user, a per-email lockout, `must_change_password`). Those flows start and end sessions
 *   through the two server-only endpoints of `smallErpSessionPlugin` below, so cookies are always
 *   made by Better Auth.
 * - Better Auth's own HTTP handler is NOT mounted: the contract routes in `auth.routes.ts` are the
 *   only public auth API, and Better Auth's sign-up / sign-in endpoints are unreachable.
 *
 * Session lifetime (owner decision 2026-12-09): 7 days, sliding. `getSession` moves the expiry to
 * now + 7 days, at most once a day, while the session is used.
 */
import { randomUUID } from 'node:crypto';
import { APIError, betterAuth, type BetterAuthPlugin } from 'better-auth';
import { drizzleAdapter } from 'better-auth/adapters/drizzle';
import { createAuthEndpoint } from 'better-auth/api';
import { deleteSessionCookie, setSessionCookie } from 'better-auth/cookies';
import type { FastifyBaseLogger } from 'fastify';
import { z } from 'zod';
import type { Db } from '../../db/client.js';
import { account, session, user, verification } from '../../db/schema/index.js';

/** Where Better Auth believes it lives (cookie path is `/`; the handler itself is not mounted). */
export const AUTH_BASE_PATH = '/api/auth';
/** Cookie names start with this: `small-erp.session_token` (`__Secure-` added over HTTPS). */
export const AUTH_COOKIE_PREFIX = 'small-erp';

const DAY_SEC = 86_400;
export const SESSION_EXPIRES_IN_SEC = 7 * DAY_SEC;
export const SESSION_UPDATE_AGE_SEC = DAY_SEC;

const startSessionBody = z.object({
  userId: z.uuid(),
  ipAddress: z.string().max(100),
  userAgent: z.string().max(1000),
});

/**
 * Server-only endpoints (`SERVER_ONLY`, and the handler is not mounted anyway): called as
 * `auth.api.startErpSession(...)` / `auth.api.endErpSession(...)` with the request headers.
 */
function smallErpSessionPlugin() {
  return {
    id: 'small-erp-session',
    endpoints: {
      /**
       * Signs `userId` in on this browser. A session the browser already holds (possibly another
       * user's) is ended first, so a cookie is never replaced while its session stays valid.
       */
      startErpSession: createAuthEndpoint(
        '/small-erp/start-session',
        { method: 'POST', body: startSessionBody, metadata: { SERVER_ONLY: true } },
        async (ctx) => {
          const found = await ctx.context.internalAdapter.findUserById(ctx.body.userId);
          if (!found) {
            throw new APIError('NOT_FOUND', { message: 'User not found' });
          }
          const current = await ctx.getSignedCookie(
            ctx.context.authCookies.sessionToken.name,
            ctx.context.secret,
          );
          if (current) {
            await ctx.context.internalAdapter.deleteSession(current);
          }
          const created = await ctx.context.internalAdapter.createSession(found.id, false, {
            ipAddress: ctx.body.ipAddress,
            userAgent: ctx.body.userAgent,
          });
          await setSessionCookie(ctx, { session: created, user: found }, false);
          return ctx.json({ sessionId: created.id });
        },
      ),
      /** Ends the browser's session (if any) and clears the cookies. Fine without a session. */
      endErpSession: createAuthEndpoint(
        '/small-erp/end-session',
        { method: 'POST', metadata: { SERVER_ONLY: true } },
        async (ctx) => {
          const current = await ctx.getSignedCookie(
            ctx.context.authCookies.sessionToken.name,
            ctx.context.secret,
          );
          if (current) {
            await ctx.context.internalAdapter.deleteSession(current);
          }
          deleteSessionCookie(ctx);
          return ctx.json({ ok: true });
        },
      ),
    },
  } satisfies BetterAuthPlugin;
}

export interface BetterAuthSettings {
  db: Db;
  secret: string;
  /** Public web origin (`APP_URL`). */
  appUrl: string;
  /** Extra browser origins (`WEB_ORIGIN`). */
  trustedOrigins: readonly string[];
  /** `__Secure-` cookies with the `Secure` flag; on in production. */
  secureCookies: boolean;
  logger: FastifyBaseLogger;
}

export function createBetterAuth(settings: BetterAuthSettings) {
  const { logger } = settings;
  return betterAuth({
    appName: 'Small ERP',
    baseURL: settings.appUrl,
    basePath: AUTH_BASE_PATH,
    secret: settings.secret,
    database: drizzleAdapter(settings.db, {
      provider: 'pg',
      schema: { user, session, account, verification },
    }),
    // Sign-up and login are our own routes; Better Auth's email/password endpoints stay off.
    emailAndPassword: { enabled: false },
    user: {
      // Better Auth 1.7 checks the Drizzle schema at startup and refuses a NOT NULL column it does
      // not know. `company_id` and `role_id` are written only by our own flows; `input: false`
      // means no Better Auth endpoint would ever take them from a client. (mobile,
      // must_change_password and is_active are nullable or have defaults, so they need no
      // declaration.)
      additionalFields: {
        companyId: { type: 'string', required: true, input: false },
        roleId: { type: 'string', required: true, input: false },
      },
    },
    session: {
      expiresIn: SESSION_EXPIRES_IN_SEC,
      updateAge: SESSION_UPDATE_AGE_SEC,
    },
    trustedOrigins: [settings.appUrl, ...settings.trustedOrigins],
    // Request limits are Fastify's (global per IP + strict per auth route) and the per-email
    // lockout in login-throttle.ts; a second in-memory limiter per instance adds nothing.
    rateLimit: { enabled: false },
    telemetry: { enabled: false },
    advanced: {
      cookiePrefix: AUTH_COOKIE_PREFIX,
      useSecureCookies: settings.secureCookies,
      defaultCookieAttributes: { httpOnly: true, sameSite: 'lax' },
      database: { generateId: () => randomUUID() },
    },
    logger: {
      level: 'warn',
      log: (level, message, ...args: unknown[]) => {
        const target =
          level === 'error' ? logger.error : level === 'warn' ? logger.warn : logger.debug;
        target.call(logger, { betterAuth: args }, message);
      },
    },
    plugins: [smallErpSessionPlugin()],
  });
}

export type SmallErpAuth = ReturnType<typeof createBetterAuth>;
