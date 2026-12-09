/**
 * Global rate limit per client IP (`RATE_LIMIT_MAX` requests per `RATE_LIMIT_WINDOW_MS`), counted
 * in Redis when `app.redis` is set (shared by every API instance) and in memory otherwise (tests).
 *
 * - Exceeding it → 429 `rate_limited` with `Retry-After` and `details.retryAfterSeconds`.
 * - A route sets its own limit with `config: { rateLimit: { max, timeWindow } }`, or
 *   opts out with `rateLimit: false` (health check only — never for user-facing routes).
 * - If Redis is down the limit is skipped (`skipOnError`), not the request: availability of the
 *   whole API must not depend on the counter store. Login brute-force protection is
 *   enforced by the auth layer itself, not only by this limit.
 *
 * Behind Nginx the client IP comes from `X-Forwarded-For` only when `TRUST_PROXY` is set.
 */
import rateLimit from '@fastify/rate-limit';
import type { FastifyPluginAsync } from 'fastify';
import fp from 'fastify-plugin';
import { AppError } from './app-error.js';

export interface RateLimitPluginOptions {
  max: number;
  timeWindowMs: number;
}

const rateLimitPlugin: FastifyPluginAsync<RateLimitPluginOptions> = async (app, options) => {
  await app.register(rateLimit, {
    global: true,
    max: options.max,
    timeWindow: options.timeWindowMs,
    hook: 'onRequest',
    redis: app.redis ?? undefined,
    nameSpace: 'erp:rate-limit:',
    skipOnError: true,
    errorResponseBuilder: (_request, context) =>
      new AppError('rate_limited', undefined, {
        retryAfterSeconds: Math.max(1, Math.ceil(context.ttl / 1000)),
      }),
  });
};

export default fp(rateLimitPlugin, {
  name: 'erp-rate-limit',
  fastify: '5.x',
  dependencies: ['erp-redis'],
});
