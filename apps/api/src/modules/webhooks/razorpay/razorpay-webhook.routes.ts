/**
 * POST /api/webhooks/razorpay: Razorpay tells us what happened to a subscription.
 *
 * Public, because Razorpay has no session: the HMAC signature over the raw bytes is the login. It
 * is checked before the body is parsed or anything is stored. The raw body parser is registered
 * inside this plugin only (Fastify encapsulation), so every other route keeps normal JSON parsing.
 *
 *   503 no Razorpay keys · 401 wrong or missing signature · 400 not an event
 *   200 done, ignored or already done · 500 failed, please deliver again
 *
 * Razorpay waits 5 seconds for the answer, so the work here is database only: emails go to the
 * outbox.
 */
import { API_BASE_PATH, RAZORPAY_WEBHOOK_ROUTE } from '@erp/shared';
import type { FastifyPluginCallback, FastifyRequest } from 'fastify';
import { AppError, errorBody } from '../../../core/http/app-error.js';
import { gatewayEnvelopeSchema, type GatewayEnvelope } from './gateway-event.schema.js';
import { handleGatewayEvent } from './gateway-event.service.js';

/** Far above what Razorpay sends (a few events per charge); it only stops a flood. */
const RATE_LIMIT = { max: 3000, timeWindow: 60_000 };

const EVENT_ID = /^[A-Za-z0-9_.:-]{1,100}$/;

function headerOf(request: FastifyRequest, name: string): string {
  const value = request.headers[name];
  return typeof value === 'string' ? value : '';
}

function parseEnvelope(rawBody: Buffer): GatewayEnvelope {
  let json: unknown;
  try {
    json = JSON.parse(rawBody.toString('utf8'));
  } catch {
    throw new AppError('validation_failed', 'The request body is not valid JSON.');
  }
  const parsed = gatewayEnvelopeSchema.safeParse(json);
  if (!parsed.success) throw new AppError('validation_failed', 'This is not a Razorpay event.');
  return parsed.data;
}

export const razorpayWebhookRoutes: FastifyPluginCallback = (app, _options, done) => {
  app.removeAllContentTypeParsers();
  app.addContentTypeParser('application/json', { parseAs: 'buffer' }, (_request, body, next) => {
    next(null, body);
  });

  app.post(
    `${API_BASE_PATH}${RAZORPAY_WEBHOOK_ROUTE}`,
    { config: { access: 'public', rateLimit: RATE_LIMIT } },
    async (request, reply) => {
      const { razorpay } = app;
      if (!razorpay) throw new AppError('payments_not_configured');

      const rawBody = request.body;
      const signature = headerOf(request, 'x-razorpay-signature');
      if (!Buffer.isBuffer(rawBody) || !razorpay.verifyWebhookSignature(rawBody, signature)) {
        request.log.warn('razorpay webhook: wrong or missing signature');
        throw new AppError('unauthorized', 'The signature is not valid.');
      }
      const eventId = headerOf(request, 'x-razorpay-event-id');
      if (!EVENT_ID.test(eventId)) {
        throw new AppError('validation_failed', 'The x-razorpay-event-id header is missing.');
      }

      const handled = await handleGatewayEvent(
        { db: app.db, log: request.log },
        { eventId, envelope: parseEnvelope(rawBody) },
      );
      if (!handled) return reply.code(500).send(errorBody('internal_error'));
      return reply.code(200).send({ received: true });
    },
  );

  done();
};
