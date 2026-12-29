/**
 * Queries of the online subscription payment. They run on the API's own connection, NOT in
 * `withTenant`: the tenant role may only read these tables (migration 0069), so no company request
 * can write its own billing by another way. Row-Level Security therefore does not protect these
 * queries: every one that touches company data MUST filter by `companyId`, which callers take from
 * the session only.
 */
import {
  type BillingDetailsValues,
  type BillingInterval,
  type GatewaySubscriptionStatus,
} from '@erp/shared';
import { and, eq, inArray, sql } from 'drizzle-orm';
import type { Db, Tx } from '../../../db/client.js';
import {
  companyBillingDetails,
  gatewayPlans,
  gatewaySubscriptions,
  subscriptionPayments,
  type GatewaySubscriptionRow,
} from '../../../db/schema/index.js';

type Queryable = Db | Tx;

export type BillingDetailsRow = typeof companyBillingDetails.$inferSelect;

export async function findBillingDetails(
  q: Queryable,
  companyId: string,
  options: { forUpdate?: boolean } = {},
): Promise<BillingDetailsRow | undefined> {
  const query = q
    .select()
    .from(companyBillingDetails)
    .where(eq(companyBillingDetails.companyId, companyId));
  const [row] = await (options.forUpdate ? query.for('update') : query);
  return row;
}

export async function upsertBillingDetails(
  tx: Tx,
  companyId: string,
  userId: string,
  details: BillingDetailsValues,
): Promise<void> {
  const values = { ...details, updatedBy: userId };
  await tx
    .insert(companyBillingDetails)
    .values({ companyId, ...values })
    .onConflictDoUpdate({
      target: companyBillingDetails.companyId,
      set: { ...values, updatedAt: sql`now()` },
    });
}

export async function findCompanySubscription(
  q: Queryable,
  companyId: string,
  gatewaySubscriptionId: string,
): Promise<GatewaySubscriptionRow | undefined> {
  const [row] = await q
    .select()
    .from(gatewaySubscriptions)
    .where(
      and(
        eq(gatewaySubscriptions.companyId, companyId),
        eq(gatewaySubscriptions.gatewaySubscriptionId, gatewaySubscriptionId),
      ),
    );
  return row;
}

export interface NewGatewaySubscription {
  companyId: string;
  gatewaySubscriptionId: string;
  interval: BillingInterval;
  seats: number;
  totalAmount: string;
  startsOn: string | null;
  createdBy: string;
}

export async function insertSubscription(tx: Tx, values: NewGatewaySubscription): Promise<string> {
  const [row] = await tx
    .insert(gatewaySubscriptions)
    .values(values)
    .returning({ id: gatewaySubscriptions.id });
  if (!row) throw new Error('gateway_subscriptions insert returned no row');
  return row.id;
}

/**
 * Moves a subscription from the state the caller read to `status`. Does nothing when it changed
 * meanwhile (a webhook was faster): the newer state is kept.
 */
export async function changeSubscriptionStatus(
  q: Queryable,
  row: GatewaySubscriptionRow,
  status: GatewaySubscriptionStatus,
): Promise<void> {
  await q
    .update(gatewaySubscriptions)
    .set({ status, updatedAt: sql`now()` })
    .where(
      and(
        eq(gatewaySubscriptions.id, row.id),
        eq(gatewaySubscriptions.companyId, row.companyId),
        eq(gatewaySubscriptions.status, row.status),
      ),
    );
}

/** Which of these Razorpay payments (`pay_…`) the webhook has recorded for this company. */
export async function findRecordedPaymentIds(
  q: Queryable,
  companyId: string,
  gatewayPaymentIds: string[],
): Promise<Set<string | null>> {
  const rows = await q
    .select({ gatewayPaymentId: subscriptionPayments.gatewayPaymentId })
    .from(subscriptionPayments)
    .where(
      and(
        eq(subscriptionPayments.companyId, companyId),
        inArray(subscriptionPayments.gatewayPaymentId, gatewayPaymentIds),
      ),
    );
  return new Set(rows.map((row) => row.gatewayPaymentId));
}

/** One price of one Razorpay account (`keyId` keeps test and live apart). Not company data. */
export interface PlanKey {
  keyId: string;
  interval: BillingInterval;
  amountPaise: number;
}

export async function findGatewayPlanId(q: Queryable, key: PlanKey): Promise<string | undefined> {
  const [row] = await q
    .select({ gatewayPlanId: gatewayPlans.gatewayPlanId })
    .from(gatewayPlans)
    .where(
      and(
        eq(gatewayPlans.keyId, key.keyId),
        eq(gatewayPlans.interval, key.interval),
        eq(gatewayPlans.amountPaise, key.amountPaise),
      ),
    );
  return row?.gatewayPlanId;
}

/** Keeps the first plan saved for a price; a second one is dropped. */
export async function insertGatewayPlan(
  q: Queryable,
  key: PlanKey,
  gatewayPlanId: string,
): Promise<void> {
  await q
    .insert(gatewayPlans)
    .values({ ...key, gatewayPlanId })
    .onConflictDoNothing();
}
