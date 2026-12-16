/**
 * THE subscription status rule (owner decisions 2026-12-15, 2026-12-16). Every place that needs an
 * organization's status (enforcement, banners, master admin lists) calls `subscriptionStatus()`
 * with the stored facts; the status itself is never stored, so it cannot go stale.
 *
 *   suspended  set by hand by the Cipherverse team: nobody in the organization can log in
 *   active     today is on or before `paidUntil`
 *   trial      not in a paid period and today is on or before `trialEndsOn`, for the self sign-up
 *              trial (`trialKind` TRIAL)
 *   free       the same, for the free period the team gave an organization it created from the
 *              panel (`trialKind` FREE): full access, seats = the seats the team set
 *   grace      up to GRACE_DAYS (7) days after `paidUntil`: works normally + "payment due" banner
 *   expired    after grace, or after a trial / free period that was never paid: read-only (log in,
 *              view, export; no create / post). Data is kept forever.
 *
 * Grace follows a PAID period only. A trial or free period that ends unpaid goes straight to
 * expired (nothing was due during it). A paid period beats both: a payment made during a trial or a
 * free period starts a normal paid period, so the status is `active`.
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

/**
 * What an organization's unpaid period is (stored `company_subscriptions.trial_kind`): the self
 * sign-up trial, or a free period given by the team when it created the organization (owner
 * 2026-12-16). It decides whether that period's status is `trial` or `free`; `trialEndsOn` is the
 * last day of either.
 */
export const ORGANIZATION_TRIAL_KINDS = {
  TRIAL: 'Sign-up trial',
  FREE: 'Free',
} as const;
export type OrganizationTrialKind = keyof typeof ORGANIZATION_TRIAL_KINDS;
export const organizationTrialKindSchema = z.enum(['TRIAL', 'FREE']);

export const SUBSCRIPTION_STATUSES = {
  trial: 'Trial',
  free: 'Free',
  active: 'Active',
  grace: 'Payment due',
  expired: 'Expired',
  suspended: 'Suspended',
} as const;
export type SubscriptionStatus = keyof typeof SUBSCRIPTION_STATUSES;
export const subscriptionStatusSchema = z.enum([
  'trial',
  'free',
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
  free: 'full',
  active: 'full',
  grace: 'full',
  expired: 'read_only',
  suspended: 'none',
};

export interface SubscriptionFacts {
  /** The instant to judge at (normally `new Date()`); turned into today's India date. */
  now: Date;
  /** Last day (inclusive) of the unpaid period: the sign-up trial or the free period. */
  trialEndsOn: string;
  /** Which unpaid period `trialEndsOn` ends: TRIAL → status `trial`, FREE → status `free`. */
  trialKind: OrganizationTrialKind;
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
  if (today <= facts.trialEndsOn) return facts.trialKind === 'FREE' ? 'free' : 'trial';
  if (facts.paidUntil !== null && today <= graceEndsOn(facts.paidUntil)) return 'grace';
  return 'expired';
}

/** True in the unpaid statuses (`trial`, `free`): nothing is paid and `trialEndsOn` is the end. */
export function isUnpaidPeriod(status: SubscriptionStatus): boolean {
  return status === 'trial' || status === 'free';
}

/**
 * True when the Cipherverse team may move the last day of the organization's unpaid period
 * ("Extend", owner 2026-12-16): while a trial or free period runs, and also after it ended
 * (`expired`) as long as the organization never had a paid period. `paidUntil` is the latest
 * POSTED subscription payment's last day (db/schema/billing.ts invariant), so null means no
 * payment that still counts was ever made (cancelled payments don't count). Paid, grace,
 * expired-after-paid and suspended organizations are refused: their time is bought with a payment,
 * or the suspension is lifted first.
 */
export function canExtendUnpaidPeriod(subscription: {
  status: SubscriptionStatus;
  paidUntil: string | null;
}): boolean {
  if (isUnpaidPeriod(subscription.status)) return true;
  return subscription.status === 'expired' && subscription.paidUntil === null;
}

/** What the organization's users may do at `facts.now` (see `SUBSCRIPTION_ACCESS`). */
export function subscriptionAccess(facts: SubscriptionFacts): SubscriptionAccess {
  return SUBSCRIPTION_ACCESS[subscriptionStatus(facts)];
}
