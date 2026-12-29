/**
 * Master admin: subscription payments, the payment quote, the follow-up (due) list and receipts
 * (owner decisions 2026-12-15). Routes, under `/api`, every one `config.access: 'platform'`:
 *
 *   GET  /platform/payments                                  PlatformPaymentListQuery → list
 *   GET  /platform/payments/due                              PlatformDueListQuery → list
 *   GET  /platform/payments/:paymentId/receipt.pdf           the receipt PDF (SUB-MMYY-NNNN.pdf)
 *   GET  /platform/organizations/:id/payments                PlatformPaymentListQuery → list
 *   GET  /platform/organizations/:id/payments/quote          PlatformPaymentQuoteQuery → quote
 *   POST /platform/organizations/:id/payments                SubscriptionPaymentInput → payment
 *   POST /platform/organizations/:id/payments/:paymentId/cancel
 *                                                            SubscriptionPaymentCancelInput → payment
 *
 * How a payment changes the subscription (the API applies these; the screen only shows them):
 * - SUBSCRIPTION pays `months` month(s) for `seats` users. Paid early or during grace it continues
 *   right after `paidUntil` (same renewal day); after grace it starts a new period on the received
 *   date (`renewalPeriod`). The seats apply when the period starts, so a payment for a period that
 *   has NOT started yet (paid early) must keep today's seat count: change the count in the same
 *   period it applies to (more users now → EXTRA_SEATS; fewer users → the renewal recorded once
 *   the new period has started, e.g. on the renewal day or during grace).
 * - EXTRA_SEATS raises the seat count for the rest of the running paid period, charged pro-rata by
 *   days from the received date (`proRataExtraSeats`). `seats` is the NEW total. Refused when no
 *   paid period runs today, or when a later period is already paid (that payment was for the old
 *   count).
 * - Cancel (reason required, no refunds) only the latest payment of its kind in the chain, so the
 *   paid periods never get a hole: `paidUntil`, the renewal day and the seats are then worked out
 *   again from the payments that are still POSTED.
 */
import { z } from 'zod';
import { listResponseSchema, pageQuerySchema } from '../core/list.js';
import {
  subscriptionPaymentInputSchema,
  subscriptionPaymentKindSchema,
  subscriptionPaymentModeSchema,
  subscriptionPaymentSchema,
  subscriptionPaymentStatusSchema,
} from '../billing/subscription.js';
import { subscriptionStatusSchema } from '../billing/subscription-status.js';
import { PLATFORM_BASE_PATH } from './platform-auth.js';

export const PLATFORM_PAYMENT_ROUTES = {
  list: `${PLATFORM_BASE_PATH}/payments`,
  due: `${PLATFORM_BASE_PATH}/payments/due`,
  receipt: `${PLATFORM_BASE_PATH}/payments/:paymentId/receipt.pdf`,
} as const;

/** `:paymentId` of the receipt route. */
export const platformPaymentParamsSchema = z.object({ paymentId: z.uuid() });

/** `:id` (organization) + `:paymentId` of the cancel route. */
export const organizationPaymentParamsSchema = z.object({ id: z.uuid(), paymentId: z.uuid() });

/**
 * Payments list (all organizations, or one organization on `…/organizations/:id/payments`).
 * Search: receipt number, reference, organization name. Without `sort`: newest received first.
 */
export const platformPaymentListQuerySchema = pageQuerySchema([
  'number',
  'receivedOn',
  'amount',
]).extend({
  status: subscriptionPaymentStatusSchema.optional(),
  mode: subscriptionPaymentModeSchema.optional(),
  kind: subscriptionPaymentKindSchema.optional(),
  /** Received on or after (inclusive). */
  dateFrom: z.iso.date().optional(),
  /** Received on or before (inclusive). */
  dateTo: z.iso.date().optional(),
});
export type PlatformPaymentListQuery = z.input<typeof platformPaymentListQuerySchema>;

/** One payment with whose it is. */
export const platformPaymentRowSchema = subscriptionPaymentSchema.extend({
  organization: z.object({ id: z.uuid(), name: z.string() }),
});
export type PlatformPaymentRow = z.infer<typeof platformPaymentRowSchema>;

