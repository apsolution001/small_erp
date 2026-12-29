/**
 * Choose plan → billing details → Razorpay payment → auto-renewal (ERP subscription flow, owner
 * 2026-12-29). Routes under `/api`, all on the session's own company:
 *
 *   GET  /settings/subscription/checkout                 CheckoutOptions          masters.company.view
 *   PUT  /settings/subscription/billing-details          BillingDetailsInput      masters.company.edit
 *   POST /settings/subscription/checkout/quote           CheckoutQuoteRequest     masters.company.edit
 *   POST /settings/subscription/checkout                 CheckoutQuoteRequest     masters.company.edit
 *   POST /settings/subscription/checkout/confirm         CheckoutConfirmInput     masters.company.edit
 *   POST /settings/subscription/auto-renewal/cancel      (no body)                masters.company.edit
 *   POST /webhooks/razorpay                              signed by Razorpay       public
 *
 * The writes stay open while the subscription is expired (`allowWhenReadOnly`), or nobody could pay.
 * The browser never sends an amount: the API prices the plan. Only the signed webhook activates a
 * subscription; `confirm` just checks the Checkout signature so the screen can say "confirming".
 */
import { z } from 'zod';
import { emailSchema } from '../auth/auth.js';
import { gstinSchema, pincodeSchema, stateCodeSchema } from '../core/india.js';
import { seatsSchema } from './subscription.js';

export const CHECKOUT_ROUTES = {
  options: '/settings/subscription/checkout',
  billingDetails: '/settings/subscription/billing-details',
  quote: '/settings/subscription/checkout/quote',
  checkout: '/settings/subscription/checkout',
  confirm: '/settings/subscription/checkout/confirm',
  cancelAutoRenewal: '/settings/subscription/auto-renewal/cancel',
} as const;

export const RAZORPAY_WEBHOOK_ROUTE = '/webhooks/razorpay';

export const BILLING_INTERVALS = { MONTHLY: 'Monthly', YEARLY: 'Yearly' } as const;
export type BillingInterval = keyof typeof BILLING_INTERVALS;
export const billingIntervalSchema = z.enum(['MONTHLY', 'YEARLY'], {
  error: 'Choose monthly or yearly billing.',
});
/** Months one charge covers (yearly = 12 × monthly, no discount). */
export const BILLING_INTERVAL_MONTHS: Readonly<Record<BillingInterval, number>> = {
  MONTHLY: 1,
  YEARLY: 12,
};

const requiredText = (max: number, message: string) =>
  z
    .string()
    .trim()
    .min(1, message)
    .max(max, `Use at most ${String(max)} characters.`);

/** Who the GST invoice is made out to. A GSTIN must belong to the chosen state. */
export const billingDetailsInputSchema = z
  .object({
    name: requiredText(150, 'Enter the billing name.'),
    email: emailSchema,
    gstin: gstinSchema.prefault(''),
    address: requiredText(250, 'Enter the billing address.'),
    city: requiredText(80, 'Enter the city.'),
    stateCode: stateCodeSchema,
    pincode: pincodeSchema.refine((value) => value !== null, 'Enter the pincode.'),
  })
  .refine((value) => value.gstin === null || value.gstin.startsWith(value.stateCode), {
    path: ['gstin'],
    error: 'This GSTIN belongs to another state.',
  });
export type BillingDetailsInput = z.input<typeof billingDetailsInputSchema>;
export type BillingDetailsValues = z.output<typeof billingDetailsInputSchema>;

export const billingDetailsSchema = z.object({
  name: z.string(),
  email: z.string().nullable(),
  gstin: z.string().nullable(),
  address: z.string().nullable(),
  city: z.string().nullable(),
  stateCode: z.string().nullable(),
  pincode: z.string().nullable(),
});
export type BillingDetails = z.infer<typeof billingDetailsSchema>;

