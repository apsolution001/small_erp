/**
 * The organization's own "Turn off auto-renewal" button, and clearing an unfinished subscription
 * before a new checkout. Ending one at Razorpay and here is core/billing/auto-renewal.ts, shared
 * with the Cipherverse panel.
 */
import type { CheckoutOptions, GatewaySubscriptionStatus } from '@erp/shared';
import { writeAudit } from '../../../core/audit/audit.js';
import {
  AUTO_RENEWAL_ALREADY_OFF,
  endAutoRenewals,
  listOpenSubscriptions,
  saveSubscriptionEnded,
  type EndAudit,
} from '../../../core/billing/auto-renewal.js';
import { AppError } from '../../../core/http/app-error.js';
import { callRazorpay } from '../../../core/razorpay/call-razorpay.js';
import {
  isFinishedAtRazorpay,
  type RazorpayClient,
} from '../../../core/razorpay/razorpay-client.js';
import { enterTenant } from '../../../core/tenant/with-tenant.js';
import type { GatewaySubscriptionRow } from '../../../db/schema/index.js';
import { getCheckoutOptions } from './billing-details.service.js';
import { requireRazorpay, type CheckoutContext } from './checkout-context.js';
import { changeSubscriptionStatus, findRecordedPaymentIds } from './checkout.repo.js';

const TURN_OFF_FIRST =
  'Turn off auto-renewal first, then choose the new plan. You keep your paid time.';
const BEING_CONFIRMED = 'A payment is being confirmed. Wait a minute.';

/** Razorpay states in which the customer has approved the charges: never replaced silently. */
const APPROVED = new Map<string, GatewaySubscriptionStatus>([
  ['authenticated', 'AUTHENTICATED'],
  ['active', 'ACTIVE'],
]);

/** The tenant audit row of an ended subscription (`audit_log` needs the tenant role). */
function auditEnd(ctx: CheckoutContext, reason: 'turned_off' | 'replaced'): EndAudit {
  return async (tx, row) => {
    await enterTenant(tx, ctx.scope.companyId);
    await writeAudit(tx, ctx.scope, {
      action: 'settings.subscription.auto_renewal.cancel',
      entityType: 'gateway_subscription',
      entityId: row.id,
      changes: { status: { from: row.status, to: 'CANCELLED' }, reason: { to: reason } },
    });
  };
}

/** Turns auto-renewal off at once. */
export async function cancelAutoRenewal(ctx: CheckoutContext): Promise<CheckoutOptions> {
  const razorpay = requireRazorpay(ctx);
  const ended = await endAutoRenewals(
    { db: ctx.db, razorpay },
    ctx.scope.companyId,
    auditEnd(ctx, 'turned_off'),
  );
  if (ended === 0) throw new AppError('not_allowed', AUTO_RENEWAL_ALREADY_OFF);
  return getCheckoutOptions(ctx);
}

/** Refuses while Razorpay holds money of this subscription that we have not recorded yet. */
async function assertNoPaymentOnTheWay(
  ctx: CheckoutContext,
  razorpay: RazorpayClient,
  gatewaySubscriptionId: string,
): Promise<void> {
  const taken = await callRazorpay(() => razorpay.findTakenPaymentIds(gatewaySubscriptionId));
  if (taken.length === 0) return;
  const recorded = await findRecordedPaymentIds(ctx.db, ctx.scope.companyId, taken);
  if (taken.some((id) => !recorded.has(id))) throw new AppError('not_allowed', BEING_CONFIRMED);
}

/**
 * Clears one CREATED / PENDING / HALTED subscription. Razorpay is asked first for its real state
 * and its payments: the customer may have paid a moment ago with the webhook still on its way, and
 * cancelling and paying again would charge them twice.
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
  await assertNoPaymentOnTheWay(ctx, razorpay, id);
  if (!isFinishedAtRazorpay(status)) {
    await callRazorpay(() => razorpay.cancelSubscription(id));
  }
  await saveSubscriptionEnded(ctx.db, row, auditEnd(ctx, 'replaced'));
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