export const platformPaymentListResponseSchema = listResponseSchema(platformPaymentRowSchema);
export type PlatformPaymentListResponse = z.infer<typeof platformPaymentListResponseSchema>;

/**
 * What a payment should be, for the record-payment form to prefill. Same rules (and the same
 * refusals) as recording it. `receivedOn` defaults to today (India).
 */
export const platformPaymentQuoteQuerySchema = subscriptionPaymentInputSchema
  .pick({ kind: true, seats: true, months: true })
  .extend({ receivedOn: z.iso.date('Enter a valid date.').optional() });
export type PlatformPaymentQuoteQuery = z.input<typeof platformPaymentQuoteQuerySchema>;

export const platformPaymentQuoteSchema = z.object({
  kind: subscriptionPaymentKindSchema,
  /** SUBSCRIPTION: seats paid for the period. EXTRA_SEATS: the new total seat count. */
  seats: z.int().min(1),
  /** SUBSCRIPTION: months paid. EXTRA_SEATS: months of the running period. */
  months: z.int().min(1),
  /** The suggested amount, GST included (2 decimals); the team types what was actually received. */
  amount: z.string(),
  taxableAmount: z.string(),
  gstAmount: z.string(),
  receivedOn: z.iso.date(),
  /** The period the payment would cover (both ends inclusive). */
  periodFrom: z.iso.date(),
  periodTo: z.iso.date(),
  /** Whole rupees per month for `seats`. */
  monthlyPrice: z.int().nonnegative(),
  /** Seats now, before this payment. */
  currentSeats: z.int().min(1),
  /** SUBSCRIPTION: true when it starts a new period (first payment, or paid after grace). */
  startsNewPeriod: z.boolean(),
  /** EXTRA_SEATS only: how the pro-rata amount was worked out. */
  proRata: z
    .object({
      /** Monthly price difference in whole rupees. */
      monthlyDifference: z.int().nonnegative(),
      /** Days charged (received date to period end, both included). */
      days: z.int().min(1),
      /** Days in the whole period. */
      periodDays: z.int().min(1),
    })
    .nullable(),
});
export type PlatformPaymentQuote = z.infer<typeof platformPaymentQuoteSchema>;

/** Statuses that can be on the due list. */
export const dueStatusSchema = z.enum(['trial', 'free', 'active', 'grace']);

/**
 * Whom to follow up: trials and free periods ending in the next 7 days, paid periods ending in the
 * next 7 days and organizations in grace (overdue). Suspended organizations are never listed.
 * Without `sort`: the soonest `dueOn` first.
 */
export const platformDueListQuerySchema = pageQuerySchema(['dueOn', 'name']).extend({
  status: dueStatusSchema.optional(),
});
export type PlatformDueListQuery = z.input<typeof platformDueListQuerySchema>;

/** Days ahead the due list and the dashboard look (today included). */
export const DUE_WINDOW_DAYS = 7;

export const platformDueRowSchema = z.object({
  /** The organization's id. */
  id: z.uuid(),
  name: z.string(),
  status: subscriptionStatusSchema,
  seats: z.int().min(1),
  /** Whole rupees per month for `seats`. */
  monthlyPrice: z.int().nonnegative(),
  /** Last day covered: `trialEndsOn` for a trial or free period, else `paidUntil`. */
  dueOn: z.iso.date(),
  /** Last day of grace; null for a trial or free period (an unpaid period has no grace). */
  graceEndsOn: z.iso.date().nullable(),
  /** The organization's own contact details, to follow up. */
  phone: z.string().nullable(),
  email: z.string().nullable(),
  lastLoginAt: z.iso.datetime({ offset: true }).nullable(),
});
export type PlatformDueRow = z.infer<typeof platformDueRowSchema>;

export const platformDueListResponseSchema = listResponseSchema(platformDueRowSchema);
export type PlatformDueListResponse = z.infer<typeof platformDueListResponseSchema>;
