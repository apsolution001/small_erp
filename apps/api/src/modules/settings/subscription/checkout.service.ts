/**
 * Starting and confirming an online payment. Only the signed webhook (modules/webhooks/razorpay)
 * records money and activates the subscription; nothing here does.
 *
 * One open checkout per company, without a database transaction around the Razorpay calls. Those
 * calls can take up to 15 seconds each, and a transaction held that long would keep one of the few
 * pooled connections (and a lock) busy, so a slow Razorpay would slow down the whole ERP. Instead:
 *   1. refuse / clear what is open, and create the subscription at Razorpay, with no lock;
 *   2. in ONE short transaction take the company's advisory lock, look again, and save the row.
 * Of two parallel checkouts the second finds the first one's row in step 2, cancels its own
 * subscription and answers 409. The browser gets the `sub_…` id only after step 2, so a
 * subscription that was not saved can never be paid.
 */
import {
  BILLING_INTERVALS,
  toPaise,
  type BillingInterval,
  type CheckoutConfirm,
  type CheckoutConfirmInput,
  type CheckoutQuote,
  type CheckoutSession,
} from '@erp/shared';
import { sql } from 'drizzle-orm';
import type { FastifyBaseLogger } from 'fastify';
import { writeAudit } from '../../../core/audit/audit.js';
import { AppError, fieldErrors } from '../../../core/http/app-error.js';
import type { RazorpayClient } from '../../../core/razorpay/razorpay-client.js';
import { enterTenant } from '../../../core/tenant/with-tenant.js';
import { clearForNewCheckout } from './auto-renewal.service.js';
import { callRazorpay, requireRazorpay, type CheckoutContext } from './checkout-context.js';
import { quoteCheckout, type PlanChoice } from './checkout-quote.js';
import {
  findBillingDetails,
  findCompanySubscription,
  findGatewayPlanId,
  insertGatewayPlan,
  insertSubscription,
  isPaymentRecorded,
  listOpenSubscriptions,
} from './checkout.repo.js';

/**
 * Charges before Razorpay ends the subscription by itself: ten years, far inside its limit of 100
 * years. After that the customer simply chooses a plan again.
 */
const TOTAL_CHARGES: Readonly<Record<BillingInterval, number>> = { MONTHLY: 120, YEARLY: 10 };

/** A later first charge happens early on that day, India time. */
function chargeTime(startsOn: string | null): Date | null {
  return startsOn === null ? null : new Date(`${startsOn}T06:00:00+05:30`);
}

/**
 * Razorpay's plan for this price, created on first use. Two companies may create the same price at
 * once: the unique key keeps the first, both read it back, and the extra plan stays unused.
 */
async function gatewayPlanFor(
  ctx: CheckoutContext,
  razorpay: RazorpayClient,
  quote: CheckoutQuote,
): Promise<string> {
  const { interval } = quote;
  const key = {
    keyId: razorpay.keyId,
    interval,
    amountPaise: Number(toPaise(quote.totalAmount)),
  };
  const existing = await findGatewayPlanId(ctx.db, key);
  if (existing !== undefined) return existing;
  const name = `Small ERP ${BILLING_INTERVALS[interval]} Rs ${quote.totalAmount}`;
  const created = await callRazorpay(() =>
    razorpay.createPlan({ interval, amountPaise: key.amountPaise, name }),
  );
  await insertGatewayPlan(ctx.db, key, created.id);
  return (await findGatewayPlanId(ctx.db, key)) ?? created.id;
}

