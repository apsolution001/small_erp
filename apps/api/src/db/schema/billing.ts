/**
 * Subscription billing of organizations (owner decision 2026-12-15, SecondBrain
 * `projects/SmallERP/decisions/2026-12-15-master-admin-billing`). Written ONLY by platform code
 * (sign-up creates the trial row; the Cipherverse team records payments, suspends, changes seats).
 *
 * - `company_subscriptions`: ONE row per company (created with the company at sign-up, or by the
 *   team's "Create organization" with a FREE period, owner 2026-12-16). It stores
 *   facts (dates, trial kind, seats, the suspension flag); the status trial / free / active /
 *   grace / expired is
 *   DERIVED from them by `subscriptionStatus()` in `@erp/shared` and never stored, so it can never
 *   go stale. `suspended` is the one stored status (set by hand).
 * - `subscription_payments`: every payment received, numbered `SUB-MMYY-NNNN` from a platform
 *   series. Cancel-only: a trigger refuses DELETE and any UPDATE other than POSTED → CANCELLED
 *   (migration 0035). `source` says who filled the row; `MANUAL` (a platform user typed
 *   it) or `RAZORPAY` (the webhook, billing-gateway.ts). Every payment since 2026-12-29 carries its
 *   GST split and the invoice parties.
 *
 * Invariants the payment service (wave 2) must keep, in the transaction that posts / cancels:
 * - `paid_until` = the latest `period_to` of the company's POSTED `SUBSCRIPTION` payments (null when
 *   there is none). Recompute it from the payments on cancel; never just subtract.
 * - `billing_anchor_day` = the day of month of the first paid period's `period_from` (each
 *   organization renews on its own date). Set together with `paid_until` (both null or both set).
 * - `seats` = the seats paid for the current period (+ extra seats bought mid-period).
 *
 * Tenant access: the tenant role may only SELECT its own company's rows (RLS policy + grants,
 * migration 0035), so the organization's Settings → Subscription screen can read them inside
 * `withTenant`. RLS is ENABLED but not FORCED here on purpose: platform code reads every company's
 * row as the table owner.
 */
import { sql } from 'drizzle-orm';
import {
  check,
  date,
  index,
  integer,
  jsonb,
  numeric,
  pgTable,
  smallint,
  text,
  uniqueIndex,
  uuid,
} from 'drizzle-orm/pg-core';
import { auditTimestamps, idColumn, timestamptz } from './columns.js';
import { companies } from './companies.js';
import { gatewaySubscriptions } from './billing-gateway.js';
import { platformUsers } from './platform.js';

export const companySubscriptions = pgTable(
  'company_subscriptions',
  {
    companyId: uuid('company_id')
      .primaryKey()
      .references(() => companies.id),
    /**
     * Last day of the unpaid period (inclusive, India date): the 14-day sign-up trial, or the free
     * period the team gave an organization it created from the panel (`trialKind` FREE).
     */
    trialEndsOn: date('trial_ends_on').notNull(),
    /**
     * What the unpaid period is (owner 2026-12-16): TRIAL = the self sign-up trial (1 user, 14 days);
     * FREE = an organization the Cipherverse team created from the panel (free test / early customer)
     * with its own end date and seats. It decides the derived status of the running period
     * (TRIAL → `trial`, FREE → `free`, owner 2026-12-16); both behave the same way (full access
     * until `trialEndsOn`, then `expired`: read-only at once, no grace) and follow the same
     * first-payment rule. FREE also changes what the team may do (seats without a payment).
     */
    trialKind: text('trial_kind').notNull().default('TRIAL'),
    /** Last paid day (inclusive). Null = never paid. */
    paidUntil: date('paid_until'),
    /** Day of month (1–31) the organization's periods start; null until the first payment. */
    billingAnchorDay: smallint('billing_anchor_day'),
    /** Active users allowed now (trial: 1). */
    seats: integer('seats').notNull().default(1),
    /** Set by hand by the team: nobody in the organization can log in. */
    suspendedAt: timestamptz('suspended_at'),
    suspendedReason: text('suspended_reason'),
    suspendedBy: uuid('suspended_by').references(() => platformUsers.id),
    ...auditTimestamps(),
  },
  (t) => [
    check('company_subscriptions_seats_ck', sql`${t.seats} >= 1`),
    check('company_subscriptions_trial_kind_ck', sql`${t.trialKind} in ('TRIAL', 'FREE')`),
    check(
      'company_subscriptions_anchor_ck',
      sql`${t.billingAnchorDay} is null or ${t.billingAnchorDay} between 1 and 31`,
    ),
    check(
      'company_subscriptions_paid_anchor_ck',
      sql`(${t.paidUntil} is null) = (${t.billingAnchorDay} is null)`,
    ),
    check(
      'company_subscriptions_suspended_ck',
      sql`(${t.suspendedAt} is null) = (${t.suspendedReason} is null)`,
    ),
    index('company_subscriptions_paid_until_idx').on(t.paidUntil),
    index('company_subscriptions_trial_ends_idx').on(t.trialEndsOn),
  ],
);

