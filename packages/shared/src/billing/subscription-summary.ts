/**
 * An organization's subscription summary: the answer the master admin, the organization's own
 * Settings → Subscription screen AND every session answer (`sessionResponseSchema.subscription`)
 * share, so the web shows trial / payment-due / expired banners on every screen without an extra
 * call.
 *
 * Kept in its own file with no imports beyond zod and `subscription-status.ts`, so the auth
 * contract (`auth/auth.ts`) can import it without an import cycle (`subscription.ts` imports
 * `masters/common.ts`, which imports `auth/auth.ts`).
 */
import { z } from 'zod';
import {
  organizationTrialKindSchema,
  subscriptionStatusSchema,
  type SubscriptionStatus,
} from './subscription-status.js';

export const subscriptionAccessSchema = z.enum(['full', 'read_only', 'none']);

/** An organization's subscription now (stored facts + the derived status and access). */
export const companySubscriptionSchema = z.object({
  status: subscriptionStatusSchema,
  /** What the organization's users may do now (`SUBSCRIPTION_ACCESS[status]`). */
  access: subscriptionAccessSchema,
  /** Last day of the unpaid period (the sign-up trial or the free period). */
  trialEndsOn: z.iso.date(),
  /** Which unpaid period `trialEndsOn` ends: TRIAL (sign-up) or FREE (given by the team). */
  trialKind: organizationTrialKindSchema,
  paidUntil: z.iso.date().nullable(),
  /** Last day of grace after `paidUntil`; null when never paid. */
  graceEndsOn: z.iso.date().nullable(),
  /** Day of month the organization renews; null until the first payment. */
  billingAnchorDay: z.int().min(1).max(31).nullable(),
  /** Active users allowed. */
  seats: z.int().min(1),
  /** Active users now (inactive users don't use a seat). */
  seatsUsed: z.int().nonnegative(),
  /** Whole rupees per month for `seats`. */
  monthlyPrice: z.int().nonnegative(),
  planName: z.string(),
  suspendedAt: z.iso.datetime({ offset: true }).nullable(),
  suspendedReason: z.string().nullable(),
});
export type CompanySubscription = z.infer<typeof companySubscriptionSchema>;

/**
 * Text of 409 `seat_limit_reached` when every seat is taken. During the free trial (owner
 * 2026-12-15): "The free trial allows N user(s). Contact Cipherverse to add more users."; during a
 * free period the team gave (owner 2026-12-16) the same with "Your free plan". Otherwise the
 * proposal §4 text "All N paid users are in use. Contact Cipherverse to add a user.", with the
 * singular form for one seat. `seats` is the stored count (the team may raise it during a trial).
 */
export function seatLimitMessage(seats: number, status: SubscriptionStatus): string {
  const users = seats === 1 ? '1 user' : `${String(seats)} users`;
  if (status === 'trial') {
    return `The free trial allows ${users}. Contact Cipherverse to add more users.`;
  }
  if (status === 'free') {
    return `Your free plan allows ${users}. Contact Cipherverse to add more users.`;
  }
  return seats === 1
    ? 'Your 1 paid user is already in use. Contact Cipherverse to add a user.'
    : `All ${String(seats)} paid users are in use. Contact Cipherverse to add a user.`;
}
