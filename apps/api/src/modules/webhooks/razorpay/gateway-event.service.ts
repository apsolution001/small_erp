/**
 * Applies one signed Razorpay event. This is the ONLY place an online payment is recorded and a
 * subscription activated.
 *
 * - The event is stored first, by Razorpay's event id. PROCESSED / IGNORED ones are never worked on
 *   again; FAILED or RECEIVED ones (a crash in between) are, on Razorpay's next delivery or by the
 *   worker (jobs/retry-gateway-events.job.ts).
 * - Everything an event changes is ONE transaction on the API's own connection (never the tenant
 *   role, which may not write billing tables). Locks are taken in the order event → gateway
 *   subscription → company subscription (`recordGatewayPayment`).
 * - A charge is recorded even when the subscription is cancelled or a newer event was applied: the
 *   money was taken. Only the status and the "payment failed" email depend on the order.
 * - A failure rolls all of it back, notes a safe text on the event and answers 500, so Razorpay
 *   delivers it again (for 24 hours).
 *
 * The signature covers the body, not the event id header, so the same body could come back under a
 * new id. A charge is still recorded once: a payment is unique by Razorpay's payment id.
 */
import {
  BILLING_INTERVAL_MONTHS,
  billingIntervalSchema,
  gatewaySubscriptionStatusSchema,
  indiaToday,
  toPaise,
} from '@erp/shared';
import type { FastifyBaseLogger } from 'fastify';
import { enqueueBillingEmail } from '../../../core/billing/billing-emails.js';
import { loadInvoiceCustomer } from '../../../core/billing/invoice-parties.js';
import { AppError } from '../../../core/http/app-error.js';
import type { Db, Tx } from '../../../db/client.js';
import { pgErrorOf } from '../../../db/pg-errors.js';
import type { BillingEmailKind, GatewaySubscriptionRow } from '../../../db/schema/index.js';
import { recordGatewayPayment } from '../../platform/payments/gateway-payment.js';
import {
  failEvent,
  finishEvent,
  hasNewerEvent,
  isFailureMailed,
  lockEvent,
  lockSubscription,
  setSubscriptionStatus,
  storeEvent,
} from './gateway-event.repo.js';
import {
  CHARGED_EVENT,
  nextStatus,
  paymentModeOf,
  paymentPartSchema,
  statusOfEvent,
  subscriptionPartSchema,
  type GatewayEnvelope,
} from './gateway-event.schema.js';

export interface GatewayEvent {
  eventId: string;
  envelope: GatewayEnvelope;
}

export interface WebhookContext {
  db: Db;
  log: FastifyBaseLogger;
}

/** A payload we refuse to act on. The message holds only ids, amounts and field names. */
class GatewayEventError extends Error {
  override readonly name = 'GatewayEventError';
}

const ERROR_MAX = 500;

/** Text safe to store and log: never a query, its values or a payload. */
function safeErrorText(error: unknown): string {
  if (error instanceof GatewayEventError || error instanceof AppError) {
    return error.message.slice(0, ERROR_MAX);
  }
  const pg = pgErrorOf(error);
  if (pg) return `Database error ${pg.code}${pg.constraint ? ` (${pg.constraint})` : ''}`;
  return `Unexpected error (${error instanceof Error ? error.name : typeof error})`;
}

async function enqueueToCustomer(
  ctx: WebhookContext,
  tx: Tx,
  companyId: string,
  kind: BillingEmailKind,
  reference: string,
): Promise<void> {
  const { email } = await loadInvoiceCustomer(tx, companyId);
  if (email === null) {
    ctx.log.warn({ companyId, kind }, 'billing email skipped: the company has no billing email');
    return;
  }
  await enqueueBillingEmail(tx, { companyId, kind, reference, toEmail: email });
}

