/**
 * Online subscription payment through Razorpay, and the billing emails (owner 2026-12-29, ERP
 * subscription flow). Written only by platform-side code on the API's own connection, always with
 * the session's company id or the company id stored on our own row, never one from a request body
 * or a webhook payload.
 *
 * - `company_billing_details`: who the GST invoice is made out to; one row per company.
 * - `gateway_plans`: Razorpay plans we created, reused by price. `key_id` keeps test and live apart.
 * - `gateway_subscriptions`: each Razorpay subscription (auto-renewal) a company started.
 * - `gateway_events`: every signed webhook, stored once by Razorpay's event id (idempotency) with
 *   its result, so a failed one can be retried and looked at.
 * - `billing_emails`: outbox of trial reminders, GST invoices and failed-payment notices. The unique
 *   key makes each email go out once however often the job runs.
 *
 * Tenant role: SELECT of its own rows on the first and third table (RLS); nothing on the others.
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
  text,
  uniqueIndex,
  uuid,
} from 'drizzle-orm/pg-core';
import { user } from './auth.js';
import { auditTimestamps, idColumn, timestamptz } from './columns.js';
import { companies } from './companies.js';

export const companyBillingDetails = pgTable('company_billing_details', {
  companyId: uuid('company_id')
    .primaryKey()
    .references(() => companies.id),
  name: text('name').notNull(),
  email: text('email').notNull(),
  gstin: text('gstin'),
  address: text('address').notNull(),
  city: text('city').notNull(),
  stateCode: text('state_code').notNull(),
  pincode: text('pincode').notNull(),
  updatedBy: uuid('updated_by').references(() => user.id),
  ...auditTimestamps(),
});

export const gatewayPlans = pgTable(
  'gateway_plans',
  {
    id: idColumn(),
    keyId: text('key_id').notNull(),
    /** MONTHLY / YEARLY. */
    interval: text('interval').notNull(),
    /** GST included. */
    amountPaise: integer('amount_paise').notNull(),
    /** Razorpay's `plan_…`. */
    gatewayPlanId: text('gateway_plan_id').notNull(),
    ...auditTimestamps(),
  },
  (t) => [
    uniqueIndex('gateway_plans_price_uq').on(t.keyId, t.interval, t.amountPaise),
    check('gateway_plans_interval_ck', sql`${t.interval} in ('MONTHLY', 'YEARLY')`),
    check('gateway_plans_amount_ck', sql`${t.amountPaise} > 0`),
  ],
);

export const gatewaySubscriptions = pgTable(
  'gateway_subscriptions',
  {
    id: idColumn(),
    companyId: uuid('company_id')
      .notNull()
      .references(() => companies.id),
    /** Razorpay's `sub_…`. */
    gatewaySubscriptionId: text('gateway_subscription_id').notNull(),
    interval: text('interval').notNull(),
    seats: integer('seats').notNull(),
    /** What each cycle charges, GST included. */
    totalAmount: numeric('total_amount', { precision: 15, scale: 2 }).notNull(),
    /** Shared `GatewaySubscriptionStatus`. */
    status: text('status').notNull().default('CREATED'),
    /** First charge date when paid time was left at checkout; null = charged at once. */
    startsOn: date('starts_on'),
    createdBy: uuid('created_by').references(() => user.id),
    cancelledAt: timestamptz('cancelled_at'),
    ...auditTimestamps(),
  },
  (t) => [
    uniqueIndex('gateway_subscriptions_gateway_uq').on(t.gatewaySubscriptionId),
    index('gateway_subscriptions_company_idx').on(t.companyId, t.createdAt.desc()),
    check('gateway_subscriptions_interval_ck', sql`${t.interval} in ('MONTHLY', 'YEARLY')`),
    check('gateway_subscriptions_seats_ck', sql`${t.seats} >= 1`),
    check('gateway_subscriptions_amount_ck', sql`${t.totalAmount} > 0`),
    check(
      'gateway_subscriptions_status_ck',
      sql`${t.status} in ('CREATED', 'AUTHENTICATED', 'ACTIVE', 'PENDING', 'HALTED', 'CANCELLED', 'COMPLETED')`,
    ),
  ],
);
export type GatewaySubscriptionRow = typeof gatewaySubscriptions.$inferSelect;

export const gatewayEvents = pgTable(
  'gateway_events',
  {
    /** Razorpay's `x-razorpay-event-id`. */
    eventId: text('event_id').primaryKey(),
    type: text('type').notNull(),
    payload: jsonb('payload').notNull(),
    /** RECEIVED → PROCESSED / IGNORED / FAILED (FAILED is processed again on the next delivery). */
    status: text('status').notNull().default('RECEIVED'),
    attempts: integer('attempts').notNull().default(0),
    error: text('error'),
    processedAt: timestamptz('processed_at'),
    ...auditTimestamps(),
  },
  (t) => [
    index('gateway_events_status_idx').on(t.status, t.createdAt),
    check(
      'gateway_events_status_ck',
      sql`${t.status} in ('RECEIVED', 'PROCESSED', 'IGNORED', 'FAILED')`,
    ),
  ],
);

export const BILLING_EMAIL_KINDS = [
  'TRIAL_DAY_7',
  'TRIAL_DAY_11',
  'TRIAL_DAY_13',
  'GST_INVOICE',
  'PAYMENT_FAILED',
] as const;
export type BillingEmailKind = (typeof BILLING_EMAIL_KINDS)[number];

export const billingEmails = pgTable(
  'billing_emails',
  {
    id: idColumn(),
    companyId: uuid('company_id')
      .notNull()
      .references(() => companies.id),
    kind: text('kind', { enum: BILLING_EMAIL_KINDS }).notNull(),
    /**
     * What the email is about, so it goes out once: the trial end date (TRIAL_*), the payment id
     * (GST_INVOICE), or the Razorpay event id (PAYMENT_FAILED).
     */
    reference: text('reference').notNull(),
    toEmail: text('to_email').notNull(),
    /** PENDING (to send, or to try again) / SENT / FAILED (given up). */
    status: text('status').notNull().default('PENDING'),
    attempts: integer('attempts').notNull().default(0),
    nextAttemptAt: timestamptz('next_attempt_at').notNull().defaultNow(),
    lastError: text('last_error'),
    sentAt: timestamptz('sent_at'),
    ...auditTimestamps(),
  },
  (t) => [
    uniqueIndex('billing_emails_once_uq').on(t.companyId, t.kind, t.reference),
    index('billing_emails_due_idx').on(t.status, t.nextAttemptAt),
    check(
      'billing_emails_kind_ck',
      sql`${t.kind} in ('TRIAL_DAY_7', 'TRIAL_DAY_11', 'TRIAL_DAY_13', 'GST_INVOICE', 'PAYMENT_FAILED')`,
    ),
    check('billing_emails_status_ck', sql`${t.status} in ('PENDING', 'SENT', 'FAILED')`),
  ],
);
export type BillingEmailRow = typeof billingEmails.$inferSelect;
