/**
 * Platform login routes (contract `PLATFORM_AUTH_ROUTES` under `/api`):
 *
 *   POST /api/platform/auth/login            200 PlatformSession + cookie   401 invalid_credentials,
 *                                            429 account_locked, 403 account_disabled
 *   POST /api/platform/auth/logout           204, cookie cleared (also without a session)
 *   GET  /api/platform/auth/me               200 PlatformSession            401 unauthorized
 *   POST /api/platform/auth/change-password  200 PlatformSession            401 invalid_credentials
 *
 * Access: login and logout are `'public'`; me and change password are `'platform-session'` (open
 * while the temporary password must still be changed). Strict per-IP limits on login and change
 * password, on top of the global limit and the per-email lockout.
 */
import {
  API_BASE_PATH,
  PLATFORM_AUTH_ROUTES,
  platformChangePasswordRequestSchema,
  platformLoginRequestSchema,
  platformSessionResponseSchema,
} from '@erp/shared';
import type { FastifyPluginCallback, FastifyReply, FastifyRequest } from 'fastify';
import { AUTH_RATE_LIMITS } from '../auth/auth.routes.js';
import type { ZodTypeProvider } from '../http/validation.js';
import { toPlatformSessionResponse } from './platform-auth-context.js';
import {
  changePassword,
  logIn,
  logOut,
  type PlatformFlowContext,
} from './platform-auth.service.js';
import { requirePlatformUser } from './platform-guard.js';

export interface PlatformAuthRoutesOptions {
  /** Clock (tests). */
  now?: () => Date;
}

export const platformAuthRoutes: FastifyPluginCallback<PlatformAuthRoutesOptions> = (
  app,
  options,
  done,
) => {
  const routes = app.withTypeProvider<ZodTypeProvider>();
  const url = (path: string) => `${API_BASE_PATH}${path}`;
  const now = options.now ?? (() => new Date());
  const flow = (request: FastifyRequest, reply: FastifyReply): PlatformFlowContext => ({
    db: app.db,
    throttle: app.loginThrottle,
    cookie: app.platformCookie,
    request,
    reply,
    now,
  });

  routes.post(
    url(PLATFORM_AUTH_ROUTES.login),
    {
      schema: {
        body: platformLoginRequestSchema,
        response: { 200: platformSessionResponseSchema },
      },
      config: { access: 'public', rateLimit: AUTH_RATE_LIMITS.logIn },
    },
    (request, reply) => logIn(flow(request, reply), request.body),
  );

  routes.post(
    url(PLATFORM_AUTH_ROUTES.logout),
    { config: { access: 'public' } },
    async (request, reply) => {
      await logOut(flow(request, reply));
      return reply.code(204).send();
    },
  );

  routes.get(
    url(PLATFORM_AUTH_ROUTES.me),
    {
      config: { access: 'platform-session' },
      schema: { response: { 200: platformSessionResponseSchema } },
    },
    (request) => toPlatformSessionResponse(requirePlatformUser(request)),
  );

  routes.post(
    url(PLATFORM_AUTH_ROUTES.changePassword),
    {
      schema: {
        body: platformChangePasswordRequestSchema,
        response: { 200: platformSessionResponseSchema },
      },
      config: { access: 'platform-session', rateLimit: AUTH_RATE_LIMITS.changePassword },
    },
    (request, reply) =>
      changePassword(flow(request, reply), requirePlatformUser(request), request.body),
  );

  done();
};
