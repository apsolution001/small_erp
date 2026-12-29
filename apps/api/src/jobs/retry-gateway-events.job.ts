/**
 * Every 15 minutes: works again on stored Razorpay events that failed or were never finished (the
 * API stopped in between). Razorpay itself gives up after 24 hours; this does not, so money that
 * was taken is recorded as soon as the cause is fixed, for example the seller's GST details saved.
 *
 * It uses the webhook's own service, which locks the event and checks it again, so a run beside a
 * delivery or another worker applies an event once. The waits grow with every try (15 minutes, 45
 * minutes … one day). An event still failing after a day is logged as an error each time.
 */
import type { FastifyBaseLogger } from 'fastify';
import type { Db } from '../db/client.js';
import {
  findEventsToRetry,
  type EventToRetry,
} from '../modules/webhooks/razorpay/gateway-event.repo.js';
import { gatewayEnvelopeSchema } from '../modules/webhooks/razorpay/gateway-event.schema.js';
import { handleGatewayEvent } from '../modules/webhooks/razorpay/gateway-event.service.js';

const DAY_MS = 24 * 60 * 60_000;

async function retry(
  context: { db: Db; log: FastifyBaseLogger },
  event: EventToRetry,
  now: Date,
): Promise<boolean> {
  const envelope = gatewayEnvelopeSchema.safeParse(event.payload);
  if (!envelope.success) return false;
  return handleGatewayEvent(context, { eventId: event.eventId, envelope: envelope.data }, now);
}

export async function retryGatewayEvents(
  app: { db: Db; log: FastifyBaseLogger },
  now: Date,
): Promise<void> {
  const context = { db: app.db, log: app.log };
  for (const event of await findEventsToRetry(app.db, now)) {
    const done = await retry(context, event, now);
    if (done || now.getTime() - event.createdAt.getTime() < DAY_MS) continue;
    app.log.error(
      { eventId: event.eventId, type: event.type, attempts: event.attempts + 1 },
      'razorpay event still failing after a day: a payment may be missing',
    );
  }
}
