/**
 * The subscription status rule as SQL, for filtering, counting and grouping MANY organizations at
 * once (the list's status filter, the dashboard, the due list). One row's status shown to a person
 * is always worked out by the shared `subscriptionStatus()` (core/billing/company-subscription.ts);
 * this file must give the same answer for the same facts. The order of the CASE is the order of
 * `subscriptionStatus()` in `@erp/shared` billing/subscription-status.ts:
 *
 *   suspended  suspended_at is set
 *   active     today <= paid_until
 *   free       today <= trial_ends_on and trial_kind = 'FREE'
 *   trial      today <= trial_ends_on (trial_kind 'TRIAL', the only other value its CHECK allows)
 *   grace      today <= paid_until + GRACE_DAYS   (i.e. paid_until >= today - GRACE_DAYS)
 *   expired    everything else
 *
 * A null `paid_until` makes its comparisons null, so the CASE falls through to the next branch,
 * exactly like the `paidUntil !== null` checks of the shared rule. "Today" is computed once in
 * JavaScript (India date) and passed as a parameter; nothing depends on the database clock or
 * time zone.
 */
import { addDaysIso, GRACE_DAYS, type SubscriptionStatus } from '@erp/shared';
import { sql, type SQL } from 'drizzle-orm';
import { companySubscriptions } from '../../../db/schema/index.js';

/** The dates the status rule needs for one "today". */
export interface StatusDay {
  /** Today in India, `YYYY-MM-DD`. */
  today: string;
  /** The oldest `paid_until` that is still in grace today. */
  graceFrom: string;
}

export function statusDayOf(today: string): StatusDay {
  return { today, graceFrom: addDaysIso(today, -GRACE_DAYS) };
}

/** The derived status of the `company_subscriptions` row in the query. */
export function statusCase(day: StatusDay): SQL<SubscriptionStatus> {
  const cs = companySubscriptions;
  return sql<SubscriptionStatus>`(case
    when ${cs.suspendedAt} is not null then 'suspended'
    when ${cs.paidUntil} >= ${day.today}::date then 'active'
    when ${cs.trialEndsOn} >= ${day.today}::date and ${cs.trialKind} = 'FREE' then 'free'
    when ${cs.trialEndsOn} >= ${day.today}::date then 'trial'
    when ${cs.paidUntil} >= ${day.graceFrom}::date then 'grace'
    else 'expired'
  end)`;
}

/** True for the rows in `status` today. */
export function statusIs(status: SubscriptionStatus, day: StatusDay): SQL {
  return sql`${statusCase(day)} = ${status}`;
}
