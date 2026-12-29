/**
 * Ending Razorpay subscriptions: the "Turn off auto-renewal" button, and clearing unfinished ones
 * before a new checkout. Always Razorpay first, then our row: if we stop in between, the next try
 * (or Razorpay's `subscription.cancelled` webhook) finishes the job, while the other order could
 * show "off" for a subscription that still charges.
 *
 * Turning it off never shortens access: the organization keeps what it paid for until `paidUntil`.
 */
import type { CheckoutOptions, GatewaySubscriptionStatus } from '@erp/shared';
import { writeAudit } from '../../../core/audit/audit.js';
import { AppError } from '../../../core/http/app-error.js';
import {
  isFinishedAtRazorpay,
  type RazorpayClient,
} from '../../../core/razorpay/razorpay-client.js';
import { enterTenant } from '../../../core/tenant/with-tenant.js';
import type { GatewaySubscriptionRow } from '../../../db/schema/index.js';
import { getCheckoutOptions } from './billing-details.service.js';
import { callRazorpay, requireRazorpay, type CheckoutContext } from './checkout-context.js';
import {
  changeSubscriptionStatus,
  listOpenSubscriptions,
  markSubscriptionCancelled,
} from './checkout.repo.js';

const TURN_OFF_FIRST =
  'Turn off auto-renewal first, then choose the new plan. You keep your paid time.';
const BEING_CONFIRMED =
  'Your last payment is being confirmed. Wait a minute and reload the page before you pay again.';

/** Razorpay states in which the customer has approved the charges: never replaced silently. */
const APPROVED = new Map<string, GatewaySubscriptionStatus>([
  ['authenticated', 'AUTHENTICATED'],
  ['active', 'ACTIVE'],
]);

async function saveCancelled(
  ctx: CheckoutContext,
  row: GatewaySubscriptionRow,
  reason: 'turned_off' | 'replaced',
): Promise<void> {
  await ctx.db.transaction(async (tx) => {
    if (!(await markSubscriptionCancelled(tx, row))) return;
    await enterTenant(tx, ctx.scope.companyId);
    await writeAudit(tx, ctx.scope, {
      action: 'settings.subscription.auto_renewal.cancel',
      entityType: 'gateway_subscription',
      entityId: row.id,
      changes: { status: { from: row.status, to: 'CANCELLED' }, reason: { to: reason } },
    });
  });
}

/** Turns auto-renewal off at once. */
export async function cancelAutoRenewal(ctx: CheckoutContext): Promise<CheckoutOptions> {
  const razorpay = requireRazorpay(ctx);
  const open = await listOpenSubscriptions(ctx.db, ctx.scope.companyId);
  if (open.length === 0) throw new AppError('not_allowed', 'Auto-renewal is already off.');
  for (const row of open) {
    await callRazorpay(() => razorpay.cancelSubscription(row.gatewaySubscriptionId));
    await saveCancelled(ctx, row, 'turned_off');
  }
  return getCheckoutOptions(ctx);
}

/**
 * Clears one CREATED / PENDING / HALTED subscription. Its real state is asked first: the customer
 * may have paid a moment ago with the webhook still on its way, and cancelling and paying again
 * would charge them twice.
 */
async function closeUnfinished(
  ctx: CheckoutContext,
  razorpay: RazorpayClient,
  row: GatewaySubscriptionRow,
): Promise<void> {
  const id = row.gatewaySubscriptionId;
  const { status } = await callRazorpay(() => razorpay.fetchSubscription(id));
  const approved = APPROVED.get(status);
  if (approved) {
    await changeSubscriptionStatus(ctx.db, row, approved);
    throw new AppError('not_allowed', row.status === 'CREATED' ? BEING_CONFIRMED : TURN_OFF_FIRST);
  }
  if (!isFinishedAtRazorpay(status)) {
    await callRazorpay(() => razorpay.cancelSubscription(id));
  }
  await saveCancelled(ctx, row, 'replaced');
}

/**
 * Makes room for a new checkout, or refuses while an auto-renewal is running. This refusal is what
 * stops a second live auto-renewal (the screen can be opened any time), so it must stay here.
 */
export async function clearForNewCheckout(
  ctx: CheckoutContext,
  razorpay: RazorpayClient,
): Promise<void> {
  const open = await listOpenSubscriptions(ctx.db, ctx.scope.companyId);
  if (open.some((row) => row.status === 'AUTHENTICATED' || row.status === 'ACTIVE')) {
    throw new AppError('not_allowed', TURN_OFF_FIRST);
  }
  for (const row of open) await closeUnfinished(ctx, razorpay, row);
}
