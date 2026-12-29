/**
 * While Razorpay charges an organization by itself, the team can't change what it pays for: the
 * next automatic charge would not match. Pure.
 */
import { LIVE_GATEWAY_STATUSES, type AutoRenewal } from '@erp/shared';

export const AUTO_RENEWAL_ON_MESSAGE = 'Auto-renewal is on. Turn it off first.';

export function isAutoRenewalLive(renewal: AutoRenewal | null): boolean {
  return renewal !== null && (LIVE_GATEWAY_STATUSES as readonly string[]).includes(renewal.status);
}