/** Records the money of a `subscription.charged` event and queues its GST invoice. */
async function recordCharge(
  ctx: WebhookContext,
  tx: Tx,
  row: GatewaySubscriptionRow,
  envelope: GatewayEnvelope,
  now: Date,
): Promise<void> {
  const parsed = paymentPartSchema.safeParse(envelope);
  if (!parsed.success) {
    const fields = parsed.error.issues.map((issue) => issue.path.join('.')).join(', ');
    throw new GatewayEventError(`The payment in the event is not valid: ${fields}`);
  }
  const payment = parsed.data.payload.payment.entity;
  const expected = toPaise(row.totalAmount);
  if (payment.currency !== 'INR' || BigInt(payment.amount) !== expected) {
    throw new GatewayEventError(
      `Payment ${payment.id} is ${String(payment.amount)} ${payment.currency}, expected ${String(expected)} INR (paise)`,
    );
  }
  const { paymentId } = await recordGatewayPayment(tx, {
    companyId: row.companyId,
    gatewaySubscriptionRowId: row.id,
    gatewayPaymentId: payment.id,
    seats: row.seats,
    months: BILLING_INTERVAL_MONTHS[billingIntervalSchema.parse(row.interval)],
    amount: row.totalAmount,
    receivedOn: indiaToday(new Date(payment.created_at * 1000)),
    mode: paymentModeOf(payment.method),
    now,
  });
  await enqueueToCustomer(ctx, tx, row.companyId, 'GST_INVOICE', paymentId);
}

/** Moves the subscription to the state the event means, unless a later event already did. */
async function applyStatus(
  ctx: WebhookContext,
  tx: Tx,
  row: GatewaySubscriptionRow,
  { eventId, envelope }: GatewayEvent,
): Promise<void> {
  const target = statusOfEvent(envelope.event);
  if (target === undefined) return;
  // The end of a subscription is final, so it counts even when it arrives late.
  const isFinal = target === 'CANCELLED' || target === 'COMPLETED';
  const event = { eventId, happenedAt: envelope.created_at };
  if (!isFinal && (await hasNewerEvent(tx, row.gatewaySubscriptionId, event))) return;

  const current = gatewaySubscriptionStatusSchema.parse(row.status);
  const next = nextStatus(current, target);
  if (next !== current) await setSubscriptionStatus(tx, row.id, next);
  const failed = next === target && (target === 'PENDING' || target === 'HALTED');
  if (failed && !(await isFailureMailed(tx, row, envelope.event))) {
    await enqueueToCustomer(ctx, tx, row.companyId, 'PAYMENT_FAILED', eventId);
  }
}

/** Applies the event. False = nothing to do with us (IGNORED). */
async function applyEvent(
  ctx: WebhookContext,
  tx: Tx,
  event: GatewayEvent,
  now: Date,
): Promise<boolean> {
  const { eventId, envelope } = event;
  if (statusOfEvent(envelope.event) === undefined) return false;
  const parsed = subscriptionPartSchema.safeParse(envelope);
  if (!parsed.success) throw new GatewayEventError('The event has no subscription id');
  const gatewaySubscriptionId = parsed.data.payload.subscription.entity.id;
  const row = await lockSubscription(tx, gatewaySubscriptionId);
  if (!row) {
    ctx.log.warn({ eventId, gatewaySubscriptionId }, 'razorpay webhook: unknown subscription');
    return false;
  }
  if (envelope.event === CHARGED_EVENT) await recordCharge(ctx, tx, row, envelope, now);
  await applyStatus(ctx, tx, row, event);
  return true;
}

/** Stores and applies a signed event. False = it failed and must be delivered again. */
export async function handleGatewayEvent(
  ctx: WebhookContext,
  event: GatewayEvent,
  now: Date = new Date(),
): Promise<boolean> {
  const { eventId, envelope } = event;
  await storeEvent(ctx.db, { eventId, type: envelope.event, payload: envelope });
  try {
    await ctx.db.transaction(async (tx) => {
      const stored = await lockEvent(tx, eventId);
      if (stored.status === 'PROCESSED' || stored.status === 'IGNORED') return;
      const applied = await applyEvent(ctx, tx, event, now);
      await finishEvent(tx, eventId, applied ? 'PROCESSED' : 'IGNORED');
    });
    return true;
  } catch (error) {
    const reason = safeErrorText(error);
    ctx.log.error({ eventId, type: envelope.event, reason }, 'razorpay webhook: event failed');
    await failEvent(ctx.db, eventId, reason);
    return false;
  }
}
