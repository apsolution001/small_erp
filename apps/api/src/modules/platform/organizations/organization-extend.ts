/**
 * The rule of "Extend" (owner 2026-12-16): the team moves the last day of an organization's
 * running sign-up trial or FREE period to a later day, with a reason. Pure (no IO), so the service
 * and the unit tests share one answer.
 *
 * - Allowed only while the status is `trial` (a sign-up trial or a FREE period: both are the same
 *   unpaid period, stored in `trial_ends_on`, see core/billing/company-subscription.ts).
 * - Paid (`active`) and `grace` organizations are refused: their time is bought with a payment.
 * - `expired` (the unpaid period or the paid period already ended) and `suspended` are refused
 *   with what to do instead.
 * - The new last day must be after the current one (an extension never shortens the period).
 */
import type { OrganizationTrialKind, SubscriptionStatus } from '@erp/shared';
import { AppError, fieldErrors } from '../../../core/http/app-error.js';

export interface ExtensionInput {
  status: SubscriptionStatus;
  trialKind: OrganizationTrialKind;
  /** Current last day of the trial / free period. */
  trialEndsOn: string;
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

function assertExtendable(status: SubscriptionStatus): void {
  switch (status) {
    case 'trial':
      return;
    case 'active':
      throw refuse(
        'This organization has a paid period running. Paid time is extended by recording a payment, not here.',
      );
    case 'grace':
      throw refuse(
        'This organization is in its payment grace days. Record the renewal payment instead of extending.',
      );
    case 'expired':
      throw refuse(
        'Only a running trial or free period can be extended. This organization’s period has already ended: record a payment to start a paid period.',
      );
    case 'suspended':
      throw refuse('This organization is suspended. Unsuspend it before extending its period.');
  }
}

/** The extension the team asked for, or the refusal that says why not. */
export function planExtension(input: ExtensionInput): Extension {
  assertExtendable(input.status);
  if (input.until <= input.trialEndsOn) {
    throw fieldErrors([
      {
        path: 'until',
        message: `Choose a day after the current last day of the ${periodName(input.trialKind)} (${input.trialEndsOn}).`,
      },
    ]);
  }
  return { from: input.trialEndsOn, to: input.until };
}
