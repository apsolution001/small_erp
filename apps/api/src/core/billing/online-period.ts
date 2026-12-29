/**
 * The period of the FIRST charge of a Razorpay subscription (owner 2026-12-29): paid after
 * `paidUntil`, also inside the grace days, it starts a new period on the payment date. Razorpay
 * charges every later cycle on that day of the month, so the period has to follow it, or the
 * organization would show "payment due" every month. Paid while time is left it continues after
 * `paidUntil`, like any payment.
 *
 * Later charges of the same subscription and payments typed by the team use `renewalPeriod`: a
 * retried charge that succeeds in grace belongs to the old cycle, whose dates Razorpay keeps.
 * The checkout quote and the recorded charge both use this function, so they always agree.
 */
import { renewalPeriod, type Renewal, type RenewalInput } from '@erp/shared';

export function firstOnlinePeriod(input: RenewalInput): Renewal {
  const { paidUntil, receivedOn } = input;
  if (paidUntil === null || receivedOn <= paidUntil) return renewalPeriod(input);
  return renewalPeriod({ ...input, paidUntil: null, billingAnchorDay: null });
}
