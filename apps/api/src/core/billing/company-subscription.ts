/**
 * Reading (and creating) an organization's subscription: THE seam every other module uses.
 * Owner decisions 2026-12-15 (SecondBrain `projects/SmallERP/decisions/2026-12-15-master-admin-billing`).
 *
 * Design
 * - Stored facts live in `company_subscriptions` (db/schema/billing.ts): trial end, paid until,
 *   billing anchor day, seats, suspension, and `trial_kind` (TRIAL = sign-up trial, FREE = free
 *   period given by the team). The STATUS (trial / free / active / grace / expired / suspended)
 *   is never stored: it is derived by the pure `subscriptionStatus()` in
 *   `@erp/shared` (`packages/shared/src/billing/subscription-status.ts`), and what users may do in
 *   it by `SUBSCRIPTION_ACCESS` (`full` / `read_only` / `none`). Prices: `monthlyPrice()`; periods:
 *   `renewalPeriod()` / `nextPeriod()`; mid-period seats: `proRataExtraSeats()`.
 * - Every company has exactly one row, created with the company at sign-up
 *   (`insertTrialSubscription`, called by core/auth/auth.service.ts) or by the team's "Create
 *   organization" (`insertFreeSubscription`, modules/platform/organizations), and backfilled for
 *   older companies by migration 0035.
 *
 * How to read a company's subscription
 * - `loadSubscriptionState(q, companyId, now)` → facts + status + access. `q` may be a tenant
 *   transaction (`t.tx` inside `withTenant`: RLS lets the tenant role SELECT its own row only) or
 *   the API's own connection / a platform transaction (sees every company).
 * - `toCompanySubscription(state, seatsUsed)` maps it to the shared `CompanySubscription` answer;
 *   `countActiveUsers(q, companyId)` gives `seatsUsed`.
 * - `subscriptionStateOf(row, now)` derives status + access from a row read by a larger query (the
 *   session subject joins the row: core/auth/auth.repo.ts).
 *
 * Enforcement inside the organization app (all built on this file)
 * - Suspended (`access: 'none'`): login refused (core/auth/auth.service.ts) and every non-public
 *   request of an existing session refused (core/permissions/access.plugin.ts), 403
 *   `organization_suspended`.
 * - Expired (`access: 'read_only'`): every write request refused centrally in the access hook, 403
 *   `subscription_read_only`.
 * - Seats: `assertSeatAvailable` (seat-limit.ts) before a user is created or reactivated.
 *
 * Who writes
 * - Only platform code (payments, suspend, seats) and sign-up. The tenant role has SELECT only on
 *   `company_subscriptions` and `subscription_payments` (grants, migration 0035), so no company
 *   request can change its own billing, even through a bug.
 * - The payment service must keep the invariants listed in db/schema/billing.ts (`paid_until` =
 *   latest POSTED SUBSCRIPTION `period_to`, anchor set with it, `seats`) in the same transaction
 *   as the payment row, its `SUB-MMYY-NNNN` number (core/numbering/platform-numbering.service.ts)
 *   and its platform audit row (core/platform/platform-audit.ts). Lock the row first with
 *   `loadSubscriptionState(tx, id, now, { forUpdate: true })`.
 */
import {
  graceEndsOn,
  monthlyPrice,
  organizationTrialKindSchema,
  planName,
  SUBSCRIPTION_ACCESS,
  subscriptionStatus,
  TRIAL_SEATS,
  trialEndsOn,
  type CompanySubscription,
  type OrganizationTrialKind,
  type SubscriptionAccess,
  type SubscriptionStatus,
} from '@erp/shared';
import { and, count, eq } from 'drizzle-orm';
import type { Db, Tx } from '../../db/client.js';
import { companySubscriptions, user } from '../../db/schema/index.js';

type Queryable = Db | Tx;

/** The stored row of `company_subscriptions`. */
export type SubscriptionFactsRow = typeof companySubscriptions.$inferSelect;

export interface SubscriptionState {
  facts: SubscriptionFactsRow;
  /** `facts.trialKind`, checked (`trialKindOf`). */
  trialKind: OrganizationTrialKind;
  status: SubscriptionStatus;
  access: SubscriptionAccess;
}

/**
 * Thrown when a company has no subscription row. Every company gets one at sign-up (and from the
 * 0035 backfill), so this is a data-integrity fault: a logged 500, never a user-facing message.
 */
export class SubscriptionIntegrityError extends Error {
  override readonly name = 'SubscriptionIntegrityError';
}

/**
 * Starts the free trial of a NEW company: TRIAL_DAYS from `signUpDate` (India date, day 1 = sign-up
 * day), TRIAL_SEATS seats. Must run in the sign-up transaction BEFORE it switches to the tenant
 * role (the tenant role cannot insert here).
 */
