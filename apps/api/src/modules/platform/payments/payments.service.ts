/**
 * Recording and cancelling subscription payments (owner decisions 2026-12-15). Every write is ONE
 * platform transaction (`app.db.transaction`, never `withTenant`):
 *
 *   1. lock the organization's `company_subscriptions` row (`forUpdate`): two team members saving
 *      for one organization queue instead of racing on `paid_until` / `seats`;
 *   2. read its POSTED payments and apply the pure rules (payment-plan.ts);
 *   3. take the `SUB-MMYY-NNNN` number (month of the received date) in the same transaction, so a
 *      rolled-back save uses no number;
 *   4. insert / cancel the payment, write the new facts, and the platform audit row.
 *
 * The quote runs the same rules without the lock and without writing.
 */
import {
  monthlyPrice,
  SUBSCRIPTION_PAYMENT_PREFIX,
  type PlatformPaymentQuote,
  type SubscriptionPayment,
  type SubscriptionPaymentKind,
  type SubscriptionPaymentValues,
} from '@erp/shared';
import { changedFields } from '../../../core/audit/audit.js';
import { AppError } from '../../../core/http/app-error.js';
import { nextPlatformDocumentNumber } from '../../../core/numbering/platform-numbering.service.js';
import { writePlatformAudit } from '../../../core/platform/platform-audit.js';
import { loadBillingSnapshot, updateBillingFacts } from '../platform-common/billing-snapshot.js';
import { planCancel, planPayment, type PaymentPlan } from '../platform-common/payment-plan.js';
import { toSubscriptionPayment } from '../platform-common/payment-rows.js';
import type { PlatformServiceContext } from '../platform-common/platform-context.js';
import { cancelPaymentRow, findPayment, insertPayment } from './payments.repo.js';

export const PAYMENT_NOT_FOUND = 'This payment was not found.';

export interface QuoteRequest {
  kind: SubscriptionPaymentKind;
  seats: number;
  months: number;
  receivedOn?: string | undefined;
}

function toQuote(plan: PaymentPlan): PlatformPaymentQuote {
  return {
    kind: plan.kind,
    seats: plan.seats,
    months: plan.months,
    amount: plan.suggestedAmount,
    receivedOn: plan.receivedOn,
    periodFrom: plan.periodFrom,
    periodTo: plan.periodTo,
    monthlyPrice: monthlyPrice(plan.seats),
    currentSeats: plan.currentSeats,
    startsNewPeriod: plan.startsNewPeriod,
    proRata: plan.proRata,
  };
}

/** The quote: what the payment would cover and the suggested amount. Writes nothing. */
export async function quotePayment(
  ctx: PlatformServiceContext,
  companyId: string,
  request: QuoteRequest,
): Promise<PlatformPaymentQuote> {
  const snapshot = await ctx.db.transaction(
    (tx) => loadBillingSnapshot(tx, ctx.now, companyId, false),
    { accessMode: 'read only' },
  );
  const plan = planPayment({
    facts: snapshot.facts,
    posted: snapshot.posted,
    today: ctx.today,
    kind: request.kind,
    seats: request.seats,
    months: request.months,
    receivedOn: request.receivedOn ?? ctx.today,
  });
  return toQuote(plan);
}

/** Records a payment typed by the team and applies it to the subscription. */
export async function recordPayment(
  ctx: PlatformServiceContext,
  companyId: string,
  input: SubscriptionPaymentValues,
): Promise<SubscriptionPayment> {
  return ctx.db.transaction(async (tx) => {
    const snapshot = await loadBillingSnapshot(tx, ctx.now, companyId, true);
    const plan = planPayment({
      facts: snapshot.facts,
      posted: snapshot.posted,
      today: ctx.today,
      kind: input.kind,
      seats: input.seats,
      months: input.months,
      receivedOn: input.receivedOn,
    });
    const number = await nextPlatformDocumentNumber(
      tx,
      SUBSCRIPTION_PAYMENT_PREFIX,
      input.receivedOn,
    );
    const row = await insertPayment(tx, {
      companyId,
      number,
      kind: plan.kind,
      seats: plan.seats,
      periodFrom: plan.periodFrom,
      periodTo: plan.periodTo,
      amount: input.amount,
      receivedOn: input.receivedOn,
      mode: input.mode,
      reference: input.reference,
      note: input.note,
      createdBy: ctx.platformUserId,
    });
    await updateBillingFacts(tx, companyId, plan.after);
    await writePlatformAudit(tx, ctx.actor, {
      action: 'platform.payment.create',
      companyId,
      entityType: 'subscription_payment',
      entityId: row.id,
      changes: {
        number: { to: row.number },
        kind: { to: row.kind },
        seats: { to: row.seats },
        months: { to: plan.months },
        periodFrom: { to: row.periodFrom },
        periodTo: { to: row.periodTo },
        amount: { to: row.amount },
        suggestedAmount: { to: plan.suggestedAmount },
        receivedOn: { to: row.receivedOn },
        mode: { to: row.mode },
        reference: { to: row.reference },
        subscription: changedFields(snapshot.facts, plan.after),
      },
    });
    return toSubscriptionPayment(row);
  });
}

/** Cancels a POSTED payment (reason required) and works the subscription out again. */
export async function cancelPayment(
  ctx: PlatformServiceContext,
  companyId: string,
  paymentId: string,
  reason: string,
): Promise<SubscriptionPayment> {
  return ctx.db.transaction(async (tx) => {
    const snapshot = await loadBillingSnapshot(tx, ctx.now, companyId, true);
    const existing = await findPayment(tx, companyId, paymentId);
    if (!existing) throw new AppError('not_found', PAYMENT_NOT_FOUND);
    const target = snapshot.posted.find((p) => p.id === paymentId);
    if (!target) throw new AppError('not_allowed', 'This payment is already cancelled.');
    const after = planCancel({
      facts: snapshot.facts,
      posted: snapshot.posted,
      target,
      today: ctx.today,
    });
    const row = await cancelPaymentRow(tx, paymentId, {
      at: ctx.now,
      by: ctx.platformUserId,
      reason,
    });
    // The subscription row lock serialises every write of this organization, so the payment is
    // still POSTED here; a miss is a fault, not a race to report to the user.
    if (!row) throw new Error(`Payment ${paymentId} was not POSTED under the subscription lock`);
    await updateBillingFacts(tx, companyId, after);
    await writePlatformAudit(tx, ctx.actor, {
      action: 'platform.payment.cancel',
      companyId,
      entityType: 'subscription_payment',
      entityId: row.id,
      changes: {
        number: { to: row.number },
        status: { from: 'POSTED', to: 'CANCELLED' },
        reason: { to: reason },
        subscription: changedFields(snapshot.facts, after),
      },
    });
    return toSubscriptionPayment(row);
  });
}