/** Razorpay's subscription states, as stored. */
export const GATEWAY_SUBSCRIPTION_STATUSES = {
  CREATED: 'Waiting for payment',
  AUTHENTICATED: 'Approved',
  ACTIVE: 'Active',
  PENDING: 'Payment failed, retrying',
  HALTED: 'Payment failed',
  CANCELLED: 'Cancelled',
  COMPLETED: 'Completed',
} as const;
export type GatewaySubscriptionStatus = keyof typeof GATEWAY_SUBSCRIPTION_STATUSES;
export const gatewaySubscriptionStatusSchema = z.enum([
  'CREATED',
  'AUTHENTICATED',
  'ACTIVE',
  'PENDING',
  'HALTED',
  'CANCELLED',
  'COMPLETED',
]);
/** States in which Razorpay will still charge by itself. */
export const LIVE_GATEWAY_STATUSES = [
  'AUTHENTICATED',
  'ACTIVE',
  'PENDING',
] as const satisfies readonly GatewaySubscriptionStatus[];

export const autoRenewalSchema = z.object({
  status: gatewaySubscriptionStatusSchema,
  interval: billingIntervalSchema,
  seats: z.int().min(1),
  /** GST included. */
  totalAmount: z.string(),
  /** First charge date when it starts later (paid time was left); null = charged at once. */
  startsOn: z.iso.date().nullable(),
});
export type AutoRenewal = z.infer<typeof autoRenewalSchema>;

export const checkoutOptionsSchema = z.object({
  /** False while Razorpay keys or the seller's GST details are missing: online payment is off. */
  paymentsEnabled: z.boolean(),
  /** Saved details, or a prefill from the company settings. */
  billingDetails: billingDetailsSchema,
  billingDetailsSaved: z.boolean(),
  /** Active users now: a plan needs at least this many. */
  seatsUsed: z.int().nonnegative(),
  /** The live auto-renewal, or the last failed (HALTED) one; null when there is none. */
  autoRenewal: autoRenewalSchema.nullable(),
});
export type CheckoutOptions = z.infer<typeof checkoutOptionsSchema>;

export const checkoutQuoteRequestSchema = z.object({
  seats: seatsSchema,
  interval: billingIntervalSchema,
});
export type CheckoutQuoteRequest = z.input<typeof checkoutQuoteRequestSchema>;

export const checkoutQuoteSchema = z.object({
  seats: z.int().min(1),
  interval: billingIntervalSchema,
  planName: z.string(),
  /** Whole rupees per month, without GST. */
  monthlyPrice: z.int().nonnegative(),
  taxableAmount: z.string(),
  gstRate: z.number(),
  cgstAmount: z.string(),
  sgstAmount: z.string(),
  igstAmount: z.string(),
  gstAmount: z.string(),
  totalAmount: z.string(),
  periodFrom: z.iso.date(),
  periodTo: z.iso.date(),
  /** Set when paid time is left: the first charge is on this day, not today. */
  startsOn: z.iso.date().nullable(),
});
export type CheckoutQuote = z.infer<typeof checkoutQuoteSchema>;

/** What the browser needs to open Razorpay Checkout. `keyId` is public by design. */
export const checkoutSessionSchema = z.object({
  keyId: z.string(),
  gatewaySubscriptionId: z.string(),
  quote: checkoutQuoteSchema,
  prefill: z.object({
    name: z.string(),
    email: z.string(),
    contact: z.string().nullable(),
  }),
});
export type CheckoutSession = z.infer<typeof checkoutSessionSchema>;

const gatewayId = (prefix: string) =>
  z.string().regex(new RegExp(`^${prefix}_[A-Za-z0-9]{1,40}$`), 'Not a Razorpay id.');

/** What Razorpay Checkout gives the browser after a successful payment. */
export const checkoutConfirmInputSchema = z.object({
  paymentId: gatewayId('pay'),
  gatewaySubscriptionId: gatewayId('sub'),
  signature: z.string().regex(/^[0-9a-f]{64}$/, 'Not a Razorpay signature.'),
});
export type CheckoutConfirmInput = z.infer<typeof checkoutConfirmInputSchema>;

/** `activated` is true once the webhook has recorded this payment (or, for a later start, the approval). */
export const checkoutConfirmSchema = z.object({ activated: z.boolean() });
export type CheckoutConfirm = z.infer<typeof checkoutConfirmSchema>;
