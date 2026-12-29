/**
 * The Cipherverse team ends an organization's Razorpay auto-renewal (owner 2026-12-29): with the
 * button on the organization's page, and always before a suspension, because a suspended customer
 * cannot log in to stop the charges. The ending itself is core/billing/auto-renewal.ts, shared with
 * the organization's own button. Each ended subscription gets a platform audit row.
 */
import {
  AUTO_RENEWAL_ALREADY_OFF,
  endAutoRenewals,
  isLiveSubscription,
  listOpenSubscriptions,
  type EndAudit,
} from '../../../core/billing/auto-renewal.js';
import { AppError, isAppError } from '../../../core/http/app-error.js';
import { writePlatformAudit } from '../../../core/platform/platform-audit.js';
import type { RazorpayClient } from '../../../core/razorpay/razorpay-client.js';
import type { Tx } from '../../../db/client.js';
import { assertOrganizationExists } from '../platform-common/billing-snapshot.js';
import type { PlatformServiceContext } from '../platform-common/platform-context.js';

const NOT_SUSPENDED =
  'Auto-renewal could not be turned off at Razorpay, so the organization was not suspended. Try again in a few minutes.';

function auditEnd(
  ctx: PlatformServiceContext,
  companyId: string,
  reason: 'turned_off' | 'suspended',
): EndAudit {
  return (tx, row) =>
    writePlatformAudit(tx, ctx.actor, {
      action: 'platform.auto_renewal.cancel',
      companyId,
      entityType: 'gateway_subscription',
      entityId: row.id,
      changes: {
        gatewaySubscriptionId: { to: row.gatewaySubscriptionId },
        status: { from: row.status, to: 'CANCELLED' },
        reason: { to: reason },
      },
    });
}

/** Turns auto-renewal off for the organization. Paid time stays. */
export async function turnOffAutoRenewal(
  ctx: PlatformServiceContext,
  razorpay: RazorpayClient | null,
  companyId: string,
): Promise<void> {
  await assertOrganizationExists(ctx.db, companyId);
  if (!razorpay) throw new AppError('payments_not_configured');
  const ended = await endAutoRenewals(
    { db: ctx.db, razorpay },
    companyId,
    auditEnd(ctx, companyId, 'turned_off'),
  );
  if (ended === 0) throw new AppError('not_allowed', AUTO_RENEWAL_ALREADY_OFF);
}

/**
 * Before a suspension: ends everything that is open, or refuses, so nobody is suspended while still
 * being charged. Without Razorpay keys only a live auto-renewal stands in the way.
 */
export async function endAutoRenewalsForSuspension(
  ctx: PlatformServiceContext,
  razorpay: RazorpayClient | null,
  companyId: string,
): Promise<void> {
  if (!razorpay) {
    const open = await listOpenSubscriptions(ctx.db, companyId);
    if (open.some(isLiveSubscription)) throw new AppError('service_unavailable', NOT_SUSPENDED);
    return;
  }
  try {
    await endAutoRenewals(
      { db: ctx.db, razorpay },
      companyId,
      auditEnd(ctx, companyId, 'suspended'),
    );
  } catch (error) {
    if (!isAppError(error) || error.code !== 'service_unavailable') throw error;
    throw new AppError('service_unavailable', NOT_SUSPENDED, undefined, { cause: error });
  }
}

/**
 * Inside the suspension's transaction, under the company's lock: a checkout saved since
 * `endAutoRenewalsForSuspension` looked must not survive the suspension (after it, a new checkout
 * is refused under the same lock).
 */
export async function assertNothingStartedMeanwhile(
  tx: Tx,
  razorpay: RazorpayClient | null,
  companyId: string,
): Promise<void> {
  const open = await listOpenSubscriptions(tx, companyId);
  if (razorpay ? open.length > 0 : open.some(isLiveSubscription)) {
    throw new AppError(
      'conflict',
      'The organization started a payment at the same moment. Try again.',
    );
  }
}
