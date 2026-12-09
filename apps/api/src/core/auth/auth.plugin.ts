/**
 * Authentication for every request.
 *
 * - `request.auth`: `{ user, company, sessionId }` from the Better Auth session cookie, or null.
 *   Resolved in `preParsing` (after the rate limit, before the body is read) for every matched
 *   route; a route opts out with
 *   `config: { resolveSession: false }` (the health check, which must not depend on the database).
 * - Cookies Better Auth sets while resolving (sliding refresh, stale cookie cleared) are added to
 *   the reply BEFORE the handler's own, so a handler's login / logout cookie wins.
 * - `app.betterAuth` (created on first use, so an app without a database never touches `app.db`)
 *   and `app.loginThrottle` serve the auth routes.
 *
 * Protect a route with `authGuard()` + `requireAuth()` from `guard.ts`.
 */
import type { FastifyPluginCallback } from 'fastify';
import fp from 'fastify-plugin';
import type { AppConfig } from '../config/env.js';
import type { AuthContext } from './auth-context.js';
import { createBetterAuth, type SmallErpAuth } from './better-auth.js';
import { replySetCookies } from './http.js';
import { createLoginThrottle, type LoginThrottle } from './login-throttle.js';
import { resolveSession } from './session-resolver.js';

declare module 'fastify' {
  interface FastifyInstance {
    /** The Better Auth instance (created on first access; needs the database). */
    readonly betterAuth: SmallErpAuth;
    /** Per-email login lockout (Redis, or memory without Redis). */
    readonly loginThrottle: LoginThrottle;
  }
  interface FastifyRequest {
    /** The signed-in user and company; null when not signed in. Use `requireAuth()` to read it. */
    auth: AuthContext | null;
    /** Session cookies set while resolving the session; added to the reply. */
    authSetCookies: string[] | null;
  }
  interface FastifyContextConfig {
    /** `false` skips the session lookup for this route (health check). Default: resolve. */
    resolveSession?: boolean;
  }
}

export interface AuthPluginOptions {
  config: Pick<Readonly<AppConfig>, 'BETTER_AUTH_SECRET' | 'APP_URL' | 'WEB_ORIGIN' | 'NODE_ENV'>;
}

const authPlugin: FastifyPluginCallback<AuthPluginOptions> = (app, options, done) => {
  const { config } = options;
  let instance: SmallErpAuth | null = null;
  const loginThrottle = createLoginThrottle({ redis: app.redis, logger: app.log });

  app.decorate('betterAuth', {
    getter(): SmallErpAuth {
      instance ??= createBetterAuth({
        db: app.db,
        secret: config.BETTER_AUTH_SECRET,
        appUrl: config.APP_URL,
        trustedOrigins: config.WEB_ORIGIN,
        secureCookies: config.NODE_ENV === 'production',
        logger: app.log,
      });
      return instance;
    },
  });
  app.decorate('loginThrottle', {
    getter(): LoginThrottle {
      return loginThrottle;
    },
  });
  const sources = { auth: () => app.betterAuth, db: () => app.db };
  app.decorateRequest('auth', null);
  app.decorateRequest('authSetCookies', null);

  // `preParsing`, not `onRequest`: @fastify/rate-limit runs as a ROUTE-level `onRequest` hook,
  // which comes after every app-level `onRequest` hook. Here the limit has already been applied,
  // so a client over its limit cannot make us look sessions up; the body is still unread.
  app.addHook('preParsing', async (request, _reply, payload) => {
    if (request.is404 || request.routeOptions.config.resolveSession === false) return payload;
    const resolved = await resolveSession(sources, request);
    request.auth = resolved.context;
    if (resolved.setCookies.length > 0) request.authSetCookies = resolved.setCookies;
    return payload;
  });

  app.addHook('onSend', async (request, reply, payload) => {
    const cookies = request.authSetCookies;
    if (cookies && cookies.length > 0) {
      reply.header('set-cookie', [...cookies, ...replySetCookies(reply)]);
    }
    return payload;
  });

  done();
};

export default fp(authPlugin, {
  name: 'erp-auth',
  fastify: '5.x',
  dependencies: ['erp-redis', 'erp-db', 'erp-rate-limit'],
});
