/**
 * Subscription contract: an organization's subscription summary and its payments (owner decisions
 * 2026-12-15). Shared by the master admin (platform) screens and the organization's own
 * Settings → Subscription screen.
 *
 * Payments are entered by hand by the Cipherverse team (UPI / bank / cash / cheque), numbered
 * `SUB-MMYY-NNNN` (platform series, month of the received date), and only ever CANCELLED with a
 * reason, never edited or deleted. No refunds. A payment gateway may later fill the same record.
 *
 * The period a payment covers is NOT typed by the team: the API works it out from the rules in
 * `billing-period.ts` (`renewalPeriod` for SUBSCRIPTION, the current period for EXTRA_SEATS), so
 * every organization renews on its own date. `amount` is typed (prefilled by the screen from
 * `periodPrice` / `proRataExtraSeats`), because the money actually received is what the receipt
 * must show.
 */
import { z } from 'zod';
import { requiredDateSchema } from '../core/documents.js';
import { optionalText } from '../masters/common.js';
import { positiveMoneySchema } from '../accounts/payment.js';
import { MAX_PERIOD_MONTHS } from './billing-period.js';
import { MAX_SEATS } from './pricing.js';
import { companySubscriptionSchema } from './subscription-summary.js';

/** Number prefix of subscription payment receipts (platform series, not set by any company). */
export const SUBSCRIPTION_PAYMENT_PREFIX = 'SUB';

export const SUBSCRIPTION_PAYMENT_KINDS = {
  SUBSCRIPTION: 'Subscription',
  EXTRA_SEATS: 'Extra users',
} as const;
export type SubscriptionPaymentKind = keyof typeof SUBSCRIPTION_PAYMENT_KINDS;
export const subscriptionPaymentKindSchema = z.enum(['SUBSCRIPTION', 'EXTRA_SEATS'], {
  error: 'Choose what the payment is for.',
});

export const SUBSCRIPTION_PAYMENT_MODES = {
  UPI: 'UPI',
  BANK: 'Bank transfer',
  CASH: 'Cash',
  CHEQUE: 'Cheque',
  CARD: 'Card',
} as const;
export type SubscriptionPaymentMode = keyof typeof SUBSCRIPTION_PAYMENT_MODES;
export const subscriptionPaymentModeSchema = z.enum(['UPI', 'BANK', 'CASH', 'CHEQUE', 'CARD'], {
  error: 'Choose how it was paid.',
});
/** The modes the team can type; CARD only comes from Razorpay. */
export const manualPaymentModeSchema = subscriptionPaymentModeSchema.exclude(['CARD'], {
  error: 'Choose how it was paid.',
});

export const SUBSCRIPTION_PAYMENT_STATUSES = { POSTED: 'Posted', CANCELLED: 'Cancelled' } as const;
export type SubscriptionPaymentStatus = keyof typeof SUBSCRIPTION_PAYMENT_STATUSES;
export const subscriptionPaymentStatusSchema = z.enum(['POSTED', 'CANCELLED']);

/** Who filled the record: the team (MANUAL) or the Razorpay webhook (RAZORPAY). */
export const SUBSCRIPTION_PAYMENT_SOURCES = { MANUAL: 'By hand', RAZORPAY: 'Razorpay' } as const;
export const subscriptionPaymentSourceSchema = z.enum(['MANUAL', 'RAZORPAY']);

export const seatsSchema = z.coerce
  .number({ error: 'Enter the number of users.' })
  .int('Enter a whole number of users.')
  .min(1, 'At least 1 user.')
  .max(MAX_SEATS, `At most ${String(MAX_SEATS)} users.`);

/**
 * Record a payment for one organization (the organization is in the route path, never the body).
 * - SUBSCRIPTION: `seats` paid for `months` month(s) (1 = monthly, 12 = yearly).
 * - EXTRA_SEATS: `seats` is the NEW total seat count for the rest of the current period; `months`
 *   is ignored.
 */
