/**
 * A company's Razorpay subscriptions (auto-renewal), shared by the organization's own screen, the
 * Cipherverse panel and the payment rules.
 *
 * - `endAutoRenewals` is THE way to turn auto-renewal off. Always Razorpay first, then our row: if
 *   we stop in between, the next try (or Razorpay's `subscription.cancelled` webhook) finishes the
 *   job, while the other order could show "off" for a subscription that still charges. It never
 *   shortens access: paid time stays until `paidUntil`.
 * - `assertNoLiveAutoRenewal` keeps the team from changing users or typing a payment while Razorpay
 *   still charges the old price (owner 2026-12-29).
 *
 * Runs on the API's own connection or a platform transaction, never `withTenant`: the tenant role
 * may not write these rows. RLS does not protect these queries, so every one filters by
 * `companyId`, which comes from the session, a platform route or our own row.
 */
import {
  billingIntervalSchema,
  gatewaySubscriptionStatusSchema,
  LIVE_GATEWAY_STATUSES,
  type AutoRenewal,
  type GatewaySubscriptionStatus,
} from '@erp/shared';
import { and, desc, eq, inArray, sql } from 'drizzle-orm';
import type { Db, Tx } from '../../db/client.js';
import { gatewaySubscriptions, type GatewaySubscriptionRow } from '../../db/schema/index.js';
import { AppError } from '../http/app-error.js';
import { callRazorpay } from '../razorpay/call-razorpay.js';
import type { RazorpayClient } from '../razorpay/razorpay-client.js';

type Queryable = Db | Tx;

export const AUTO_RENEWAL_ON =
  'Auto-renewal is on. Turn it off first; access stays until the paid date.';
export const AUTO_RENEWAL_ALREADY_OFF = 'Auto-renewal is already off.';

/** Every state that is not over: Razorpay may still charge, or the customer may still pay. */
const OPEN_STATUSES: GatewaySubscriptionStatus[] = ['CREATED', ...LIVE_GATEWAY_STATUSES, 'HALTED'];
const LIVE: ReadonlySet<string> = new Set(LIVE_GATEWAY_STATUSES);

/** True while Razorpay will still charge by itself. */
export function isLiveSubscription(row: Pick<GatewaySubscriptionRow, 'status'>): boolean {
  return LIVE.has(row.status);
}

/** The company's subscriptions that are not over, newest first. */
export function listOpenSubscriptions(
  q: Queryable,
  companyId: string,
): Promise<GatewaySubscriptionRow[]> {
  return q
    .select()
    .from(gatewaySubscriptions)
    .where(
      and(
        eq(gatewaySubscriptions.companyId, companyId),
        inArray(gatewaySubscriptions.status, OPEN_STATUSES),
      ),
    )
    .orderBy(desc(gatewaySubscriptions.createdAt));
}

/**
 * Refuses while an auto-renewal is live. A write calls it after it took the company's lock
 * (`company_subscriptions` row), in the same transaction.
 */
export async function assertNoLiveAutoRenewal(q: Queryable, companyId: string): Promise<void> {
  const open = await listOpenSubscriptions(q, companyId);
  if (open.some(isLiveSubscription)) throw new AppError('not_allowed', AUTO_RENEWAL_ON);
}

/** The live auto-renewal, else the last failed one. A checkout nobody paid is not shown. */
export function shownAutoRenewal(open: readonly GatewaySubscriptionRow[]): AutoRenewal | null {
  const row = open.find(isLiveSubscription) ?? open.find((one) => one.status === 'HALTED');
  if (!row) return null;
  return {
    status: gatewaySubscriptionStatusSchema.parse(row.status),
    interval: billingIntervalSchema.parse(row.interval),
    seats: row.seats,
    totalAmount: row.totalAmount,
    startsOn: row.startsOn,
  };
}

/** Writes the audit row of one ended subscription, inside the transaction that ended it. */
export type EndAudit = (tx: Tx, row: GatewaySubscriptionRow) => Promise<void>;

/** Marks one subscription cancelled here, with its audit row; nothing when it was over already. */
export async function saveSubscriptionEnded(
  db: Db,
  row: GatewaySubscriptionRow,
  audit: EndAudit,
): Promise<void> {
  await db.transaction(async (tx) => {
    const updated = await tx
      .update(gatewaySubscriptions)
      .set({ status: 'CANCELLED', cancelledAt: sql`now()`, updatedAt: sql`now()` })
      .where(
        and(
          eq(gatewaySubscriptions.id, row.id),
          eq(gatewaySubscriptions.companyId, row.companyId),
          inArray(gatewaySubscriptions.status, OPEN_STATUSES),
        ),
      )
      .returning({ id: gatewaySubscriptions.id });
    if (updated.length > 0) await audit(tx, row);
  });
}

/** Ends every open subscription of the company, at Razorpay and here. Returns how many. */
export async function endAutoRenewals(
  ctx: { db: Db; razorpay: RazorpayClient },
  companyId: string,
  audit: EndAudit,
): Promise<number> {
  const open = await listOpenSubscriptions(ctx.db, companyId);
  for (const row of open) {
    await callRazorpay(() => ctx.razorpay.cancelSubscription(row.gatewaySubscriptionId));
    await saveSubscriptionEnded(ctx.db, row, audit);
  }
  return open.length;
}