/** Step 2: saves the new subscription unless another checkout was faster. */
async function saveNewSubscription(
  ctx: CheckoutContext,
  gatewaySubscriptionId: string,
  quote: CheckoutQuote,
): Promise<void> {
  const { companyId, userId } = ctx.scope;
  const { interval, seats, totalAmount, startsOn } = quote;
  await ctx.db.transaction(async (tx) => {
    await tx.execute(
      sql`select pg_advisory_xact_lock(hashtextextended(${`company-checkout:${companyId}`}, 0))`,
    );
    if ((await listOpenSubscriptions(tx, companyId)).length > 0) {
      throw new AppError(
        'conflict',
        'Another payment was started at the same moment. Reload the page and try again.',
      );
    }
    const id = await insertSubscription(tx, {
      companyId,
      gatewaySubscriptionId,
      interval,
      seats,
      totalAmount,
      startsOn,
      createdBy: userId,
    });
    await enterTenant(tx, companyId);
    await writeAudit(tx, ctx.scope, {
      action: 'settings.subscription.checkout.start',
      entityType: 'gateway_subscription',
      entityId: id,
      changes: {
        gatewaySubscriptionId: { to: gatewaySubscriptionId },
        interval: { to: interval },
        seats: { to: seats },
        totalAmount: { to: totalAmount },
        startsOn: { to: startsOn },
      },
    });
  });
}

/** Creates the subscription at Razorpay and saves it (steps 1 and 2). Returns its `sub_…` id. */
async function createSavedSubscription(
  ctx: CheckoutContext,
  razorpay: RazorpayClient,
  quote: CheckoutQuote,
  log: FastifyBaseLogger,
): Promise<string> {
  const gatewayPlanId = await gatewayPlanFor(ctx, razorpay, quote);
  const { id } = await callRazorpay(() =>
    razorpay.createSubscription({
      gatewayPlanId,
      totalCount: TOTAL_CHARGES[quote.interval],
      startAt: chargeTime(quote.startsOn),
      // For people reading Razorpay's dashboard; the webhook never trusts it.
      notes: { company_id: ctx.scope.companyId },
    }),
  );
  try {
    await saveNewSubscription(ctx, id, quote);
  } catch (error) {
    // Tidy up only: nobody ever received this id, so it cannot be paid even if this fails.
    await razorpay.cancelSubscription(id).catch((cancelError: unknown) => {
      log.warn({ err: cancelError }, 'razorpay: could not cancel an unsaved subscription');
    });
    throw error;
  }
  return id;
}

export interface CheckoutPayer {
  name: string;
  mobile: string | null;
}

/** Creates the Razorpay subscription the browser opens Checkout with. */
export async function startCheckout(
  ctx: CheckoutContext,
  choice: PlanChoice,
  payer: CheckoutPayer,
  log: FastifyBaseLogger,
  now: Date = new Date(),
): Promise<CheckoutSession> {
  const razorpay = requireRazorpay(ctx);
  const quote = await quoteCheckout(ctx, choice, now);
  const details = await findBillingDetails(ctx.db, ctx.scope.companyId);
  if (!details) {
    throw new AppError('not_allowed', 'Save your billing details first, then pay.');
  }
  await clearForNewCheckout(ctx, razorpay);
  const gatewaySubscriptionId = await createSavedSubscription(ctx, razorpay, quote, log);
  return {
    keyId: razorpay.keyId,
    gatewaySubscriptionId,
    quote,
    prefill: { name: payer.name, email: details.email, contact: payer.mobile },
  };
}

/**
 * Checks what Checkout gave the browser and says whether the webhook has done its part yet. The
 * screen asks again every few seconds with the same body, so this only reads: no write, no audit
 * row, and the same answer until the webhook arrives.
 */
export async function confirmCheckout(
  ctx: CheckoutContext,
  input: CheckoutConfirmInput,
): Promise<CheckoutConfirm> {
  const razorpay = requireRazorpay(ctx);
  const { companyId } = ctx.scope;
  const row = await findCompanySubscription(ctx.db, companyId, input.gatewaySubscriptionId);
  if (!row) throw new AppError('not_found', 'This payment was not found.');
  const genuine = razorpay.verifyCheckoutSignature({
    paymentId: input.paymentId,
    gatewaySubscriptionId: row.gatewaySubscriptionId,
    signature: input.signature,
  });
  if (!genuine) {
    throw fieldErrors([
      { path: 'signature', code: 'invalid', message: 'This payment could not be verified.' },
    ]);
  }
  const approvedForLater =
    row.startsOn !== null && (row.status === 'AUTHENTICATED' || row.status === 'ACTIVE');
  return {
    activated: approvedForLater || (await isPaymentRecorded(ctx.db, companyId, input.paymentId)),
  };
}
