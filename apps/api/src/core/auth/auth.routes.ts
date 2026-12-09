/**
 * The login system routes (contract `AUTH_ROUTES` under `/api`):
 *
 *   POST /api/auth/signup           201 + session cookie   409 email_taken
 *   POST /api/auth/login            200 + session cookie   401 invalid_credentials, 429 account_locked,
 *                                                         403 account_disabled
 *   POST /api/auth/logout           204, cookie cleared (also without a session)
 *   GET  /api/auth/session          200 SessionResponse    401 unauthorized
 *   POST /api/auth/change-password  200 SessionResponse    401 unauthorized / invalid_credentials
 *
 * Sign-up and login get strict per-IP limits on top of the global one; the per-email lockout is
 * enforced inside the login flow (`login-throttle.ts`). Session, logout and change password stay
 * open to a user who must change a temporary password; every other protected route answers 403
 * `password_change_required` for them (`guard.ts`).
 */
import {
  API_BASE_PATH,
  AUTH_ROUTES,
  changePasswordRequestSchema,
  loginRequestSchema,
  sessionResponseSchema,
  signupRequestSchema,
} from '@erp/shared';
import type { RateLimitOptions } from '@fastify/rate-limit';
import type { FastifyPluginCallback, FastifyReply, FastifyRequest } from 'fastify';
import type { ZodTypeProvider } from '../http/validation.js';
import { toSessionResponse } from './auth-context.js';
import { changePassword, logIn, logOut, signUp, type FlowContext } from './auth.service.js';
import { authGuard, requireAuth } from './guard.js';

const MINUTE_MS = 60_000;

/** Per client IP. Login allows a few typos a minute; sign-up (creates a company) fewer. */
export const AUTH_RATE_LIMITS = {
  signUp: { max: 5, timeWindow: MINUTE_MS },
  logIn: { max: 10, timeWindow: MINUTE_MS },
  changePassword: { max: 10, timeWindow: MINUTE_MS },
} as const satisfies Record<string, RateLimitOptions>;

const PENDING_PASSWORD_CHANGE_OK = { allowPendingPasswordChange: true } as const;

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

  routes.post(
    url(AUTH_ROUTES.signup),
    {
      schema: { body: signupRequestSchema, response: { 201: sessionResponseSchema } },
      config: { rateLimit: AUTH_RATE_LIMITS.signUp },
    },
    async (request, reply) => {
      const session = await signUp(flow(request, reply), request.body);
      return reply.code(201).send(session);
    },
  );

  routes.post(
    url(AUTH_ROUTES.login),
    {
      schema: { body: loginRequestSchema, response: { 200: sessionResponseSchema } },
      config: { rateLimit: AUTH_RATE_LIMITS.logIn },
    },
    (request, reply) => logIn(flow(request, reply), request.body),
  );

  routes.post(url(AUTH_ROUTES.logout), async (request, reply) => {
    await logOut(flow(request, reply));
    return reply.code(204).send();
  });

  routes.get(
    url(AUTH_ROUTES.session),
    {
      preParsing: authGuard(PENDING_PASSWORD_CHANGE_OK),
      schema: { response: { 200: sessionResponseSchema } },
    },
    (request) => toSessionResponse(requireAuth(request, PENDING_PASSWORD_CHANGE_OK)),
  );

  routes.post(
    url(AUTH_ROUTES.changePassword),
    {
      preParsing: authGuard(PENDING_PASSWORD_CHANGE_OK),
      schema: { body: changePasswordRequestSchema, response: { 200: sessionResponseSchema } },
      config: { rateLimit: AUTH_RATE_LIMITS.changePassword },
    },
    (request, reply) =>
      changePassword(
        flow(request, reply),
        requireAuth(request, PENDING_PASSWORD_CHANGE_OK),
        request.body,
      ),
  );

  done();
};
