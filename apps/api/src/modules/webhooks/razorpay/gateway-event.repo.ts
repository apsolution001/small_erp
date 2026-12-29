/**
 * Queries of the Razorpay webhook. A webhook has no session: the company always comes from OUR
 * `gateway_subscriptions` row, found by Razorpay's subscription id, never from the payload.
 */
import type { GatewaySubscriptionStatus } from '@erp/shared';
import { and, asc, eq, gt, inArray, lte, ne, notExists, sql } from 'drizzle-orm';
import type { Db, Tx } from '../../../db/client.js';
import {
  billingEmails,
  gatewayEvents,
  gatewaySubscriptions,
  subscriptionPayments,
  type GatewaySubscriptionRow,
} from '../../../db/schema/index.js';

type EventRow = typeof gatewayEvents.$inferSelect;

/** Stores a new event; a repeated delivery changes nothing. */
export async function storeEvent(
  db: Db,
  event: { eventId: string; type: string; payload: unknown },
): Promise<void> {
  await db.insert(gatewayEvents).values(event).onConflictDoNothing();
}

/** An event younger than this may still be in work, or Razorpay is about to deliver it again. */
const RETRY_AFTER_MS = 5 * 60_000;
const RETRY_BATCH = 200;

export type EventToRetry = Pick<
  EventRow,
  'eventId' | 'type' | 'payload' | 'attempts' | 'createdAt'
>;

/**
 * Unfinished events whose wait is over, oldest first. The wait since the last try is 5 minutes ×
 * 3 for every try made, one day at most (15 min, 45 min, 2¼ h, 6¾ h, 20 h, 24 h …).
 */
export function findEventsToRetry(db: Db, now: Date): Promise<EventToRetry[]> {
  const { eventId, type, payload, attempts, createdAt, updatedAt, status } = gatewayEvents;
  const wait = sql`least(1440, 5 * power(3, least(${attempts}, 6))) * interval '1 minute'`;
  return db
    .select({ eventId, type, payload, attempts, createdAt })
    .from(gatewayEvents)
    .where(
      and(
        inArray(status, ['RECEIVED', 'FAILED']),
        lte(createdAt, new Date(now.getTime() - RETRY_AFTER_MS)),
        sql`${updatedAt} + ${wait} <= ${now.toISOString()}::timestamptz`,
      ),
    )
    .orderBy(asc(createdAt), asc(eventId))
    .limit(RETRY_BATCH);
}

/** The event, locked: two deliveries of the same event queue here. */
export async function lockEvent(tx: Tx, eventId: string): Promise<EventRow> {
  const [row] = await tx
    .select()
    .from(gatewayEvents)
    .where(eq(gatewayEvents.eventId, eventId))
    .for('update');
  if (!row) throw new Error('The stored gateway event is missing');
  return row;
}

export async function finishEvent(
  tx: Tx,
  eventId: string,
  status: 'PROCESSED' | 'IGNORED',
): Promise<void> {
  await tx
    .update(gatewayEvents)
    .set({
      status,
      attempts: sql`${gatewayEvents.attempts} + 1`,
      error: null,
      processedAt: sql`now()`,
      updatedAt: sql`now()`,
    })
    .where(eq(gatewayEvents.eventId, eventId));
}

/** Notes a failed try, unless another delivery of the same event has succeeded meanwhile. */
export async function failEvent(db: Db, eventId: string, error: string): Promise<void> {
  await db
    .update(gatewayEvents)
    .set({
      status: 'FAILED',
      attempts: sql`${gatewayEvents.attempts} + 1`,
      error,
      updatedAt: sql`now()`,
    })
    .where(
      and(
        eq(gatewayEvents.eventId, eventId),
        inArray(gatewayEvents.status, ['RECEIVED', 'FAILED']),
      ),
    );
}

/** Our subscription row, locked until the event is applied. */
export async function lockSubscription(
  tx: Tx,
  gatewaySubscriptionId: string,
): Promise<GatewaySubscriptionRow | undefined> {
  const [row] = await tx
    .select()
    .from(gatewaySubscriptions)
    .where(eq(gatewaySubscriptions.gatewaySubscriptionId, gatewaySubscriptionId))
    .for('update');
  return row;
}

export async function setSubscriptionStatus(
  tx: Tx,
  id: string,
  status: GatewaySubscriptionStatus,
): Promise<void> {
  await tx
    .update(gatewaySubscriptions)
    .set({
      status,
      updatedAt: sql`now()`,
      ...(status === 'CANCELLED' ? { cancelledAt: sql`now()` } : {}),
    })
    .where(eq(gatewaySubscriptions.id, id));
}

/**
 * True when an event that happened LATER was already applied to this subscription. Razorpay does
 * not promise the order, and a failed event may be tried again days later: a delayed "pending" must
 * not undo the "charged" that followed it. An event is stored after it happened, so only events
 * stored since then (a day spare for clocks) are searched (gateway_events_status_idx).
 */
export async function hasNewerEvent(
  tx: Tx,
  gatewaySubscriptionId: string,
  event: { eventId: string; happenedAt: number },
): Promise<boolean> {
  const rows = await tx
    .select({ eventId: gatewayEvents.eventId })
    .from(gatewayEvents)
    .where(
      and(
        eq(gatewayEvents.status, 'PROCESSED'),
        sql`${gatewayEvents.createdAt} >= to_timestamp(${event.happenedAt}::bigint) - interval '1 day'`,
        ne(gatewayEvents.eventId, event.eventId),
        sql`${gatewayEvents.payload} #>> '{payload,subscription,entity,id}' = ${gatewaySubscriptionId}`,
        sql`(${gatewayEvents.payload} ->> 'created_at')::bigint > ${event.happenedAt}::bigint`,
      ),
    )
    .limit(1);
  return rows.length > 0;
}

/**
 * True when the customer already got the email about this state in this billing cycle. Razorpay may
 * report the same state after every failed try. A cycle ends with a payment, so an email older than
 * the subscription's latest recorded payment was about an earlier cycle.
 */
export async function isFailureMailed(
  tx: Tx,
  row: GatewaySubscriptionRow,
  type: string,
): Promise<boolean> {
  const paidSince = tx
    .select({ one: sql`1` })
    .from(subscriptionPayments)
    .where(
      and(
        eq(subscriptionPayments.companyId, row.companyId),
        eq(subscriptionPayments.gatewaySubscriptionId, row.id),
        gt(subscriptionPayments.createdAt, billingEmails.createdAt),
      ),
    );
  const rows = await tx
    .select({ id: billingEmails.id })
    .from(billingEmails)
    // The email's reference is the id of the event it is about.
    .innerJoin(gatewayEvents, eq(gatewayEvents.eventId, billingEmails.reference))
    .where(
      and(
        eq(billingEmails.companyId, row.companyId),
        eq(billingEmails.kind, 'PAYMENT_FAILED'),
        eq(gatewayEvents.type, type),
        sql`${gatewayEvents.payload} #>> '{payload,subscription,entity,id}' = ${row.gatewaySubscriptionId}`,
        notExists(paidSince),
      ),
    )
    .limit(1);
  return rows.length > 0;
}
