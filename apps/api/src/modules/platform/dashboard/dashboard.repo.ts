/**
 * Dashboard figures over every organization, in three small aggregate queries on the owner
 * connection (`company_subscriptions`, `subscription_payments`): no organization records are read.
 * Statuses come from the shared rule as SQL (platform-common/subscription-status-sql.ts); the
 * follow-up windows from due/due-window.ts, so the counts match the due list.
 */
import type { SubscriptionStatus } from '@erp/shared';
import { and, count, eq, gte, lte, or, sql } from 'drizzle-orm';
import type { Db } from '../../../db/client.js';
import { companySubscriptions, subscriptionPayments } from '../../../db/schema/index.js';
import { statusCase, type StatusDay } from '../platform-common/subscription-status-sql.js';
import { dueCondition } from '../due/due-window.js';

export interface StatusCountRow {
  status: SubscriptionStatus;
  organizations: number;
  seats: number;
}

/** Organizations and their seats per derived status. */
export function countByStatus(db: Db, day: StatusDay): Promise<StatusCountRow[]> {
  return (
    db
      .select({
        status: statusCase(day),
        organizations: count(),
        seats: sql<number>`coalesce(sum(${companySubscriptions.seats}), 0)::int`,
      })
      .from(companySubscriptions)
      // By position: the CASE carries parameters, so repeating it would not match the SELECT's.
      .groupBy(sql`1`)
  );
}

/** POSTED payments received from `from` to `to` (both inclusive): sum and count. */
export async function receivedBetween(
  db: Db,
  from: string,
  to: string,
): Promise<{ amount: string; payments: number }> {
  const [row] = await db
    .select({
      amount: sql<string>`coalesce(sum(${subscriptionPayments.amount}), 0)::numeric(15, 2)::text`,
      payments: count(),
    })
    .from(subscriptionPayments)
    .where(
      and(
        eq(subscriptionPayments.status, 'POSTED'),
        gte(subscriptionPayments.receivedOn, from),
        lte(subscriptionPayments.receivedOn, to),
      ),
    );
  return { amount: row?.amount ?? '0.00', payments: row?.payments ?? 0 };
}

/**
 * Paid periods ending in the window or in grace, sign-up trials ending in the window, and free
 * periods ending in the window.
 */
export async function countDue(
  db: Db,
  day: StatusDay,
): Promise<{ payments: number; trials: number; free: number }> {
  const paymentsDue = or(dueCondition(day, 'active'), dueCondition(day, 'grace'));
  const [row] = await db
    .select({
      payments: sql<number>`(count(*) filter (where ${paymentsDue}))::int`,
      trials: sql<number>`(count(*) filter (where ${dueCondition(day, 'trial')}))::int`,
      free: sql<number>`(count(*) filter (where ${dueCondition(day, 'free')}))::int`,
    })
    .from(companySubscriptions);
  return { payments: row?.payments ?? 0, trials: row?.trials ?? 0, free: row?.free ?? 0 };
}