/** One side of a subscription GST invoice, as printed. */
export interface InvoiceParty {
  name: string;
  gstin: string | null;
  address: string | null;
  city: string | null;
  stateCode: string | null;
  pincode: string | null;
  email: string | null;
}
/** Both sides, copied onto the payment so a later change of details never changes an old invoice. */
export interface InvoiceParties {
  seller: InvoiceParty;
  customer: InvoiceParty;
  sacCode: string;
}

export const subscriptionPayments = pgTable(
  'subscription_payments',
  {
    id: idColumn(),
    companyId: uuid('company_id')
      .notNull()
      .references(() => companies.id),
    /** `SUB-MMYY-NNNN` (platform series, month of `received_on`). */
    number: text('number').notNull(),
    /** SUBSCRIPTION (a period) / EXTRA_SEATS (pro-rata seats added mid-period). */
    kind: text('kind').notNull(),
    /** SUBSCRIPTION: seats paid for the period. EXTRA_SEATS: the new total seat count. */
    seats: integer('seats').notNull(),
    periodFrom: date('period_from').notNull(),
    periodTo: date('period_to').notNull(),
    /** Money received, GST included. */
    amount: numeric('amount', { precision: 15, scale: 2 }).notNull(),
    /** GST split of `amount`; all null on payments from before GST (2026-12-29). */
    gstRate: numeric('gst_rate', { precision: 5, scale: 2 }),
    taxableAmount: numeric('taxable_amount', { precision: 15, scale: 2 }),
    cgstAmount: numeric('cgst_amount', { precision: 15, scale: 2 }),
    sgstAmount: numeric('sgst_amount', { precision: 15, scale: 2 }),
    igstAmount: numeric('igst_amount', { precision: 15, scale: 2 }),
    invoiceParties: jsonb('invoice_parties').$type<InvoiceParties>(),
    receivedOn: date('received_on').notNull(),
    /** UPI / BANK / CASH / CHEQUE / CARD. */
    mode: text('mode').notNull(),
    /** UPI transaction id, UTR, cheque number … */
    reference: text('reference'),
    note: text('note'),
    /** Who filled the row: MANUAL (a platform user) or RAZORPAY (the signed webhook). */
    source: text('source').notNull().default('MANUAL'),
    /** Razorpay's `pay_…`; unique, so one charge is never recorded twice. */
    gatewayPaymentId: text('gateway_payment_id'),
    gatewaySubscriptionId: uuid('gateway_subscription_id').references(
      () => gatewaySubscriptions.id,
    ),
    status: text('status').notNull().default('POSTED'),
    cancelledAt: timestamptz('cancelled_at'),
    cancelledBy: uuid('cancelled_by').references(() => platformUsers.id),
    cancelReason: text('cancel_reason'),
    createdBy: uuid('created_by').references(() => platformUsers.id),
    ...auditTimestamps(),
  },
  (t) => [
    uniqueIndex('subscription_payments_number_uq').on(t.number),
    uniqueIndex('subscription_payments_gateway_payment_uq').on(t.gatewayPaymentId),
    check(
      'subscription_payments_gateway_ck',
      sql`(${t.source} = 'RAZORPAY') = (${t.gatewayPaymentId} is not null)`,
    ),
    check(
      'subscription_payments_gst_ck',
      sql`num_nulls(${t.gstRate}, ${t.taxableAmount}, ${t.cgstAmount}, ${t.sgstAmount}, ${t.igstAmount}, ${t.invoiceParties}) in (0, 6)`,
    ),
    check(
      'subscription_payments_gst_total_ck',
      sql`${t.taxableAmount} is null or ${t.taxableAmount} + ${t.cgstAmount} + ${t.sgstAmount} + ${t.igstAmount} = ${t.amount}`,
    ),
    index('subscription_payments_company_idx').on(t.companyId, t.receivedOn.desc()),
    index('subscription_payments_received_idx').on(t.receivedOn),
    index('subscription_payments_number_trgm_idx').using('gin', t.number.op('gin_trgm_ops')),
    index('subscription_payments_reference_trgm_idx').using('gin', t.reference.op('gin_trgm_ops')),
    check('subscription_payments_kind_ck', sql`${t.kind} in ('SUBSCRIPTION', 'EXTRA_SEATS')`),
    check(
      'subscription_payments_mode_ck',
      sql`${t.mode} in ('UPI', 'BANK', 'CASH', 'CHEQUE', 'CARD')`,
    ),
    check('subscription_payments_source_ck', sql`${t.source} in ('MANUAL', 'RAZORPAY')`),
    check('subscription_payments_status_ck', sql`${t.status} in ('POSTED', 'CANCELLED')`),
    check('subscription_payments_seats_ck', sql`${t.seats} >= 1`),
    check('subscription_payments_amount_ck', sql`${t.amount} > 0`),
    check('subscription_payments_period_ck', sql`${t.periodTo} >= ${t.periodFrom}`),
    check(
      'subscription_payments_number_ck',
      sql`${t.number} ~ '^SUB-(0[1-9]|1[0-2])[0-9]{2}-[0-9]{4}$'`,
    ),
    check(
      'subscription_payments_manual_creator_ck',
      sql`${t.source} <> 'MANUAL' or ${t.createdBy} is not null`,
    ),
    check(
      'subscription_payments_cancel_ck',
      sql`(${t.status} = 'CANCELLED') = (${t.cancelledAt} is not null and ${t.cancelReason} is not null)`,
    ),
  ],
);
