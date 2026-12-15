/**
 * THE subscription status rule (owner decision 2026-12-15). Every place that needs an
 * organization's status (enforcement, banners, master admin lists) calls `subscriptionStatus()`
 * with the stored facts; the status itself is never stored, so it cannot go stale.
 *
 *   suspended  set by hand by the Cipherverse team: nobody in the organization can log in
 *   active     today is on or before `paidUntil`
 *   trial      never paid (or the paid period ended) and today is on or before `trialEndsOn`
 *   grace      up to GRACE_DAYS (7) days after `paidUntil`: works normally + "payment due" banner
 *   expired    after grace, or after a trial that was never paid: read-only (log in, view,
 *              export; no create / post). Data is kept forever.
 *
 * Grace follows a PAID period only. A trial that ends unpaid goes straight to expired (nothing was
 * due during a free trial).
 *
 * All dates are India calendar dates `YYYY-MM-DD`, both ends inclusive.
 */
import { z } from 'zod';
import { addDaysIso, indiaToday } from './billing-dates.js';

/** Free trial length in days, the sign-up day included (owner 2026-12-15). */
export const TRIAL_DAYS = 14;
/** Active users allowed during the trial (owner 2026-12-15). */
export const TRIAL_SEATS = 1;
/** Days after `paidUntil` the organization keeps working normally (owner 2026-12-15). */
export const GRACE_DAYS = 7;

export const SUBSCRIPTION_STATUSES = {
  trial: 'Trial',
  active: 'Active',
  grace: 'Payment due',
  expired: 'Expired',
  suspended: 'Suspended',
} as const;
export type SubscriptionStatus = keyof typeof SUBSCRIPTION_STATUSES;
export const subscriptionStatusSchema = z.enum([
  'trial',
  'active',
  'grace',
  'expired',
  'suspended',
]);

/**
 * What an organization's users may do in each status:
 * - `full`: everything their role allows;
 * - `read_only`: log in, view and export; every create / edit / post / cancel is refused;
 * - `none`: no login, and existing sessions stop working.
 */
export type SubscriptionAccess = 'full' | 'read_only' | 'none';
export const SUBSCRIPTION_ACCESS: Readonly<Record<SubscriptionStatus, SubscriptionAccess>> = {
  trial: 'full',
  active: 'full',
  grace: 'full',
  expired: 'read_only',
  suspended: 'none',
};

export interface SubscriptionFacts {
  /** The instant to judge at (normally `new Date()`); turned into today's India date. */
  now: Date;
  /** Last trial day (inclusive). */
  trialEndsOn: string;
  /** Last paid day (inclusive); null when never paid. */
  paidUntil: string | null;
  /** True when the team suspended the organization. */
  suspended: boolean;
}

/** The last trial day for an organization that signs up on `signUpDate` (that day is day 1). */
export function trialEndsOn(signUpDate: string): string {
  return addDaysIso(signUpDate, TRIAL_DAYS - 1);
}

/** The last day of grace after a paid period ending on `paidUntil`. */
export function graceEndsOn(paidUntil: string): string {
  return addDaysIso(paidUntil, GRACE_DAYS);
}

/** The organization's status at `facts.now`. Pure. */
export function subscriptionStatus(facts: SubscriptionFacts): SubscriptionStatus {
  if (facts.suspended) return 'suspended';
  const today = indiaToday(facts.now);
  if (facts.paidUntil !== null && today <= facts.paidUntil) return 'active';
  if (today <= facts.trialEndsOn) return 'trial';
  if (facts.paidUntil !== null && today <= graceEndsOn(facts.paidUntil)) return 'grace';
  return 'expired';
}

/** What the organization's users may do at `facts.now` (see `SUBSCRIPTION_ACCESS`). */
export function subscriptionAccess(facts: SubscriptionFacts): SubscriptionAccess {
  return SUBSCRIPTION_ACCESS[subscriptionStatus(facts)];
}
