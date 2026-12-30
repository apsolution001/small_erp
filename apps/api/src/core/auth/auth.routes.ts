/**
 * The login system routes (contract `AUTH_ROUTES` under `/api`):
 *
 *   POST /api/auth/login            200 + session cookie   401 invalid_credentials, 429 account_locked,
 *                                                         403 account_disabled
 *   POST /api/auth/logout           204, cookie cleared (also without a session)
 *   GET  /api/auth/session          200 SessionResponse    401 unauthorized
 *   POST /api/auth/change-password  200 SessionResponse    401 unauthorized / invalid_credentials
 *
 * The public sign-up steps are in `signup.routes.ts` and the forgotten-password steps in
 * `password-reset.routes.ts`, both registered from here.
 *
 * Login gets a strict per-IP limit on top of the global one; the per-email lockout is enforced
 * inside the login flow (`login-throttle.ts`). Access (core/permissions/access.plugin.ts): login
 * and logout are `'public'`; session and change password are `'session'`, so they
 * stay open to a user who must change a temporary password (every other protected route answers
 * 403 `password_change_required` for them).
 */
import {
  API_BASE_PATH,
  AUTH_ROUTES,
  changePasswordRequestSchema,
  loginRequestSchema,
  sessionResponseSchema,
} from '@erp/shared';
import type { RateLimitOptions } from '@fastify/rate-limit';
import type { FastifyPluginCallback, FastifyReply, FastifyRequest } from 'fastify';
import type { ZodTypeProvider } from '../http/validation.js';
import { toSessionResponse } from './auth-context.js';
import { changePassword, logIn, logOut, type FlowContext } from './auth.service.js';
import { requireAuth } from './guard.js';
import { passwordResetRoutes } from './password-reset.routes.js';
import { signupRoutes } from './signup.routes.js';

const MINUTE_MS = 60_000;

/** Per client IP. Login allows a few typos a minute. */
export const AUTH_RATE_LIMITS = {
  logIn: { max: 10, timeWindow: MINUTE_MS },
  changePassword: { max: 10, timeWindow: MINUTE_MS },
} as const satisfies Record<string, RateLimitOptions>;

export const authRoutes: FastifyPluginCallback = (app, _options, done) => {
  const routes = app.withTypeProvider<ZodTypeProvider>();
  const url = (path: string) => `${API_BASE_PATH}${path}`;
  const flow = (request: FastifyRequest, reply: FastifyReply): FlowContext => ({
    db: app.db,
    auth: app.betterAuth,
    throttle: app.loginThrottle,
    request,
    reply,
  });

  app.register(signupRoutes);
  app.register(passwordResetRoutes);

  routes.post(
    url(AUTH_ROUTES.login),
    {
      schema: { body: loginRequestSchema, response: { 200: sessionResponseSchema } },
      config: { access: 'public', rateLimit: AUTH_RATE_LIMITS.logIn },
    },
    (request, reply) => logIn(flow(request, reply), request.body),
  );

  routes.post(url(AUTH_ROUTES.logout), { config: { access: 'public' } }, async (request, reply) => {
    await logOut(flow(request, reply));
    return reply.code(204).send();
  });

  routes.get(
    url(AUTH_ROUTES.session),
    { config: { access: 'session' }, schema: { response: { 200: sessionResponseSchema } } },
    (request) => toSessionResponse(requireAuth(request)),
  );

  routes.post(
    url(AUTH_ROUTES.changePassword),
    {
      schema: { body: changePasswordRequestSchema, response: { 200: sessionResponseSchema } },
      config: { access: 'session', rateLimit: AUTH_RATE_LIMITS.changePassword },
    },
    (request, reply) => changePassword(flow(request, reply), requireAuth(request), request.body),
  );

  done();
};
