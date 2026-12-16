/**
 * The rule of "Extend" (owner 2026-12-16): the team moves the last day of an organization's
 * sign-up trial or FREE period to a later day, with a reason. Pure (no IO), so the service and the
 * unit tests share one answer.
 *
 * - Allowed while the status is `trial` or `free` (the unpaid period runs), and also when it is
 *   `expired` for an organization that NEVER had a paid period (`paidUntil` null: no POSTED
 *   subscription payment; cancelled ones don't count). The decision is the shared
 *   `canExtendUnpaidPeriod`, so the panel shows the action exactly when the API allows it.
 * - Paid (`active`) and `grace` organizations are refused: their time is bought with a payment.
 *   `expired` after a paid period and `suspended` are refused with what to do instead.
 * - The new last day must be after the current one (an extension never shortens the period) AND
 *   after today (India): an expired period's last day is in the past, so "after the current last
 *   day" alone would let the team "extend" it to a day that has also passed. Once extended, the
 *   status is `trial` / `free` again, so the organization has full access until the new day.
 */
import {
  canExtendUnpaidPeriod,
  type OrganizationTrialKind,
  type SubscriptionStatus,
} from '@erp/shared';
import { AppError, fieldErrors } from '../../../core/http/app-error.js';

export interface ExtensionInput {
  status: SubscriptionStatus;
  trialKind: OrganizationTrialKind;
  /** Current last day of the trial / free period. */
  trialEndsOn: string;
  /** Last paid day; null when the organization never had a paid period. */
  paidUntil: string | null;
  /** Today (India). */
  today: string;
  /** Requested new last day. */
  until: string;
}

export interface Extension {
  from: string;
  to: string;
}

/** What the period is called in messages and the audit summary. */
export function periodName(kind: OrganizationTrialKind): string {
  return kind === 'FREE' ? 'free period' : 'trial';
}

const refuse = (message: string): AppError => new AppError('not_allowed', message);

/** The refusal for a status `canExtendUnpaidPeriod` turned down. */
function refusalFor(status: SubscriptionStatus): AppError {
  switch (status) {
    case 'active':
      return refuse(
        'This organization has a paid period running. Paid time is extended by recording a payment, not here.',
      );
    case 'grace':
      return refuse(
        'This organization is in its payment grace days. Record the renewal payment instead of extending.',
      );
    case 'suspended':
      return refuse('This organization is suspended. Unsuspend it before extending its period.');
    case 'expired':
    case 'trial':
    case 'free':
      // Only `expired` after a paid period reaches here (the shared rule allows the others).
      return refuse(
        'This organization had a paid period, and it has ended. Only an organization that never paid can be extended: record a payment to renew it.',
      );
  }
}

/** The extension the team asked for, or the refusal that says why not. */
export function planExtension(input: ExtensionInput): Extension {
  if (!canExtendUnpaidPeriod(input)) throw refusalFor(input.status);
  if (input.until <= input.trialEndsOn) {
    throw fieldErrors([
      {
        path: 'until',
        message: `Choose a day after the current last day of the ${periodName(input.trialKind)} (${input.trialEndsOn}).`,
      },
    ]);
  }
  if (input.until <= input.today) {
    throw fieldErrors([{ path: 'until', message: `Choose a day after today (${input.today}).` }]);
  }
  return { from: input.trialEndsOn, to: input.until };
}
