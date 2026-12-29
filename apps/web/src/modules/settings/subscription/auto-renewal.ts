/** What the automatic payment means for the screens. Pure. */
import { addDaysIso, type AutoRenewal } from '@erp/shared';

/**
 * Razorpay will charge again by itself, so no new plan can be chosen until it is turned off. A
 * failed charge (`PENDING`, `HALTED`) is not counted: the customer must be able to pay again.
 */
export function renewsByItself(renewal: AutoRenewal | null | undefined): boolean {
  return renewal?.status === 'ACTIVE' || renewal?.status === 'AUTHENTICATED';
}

/**
 * The next automatic charge: a later first charge, else the day after the paid period. `null`
 * when Razorpay will not charge on a known date.
 */
export function nextChargeDate(
  renewal: AutoRenewal,
  paidUntil: string | null,
  today: string,
): string | null {
  if (!renewsByItself(renewal)) return null;
  if (renewal.startsOn !== null && renewal.startsOn >= today) return renewal.startsOn;
  return paidUntil === null ? null : addDaysIso(paidUntil, 1);
}
