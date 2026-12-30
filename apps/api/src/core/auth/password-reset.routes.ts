/**
 * The forgotten-password routes (contract `PASSWORD_RESET_ROUTES` under `/api`), registered by
 * `authRoutes`:
 *
 *   POST /api/auth/password-reset/start     200 PasswordResetStarted   429 rate_limited
 *   POST /api/auth/password-reset/resend    200 PasswordResetStarted   410, 429 rate_limited
 *   POST /api/auth/password-reset/verify    200 { verified: true }     422 otp_invalid, 410
 *   POST /api/auth/password-reset/complete  204                        422 otp_invalid, 410
 *
 * 410 is `password_reset_expired`. All are `'public'`, each with a strict per-IP limit; the limits
 * per code and per email address live in the service and hold across IPs.
 */
import {
  API_BASE_PATH,
  PASSWORD_RESET_ROUTES,
  passwordResetCompleteSchema,
  passwordResetResendSchema,
  passwordResetStartedSchema,
  passwordResetStartSchema,
  passwordResetVerifiedSchema,
  passwordResetVerifySchema,
} from '@erp/shared';
import type { RateLimitOptions } from '@fastify/rate-limit';
import type { FastifyPluginCallback, FastifyReply, FastifyRequest } from 'fastify';
import type { ZodTypeProvider } from '../http/validation.js';
import {
  completePasswordReset,
  resendPasswordResetOtp,
  startPasswordReset,
  verifyPasswordResetOtp,
  type PasswordResetContext,
} from './password-reset.service.js';

const MINUTE_MS = 60_000;

type Step = keyof typeof PASSWORD_RESET_ROUTES;

/** Per client IP. */
export const PASSWORD_RESET_RATE_LIMITS = {
  start: { max: 5, timeWindow: MINUTE_MS },
  resend: { max: 5, timeWindow: MINUTE_MS },
  verify: { max: 10, timeWindow: MINUTE_MS },
  complete: { max: 5, timeWindow: MINUTE_MS },
} as const satisfies Record<Step, RateLimitOptions>;

export const passwordResetRoutes: FastifyPluginCallback = (app, _options, done) => {
  const routes = app.withTypeProvider<ZodTypeProvider>();
  const url = (step: Step) => `${API_BASE_PATH}${PASSWORD_RESET_ROUTES[step]}`;
  const config = (step: Step) => ({
    access: 'public' as const,
    rateLimit: PASSWORD_RESET_RATE_LIMITS[step],
  });
  const context = (request: FastifyRequest, reply: FastifyReply): PasswordResetContext => ({
    db: app.db,
    auth: app.betterAuth,
    throttle: app.loginThrottle,
    email: app.email,
    logsUnsentOtp: app.logsUnsentOtp,
    request,
    reply,
  });

  routes.post(
    url('start'),
    {
      schema: { body: passwordResetStartSchema, response: { 200: passwordResetStartedSchema } },
      config: config('start'),
    },
    (request, reply) => startPasswordReset(context(request, reply), request.body),
  );

  routes.post(
    url('resend'),
    {
      schema: { body: passwordResetResendSchema, response: { 200: passwordResetStartedSchema } },
      config: config('resend'),
    },
    (request, reply) => resendPasswordResetOtp(context(request, reply), request.body),
  );

  routes.post(
    url('verify'),
    {
      schema: { body: passwordResetVerifySchema, response: { 200: passwordResetVerifiedSchema } },
      config: config('verify'),
    },
    (request, reply) => verifyPasswordResetOtp(context(request, reply), request.body),
  );

  routes.post(
    url('complete'),
    { schema: { body: passwordResetCompleteSchema }, config: config('complete') },
    async (request, reply) => {
      await completePasswordReset(context(request, reply), request.body);
      return reply.code(204).send();
    },
  );

  done();
};
