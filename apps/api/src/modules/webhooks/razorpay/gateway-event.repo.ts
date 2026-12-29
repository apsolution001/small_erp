/**
 * Queries of the Razorpay webhook. A webhook has no session: the company always comes from OUR
 * `gateway_subscriptions` row, found by Razorpay's subscription id, never from the payload.
 */
import type { GatewaySubscriptionStatus } from '@erp/shared';
import { and, eq, inArray, ne, sql } from 'drizzle-orm';
import type { Db, Tx } from '../../../db/client.js';
import {
  gatewayEvents,
  gatewaySubscriptions,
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
 * not promise the order: a delayed "pending" must not undo the "charged" that followed it. It
 * retries a delivery for 24 hours, so looking back 3 days is enough and keeps the search small
 * (gateway_events_status_idx: status, created_at).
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
        sql`${gatewayEvents.createdAt} >= now() - interval '3 days'`,
        ne(gatewayEvents.eventId, event.eventId),
        sql`${gatewayEvents.payload} #>> '{payload,subscription,entity,id}' = ${gatewaySubscriptionId}`,
        sql`(${gatewayEvents.payload} ->> 'created_at')::bigint > ${event.happenedAt}::bigint`,
      ),
    )
    .limit(1);
  return rows.length > 0;
}
