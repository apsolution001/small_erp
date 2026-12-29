/**
 * The public sign-up routes (contract `SIGNUP_ROUTES` under `/api`), registered by `authRoutes`:
 *
 *   POST /api/auth/signup/start     200 SignupStarted          409 email_taken, 429, 503 (no email)
 *   POST /api/auth/signup/resend    200 SignupStarted          410 signup_expired, 429 rate_limited
 *   POST /api/auth/signup/verify    200 { verified: true }     422 otp_invalid, 410 signup_expired
 *   POST /api/auth/signup/complete  201 + session cookie       410 signup_expired, 409 email_taken
 *
 * Nobody is signed in yet, so all are `'public'`, each with a strict per-IP limit. The limits per
 * sign-up (tries, sends) and per email address live in the service and hold across IPs.
 */
import {
  API_BASE_PATH,
  sessionResponseSchema,
  SIGNUP_ROUTES,
  signupCompleteSchema,
  signupResendSchema,
  signupStartedSchema,
  signupStartSchema,
  signupVerifiedSchema,
  signupVerifySchema,
} from '@erp/shared';
import type { RateLimitOptions } from '@fastify/rate-limit';
import type { FastifyPluginCallback, FastifyReply, FastifyRequest } from 'fastify';
import type { ZodTypeProvider } from '../http/validation.js';
import {
  completeSignup,
  resendSignupOtp,
  startSignup,
  verifySignupOtp,
  type SignupContext,
} from './signup.service.js';

const MINUTE_MS = 60_000;

/** Per client IP. */
export const SIGNUP_RATE_LIMITS = {
  start: { max: 5, timeWindow: MINUTE_MS },
  resend: { max: 5, timeWindow: MINUTE_MS },
  verify: { max: 10, timeWindow: MINUTE_MS },
  complete: { max: 5, timeWindow: MINUTE_MS },
} as const satisfies Record<keyof typeof SIGNUP_ROUTES, RateLimitOptions>;

export const signupRoutes: FastifyPluginCallback = (app, _options, done) => {
  const routes = app.withTypeProvider<ZodTypeProvider>();
  const url = (step: keyof typeof SIGNUP_ROUTES) => `${API_BASE_PATH}${SIGNUP_ROUTES[step]}`;
  const config = (step: keyof typeof SIGNUP_ROUTES) => ({
    access: 'public' as const,
    rateLimit: SIGNUP_RATE_LIMITS[step],
  });
  const context = (request: FastifyRequest, reply: FastifyReply): SignupContext => ({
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
      schema: { body: signupStartSchema, response: { 200: signupStartedSchema } },
      config: config('start'),
    },
    (request, reply) => startSignup(context(request, reply), request.body),
  );

  routes.post(
    url('resend'),
    {
      schema: { body: signupResendSchema, response: { 200: signupStartedSchema } },
      config: config('resend'),
    },
    (request, reply) => resendSignupOtp(context(request, reply), request.body),
  );

  routes.post(
    url('verify'),
    {
      schema: { body: signupVerifySchema, response: { 200: signupVerifiedSchema } },
      config: config('verify'),
    },
    (request, reply) => verifySignupOtp(context(request, reply), request.body),
  );

  routes.post(
    url('complete'),
    {
      schema: { body: signupCompleteSchema, response: { 201: sessionResponseSchema } },
      config: config('complete'),
    },
    async (request, reply) => {
      const session = await completeSignup(context(request, reply), request.body);
      return reply.code(201).send(session);
    },
  );

  done();
};
