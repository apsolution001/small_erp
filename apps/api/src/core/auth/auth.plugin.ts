/**
 * Authentication building blocks for every request.
 *
 * - `request.auth`: `{ user, company, role, permissions, sessionId }` or null. It is filled by the
 *   ONE access hook (core/permissions/access.plugin.ts), which calls `app.resolveSession(request)`
 *   and then enforces the route's `config.access`.
 * - Cookies Better Auth sets while resolving (sliding refresh, stale cookie cleared) are added to
 *   the reply BEFORE the handler's own, so a handler's login / logout cookie wins.
 * - `app.betterAuth` (created on first use, so an app without a database never touches `app.db`)
 *   and `app.loginThrottle` serve the auth routes.
 */
import type { FastifyPluginCallback, FastifyRequest } from 'fastify';
import fp from 'fastify-plugin';
import type { AppConfig } from '../config/env.js';
import type { AuthContext } from './auth-context.js';
import { createBetterAuth, type SmallErpAuth } from './better-auth.js';
import { replySetCookies } from './http.js';
import { createLoginThrottle, type LoginThrottle } from './login-throttle.js';
import { resolveSession, type ResolvedSession } from './session-resolver.js';

declare module 'fastify' {
  interface FastifyInstance {
    /** The Better Auth instance (created on first access; needs the database). */
    readonly betterAuth: SmallErpAuth;
    /** Per-email login lockout (Redis, or memory without Redis). */
    readonly loginThrottle: LoginThrottle;
    /**
     * True only when NODE_ENV is `development`: a sign-up code that can't be emailed because email is
     * not set up is logged instead, so a developer can sign up (signup.service.ts).
     */
    readonly logsUnsentOtp: boolean;
    /** Session cookie → AuthContext (no database work without a cookie). */
    resolveSession(request: FastifyRequest): Promise<ResolvedSession>;
  }
  interface FastifyRequest {
    /** The signed-in user; null when not signed in. Use `requireAuth()` to read it. */
    auth: AuthContext | null;
    /** Session cookies set while resolving the session; added to the reply. */
    authSetCookies: string[] | null;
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
  app.decorate('logsUnsentOtp', config.NODE_ENV === 'development');
  const sources = { auth: () => app.betterAuth, db: () => app.db };
  app.decorate('resolveSession', (request: FastifyRequest) => resolveSession(sources, request));
  app.decorateRequest('auth', null);
  app.decorateRequest('authSetCookies', null);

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
