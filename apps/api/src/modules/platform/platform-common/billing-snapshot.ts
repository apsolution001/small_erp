/**
 * An organization's billing as every platform write needs it: the subscription row (locked for a
 * write), its stored facts and its POSTED payments, plus the one statement that writes the facts
 * back. Used by payments (record / cancel) and organizations (suspend, seats), so the lock order is
 * the same everywhere: the `company_subscriptions` row first, then the payments.
 *
 * Runs on the API's own connection or a platform transaction (never `withTenant`): the tenant role
 * may only read these tables.
 */
import { subscriptionPaymentKindSchema } from '@erp/shared';
import { and, eq } from 'drizzle-orm';
import {
  loadSubscriptionState,
  type SubscriptionState,
} from '../../../core/billing/company-subscription.js';
import { AppError } from '../../../core/http/app-error.js';
import type { Db, Tx } from '../../../db/client.js';
import { companies, companySubscriptions, subscriptionPayments } from '../../../db/schema/index.js';
import type { BillingFacts, PostedPayment } from './payment-plan.js';

type Queryable = Db | Tx;

export const ORGANIZATION_NOT_FOUND = 'This organization was not found.';

/** True when the organization exists. */
export async function organizationExists(q: Queryable, companyId: string): Promise<boolean> {
  const [row] = await q
    .select({ id: companies.id })
    .from(companies)
    .where(eq(companies.id, companyId));
  return row !== undefined;
}

/** 404 `not_found` for an unknown organization. */
export async function assertOrganizationExists(q: Queryable, companyId: string): Promise<void> {
  if (!(await organizationExists(q, companyId))) {
    throw new AppError('not_found', ORGANIZATION_NOT_FOUND);
  }
}

/** Every POSTED payment of the organization (a few per year), for the payment rules. */
export async function findPostedPayments(
  q: Queryable,
  companyId: string,
): Promise<PostedPayment[]> {
  const rows = await q
    .select({
      id: subscriptionPayments.id,
      number: subscriptionPayments.number,
      kind: subscriptionPayments.kind,
      seats: subscriptionPayments.seats,
      periodFrom: subscriptionPayments.periodFrom,
      periodTo: subscriptionPayments.periodTo,
      createdAt: subscriptionPayments.createdAt,
    })
    .from(subscriptionPayments)
    .where(
      and(eq(subscriptionPayments.companyId, companyId), eq(subscriptionPayments.status, 'POSTED')),
    );
  return rows.map((row) => ({ ...row, kind: subscriptionPaymentKindSchema.parse(row.kind) }));
}

export interface BillingSnapshot {
  state: SubscriptionState;
  facts: BillingFacts;
  posted: PostedPayment[];
}

/**
 * The organization's subscription and POSTED payments at `now`. `lock` takes the row lock first
 * (every write), so two team members saving for one organization queue instead of racing.
 * 404 for an unknown organization.
 */
export async function loadBillingSnapshot(
  q: Queryable,
  now: Date,
  companyId: string,
  lock: boolean,
): Promise<BillingSnapshot> {
  await assertOrganizationExists(q, companyId);
  const state = await loadSubscriptionState(q, companyId, now, { forUpdate: lock });
  // Read after the lock, so the payments cannot change under the rules.
  const posted = await findPostedPayments(q, companyId);
  const { paidUntil, billingAnchorDay, seats } = state.facts;
  return { state, facts: { paidUntil, billingAnchorDay, seats }, posted };
}

/** Writes the facts a payment / cancel / seat change worked out (the row is already locked). */
export async function updateBillingFacts(
  tx: Tx,
  companyId: string,
  facts: BillingFacts,
): Promise<void> {
  await tx
    .update(companySubscriptions)
    .set({
      paidUntil: facts.paidUntil,
      billingAnchorDay: facts.billingAnchorDay,
      seats: facts.seats,
    })
    .where(eq(companySubscriptions.companyId, companyId));
}