export async function insertTrialSubscription(
  tx: Tx,
  companyId: string,
  signUpDate: string,
): Promise<void> {
  await tx.insert(companySubscriptions).values({
    companyId,
    trialEndsOn: trialEndsOn(signUpDate),
    seats: TRIAL_SEATS,
  });
}

/**
 * Starts the FREE period of a company the Cipherverse team creates from the panel (owner
 * 2026-12-16): full access for `seats` users until `freeUntil` (inclusive), no payment. It is the
 * same kind of unpaid period as the sign-up trial, stored in the same columns (`trial_ends_on`,
 * `seats`) with `trial_kind` FREE, which makes its derived status `free` instead of `trial`. It
 * behaves like a trial: full access, read-only (`expired`) at once when it ends unpaid, and the
 * first payment starts a paid period on its received date. Same transaction rule as
 * `insertTrialSubscription` (before the tenant switch). The caller has checked `freeUntil` is after
 * today and `seats` is 1..MAX_SEATS.
 */
export async function insertFreeSubscription(
  tx: Tx,
  companyId: string,
  freeUntil: string,
  seats: number,
): Promise<void> {
  await tx.insert(companySubscriptions).values({
    companyId,
    trialEndsOn: freeUntil,
    trialKind: 'FREE',
    seats,
  });
}

/**
 * What the company's unpaid period is: TRIAL (sign-up) or FREE (given by the team). The column is
 * guarded by a CHECK, so anything else is a data-integrity fault (a logged 500).
 */
export function trialKindOf(facts: SubscriptionFactsRow): OrganizationTrialKind {
  const parsed = organizationTrialKindSchema.safeParse(facts.trialKind);
  if (!parsed.success) {
    throw new SubscriptionIntegrityError(
      `Company ${facts.companyId} has an unknown trial kind "${facts.trialKind}"`,
    );
  }
  return parsed.data;
}

/**
 * The company's subscription facts with the status and access at `now`. `forUpdate` locks the row
 * (platform writes: payment, cancel, suspend, seats), so two writers queue instead of racing.
 *
 * @throws SubscriptionIntegrityError when the company has no row.
 */
export async function loadSubscriptionState(
  q: Queryable,
  companyId: string,
  now: Date,
  options: { forUpdate?: boolean } = {},
): Promise<SubscriptionState> {
  const query = q
    .select()
    .from(companySubscriptions)
    .where(eq(companySubscriptions.companyId, companyId));
  const [facts] = await (options.forUpdate ? query.for('update') : query);
  if (!facts) {
    throw new SubscriptionIntegrityError(`Company ${companyId} has no subscription row`);
  }
  return subscriptionStateOf(facts, now);
}

/**
 * Status and access of an already-read row at `now`. Pure. For callers that read the row as part of
 * a larger query (the session subject joins it, core/auth/auth.repo.ts) instead of
 * `loadSubscriptionState`.
 */
export function subscriptionStateOf(facts: SubscriptionFactsRow, now: Date): SubscriptionState {
  const trialKind = trialKindOf(facts);
  const status = subscriptionStatus({
    now,
    trialEndsOn: facts.trialEndsOn,
    trialKind,
    paidUntil: facts.paidUntil,
    suspended: facts.suspendedAt !== null,
  });
  return { facts, trialKind, status, access: SUBSCRIPTION_ACCESS[status] };
}

/** Active users of the company: the users that take a seat (inactive users don't). */
export async function countActiveUsers(q: Queryable, companyId: string): Promise<number> {
  const [row] = await q
    .select({ n: count() })
    .from(user)
    .where(and(eq(user.companyId, companyId), eq(user.isActive, true)));
  return row?.n ?? 0;
}

/** The shared `CompanySubscription` answer for a loaded state. */
export function toCompanySubscription(
  state: SubscriptionState,
  seatsUsed: number,
): CompanySubscription {
  const { facts } = state;
  return {
    status: state.status,
    access: state.access,
    trialEndsOn: facts.trialEndsOn,
    trialKind: state.trialKind,
    paidUntil: facts.paidUntil,
    graceEndsOn: facts.paidUntil === null ? null : graceEndsOn(facts.paidUntil),
    billingAnchorDay: facts.billingAnchorDay,
    seats: facts.seats,
    seatsUsed,
    monthlyPrice: monthlyPrice(facts.seats),
    planName: planName(facts.seats),
    suspendedAt: facts.suspendedAt?.toISOString() ?? null,
    suspendedReason: facts.suspendedReason,
  };
}