export const subscriptionPaymentInputSchema = z.object({
  kind: subscriptionPaymentKindSchema,
  seats: seatsSchema,
  months: z.coerce
    .number()
    .int('Enter a whole number of months.')
    .min(1, 'At least 1 month.')
    .max(MAX_PERIOD_MONTHS, `At most ${String(MAX_PERIOD_MONTHS)} months.`)
    .prefault(1),
  /** The money received, GST included. */
  amount: positiveMoneySchema,
  receivedOn: requiredDateSchema,
  mode: manualPaymentModeSchema,
  /** UPI transaction id, UTR, cheque number … */
  reference: optionalText(100),
  note: optionalText(500),
});
export type SubscriptionPaymentInput = z.input<typeof subscriptionPaymentInputSchema>;
export type SubscriptionPaymentValues = z.output<typeof subscriptionPaymentInputSchema>;

/** Cancel a posted payment: a reason is required (no refunds; the cancel only corrects a mistake). */
export const subscriptionPaymentCancelSchema = z.object({
  reason: z
    .string()
    .trim()
    .min(1, 'Enter why the payment is cancelled.')
    .max(500, 'Use at most 500 characters.'),
});
export type SubscriptionPaymentCancelInput = z.input<typeof subscriptionPaymentCancelSchema>;

export const subscriptionPaymentSchema = z.object({
  id: z.uuid(),
  number: z.string(),
  kind: subscriptionPaymentKindSchema,
  seats: z.int(),
  periodFrom: z.iso.date(),
  periodTo: z.iso.date(),
  /** GST included. */
  amount: z.string(),
  /** Null on payments from before GST (2026-12-29): those keep their plain receipt. */
  taxableAmount: z.string().nullable(),
  gstAmount: z.string().nullable(),
  receivedOn: z.iso.date(),
  mode: subscriptionPaymentModeSchema,
  reference: z.string().nullable(),
  note: z.string().nullable(),
  source: subscriptionPaymentSourceSchema,
  status: subscriptionPaymentStatusSchema,
  cancelledAt: z.iso.datetime({ offset: true }).nullable(),
  cancelReason: z.string().nullable(),
  createdAt: z.iso.datetime({ offset: true }),
});
export type SubscriptionPayment = z.infer<typeof subscriptionPaymentSchema>;

/**
 * The summary schema lives in `subscription-summary.ts` (the session contract imports it, and this
 * file would make that an import cycle); re-exported here so the billing contract stays one import.
 */
export {
  companySubscriptionSchema,
  seatLimitMessage,
  subscriptionAccessSchema,
  type CompanySubscription,
} from './subscription-summary.js';

/**
 * The organization's own Settings → Subscription screen (read-only):
 *
 *   GET /api/settings/subscription                          200 SubscriptionOverview
 *   GET /api/settings/subscription/payments/:id/receipt.pdf 200 PDF (SUB-MMYY-NNNN.pdf)
 *
 * Both need permission masters.company.view and, being GETs, stay open while the subscription is
 * expired. The organization sees its summary and its payment history (number, date, period, users,
 * amount, mode, status) and downloads the PDF receipt of any of its payments (owner decision: a
 * receipt for every payment; a cancelled one is watermarked). The team's internal fields
 * (reference, note, cancel reason, who entered it) are not sent in the list.
 */
export const SUBSCRIPTION_SETTINGS_ROUTES = {
  overview: '/settings/subscription',
  paymentReceipt: '/settings/subscription/payments/:id/receipt.pdf',
} as const;

export const organizationSubscriptionPaymentSchema = subscriptionPaymentSchema.pick({
  id: true,
  number: true,
  kind: true,
  receivedOn: true,
  periodFrom: true,
  periodTo: true,
  seats: true,
  amount: true,
  taxableAmount: true,
  gstAmount: true,
  mode: true,
  status: true,
});
export type OrganizationSubscriptionPayment = z.infer<typeof organizationSubscriptionPaymentSchema>;

export const subscriptionOverviewSchema = z.object({
  subscription: companySubscriptionSchema,
  /** Newest first (received date, then entry time); cancelled payments are listed with their status. */
  payments: z.array(organizationSubscriptionPaymentSchema),
});
export type SubscriptionOverview = z.infer<typeof subscriptionOverviewSchema>;
