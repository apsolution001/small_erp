/**
 * Posting a subscription payment: the ONE path for a payment typed by the team (`recordPayment`)
 * and a Razorpay charge (`recordGatewayPayment`), so both follow the same rules, numbering, GST and
 * audit. The caller owns the transaction; inside it:
 *
 *   1. lock the organization's `company_subscriptions` row: every write of one organization queues;
 *   2. a Razorpay charge that is already recorded stops here (Razorpay may deliver it twice, also
 *      at the same time: the second delivery waits for the lock, then finds the first one's row);
 *      a payment typed by the team is refused while an auto-renewal is live (owner 2026-12-29);
 *   3. apply the pure rules (payment-plan.ts) and split the GST out of the money received;
 *   4. take the `SUB-MMYY-NNNN` number, insert, write the new facts and the platform audit row.
 *
 * A refused rule throws before anything is written. The rules never refuse a Razorpay charge: that
 * money is already taken.
 */
import {
  SUBSCRIPTION_PAYMENT_PREFIX,
  type SubscriptionPaymentKind,
  type SubscriptionPaymentMode,
} from '@erp/shared';
import { changedFields } from '../../../core/audit/audit.js';
import { assertNoLiveAutoRenewal } from '../../../core/billing/auto-renewal.js';
import { nextPlatformDocumentNumber } from '../../../core/numbering/platform-numbering.service.js';
import {
  writePlatformAudit,
  type PlatformAuditActor,
} from '../../../core/platform/platform-audit.js';
import type { Tx } from '../../../db/client.js';
import {
  loadBillingSnapshot,
  updateBillingFacts,
  type BillingSnapshot,
} from '../platform-common/billing-snapshot.js';
import { planPayment, type PaymentPlan } from '../platform-common/payment-plan.js';
import type { PaymentRow } from '../platform-common/payment-rows.js';
import { gstColumns, gstOnPrice, loadPaymentParties } from './payment-gst.js';
import { findGatewayPayment, hasGatewayCharge, insertPayment } from './payments.repo.js';

/** Who filled the record (the matching columns of `subscription_payments`). */
export type PaymentOrigin =
  | { source: 'MANUAL'; createdBy: string }
  | { source: 'RAZORPAY'; gatewayPaymentId: string; gatewaySubscriptionId: string };

export interface PostPaymentInput {
  companyId: string;
  kind: SubscriptionPaymentKind;
  seats: number;
  months: number;
  /** The money received, GST included. */
  amount: string;
  receivedOn: string;
  mode: SubscriptionPaymentMode;
  reference: string | null;
  note: string | null;
  origin: PaymentOrigin;
  actor: PlatformAuditActor;
  now: Date;
  /** Today in India at `now`. */
  today: string;
}

export interface PostedPaymentResult {
  row: PaymentRow;
  /** True when this Razorpay charge was recorded before: nothing was written now. */
  alreadyRecorded: boolean;
}

async function findRecordedCharge(tx: Tx, input: PostPaymentInput): Promise<PaymentRow | null> {
  if (input.origin.source !== 'RAZORPAY') return null;
  const row = await findGatewayPayment(tx, input.origin.gatewayPaymentId);
  if (!row) return null;
  if (row.companyId !== input.companyId) {
    throw new Error(`Razorpay payment on ${row.number} is recorded for another organization`);
  }
  return row;
}

async function auditPosted(
  tx: Tx,
  input: PostPaymentInput,
  posted: { row: PaymentRow; plan: PaymentPlan; before: BillingSnapshot; suggested: string },
): Promise<void> {
  const { row, plan, before } = posted;
  await writePlatformAudit(tx, input.actor, {
    action: 'platform.payment.create',
    companyId: input.companyId,
    entityType: 'subscription_payment',
    entityId: row.id,
    changes: {
      number: { to: row.number },
      kind: { to: row.kind },
      seats: { to: row.seats },
      // A charge for a period that has not started, for another number of users than now.
      ...(plan.after.seats === row.seats ? {} : { seatsInUse: { to: plan.after.seats } }),
      months: { to: plan.months },
      periodFrom: { to: row.periodFrom },
      periodTo: { to: row.periodTo },
      amount: { to: row.amount },
      taxableAmount: { to: row.taxableAmount },
      suggestedAmount: { to: posted.suggested },
      receivedOn: { to: row.receivedOn },
      mode: { to: row.mode },
      reference: { to: row.reference },
      source: { to: row.source },
      subscription: changedFields(before.facts, plan.after),
    },
  });
}

/** What the rules must know about a Razorpay charge; a team payment is checked instead. */
async function chargeOf(tx: Tx, input: PostPaymentInput): Promise<{ first: boolean } | undefined> {
  if (input.origin.source === 'RAZORPAY') {
    return { first: !(await hasGatewayCharge(tx, input.origin.gatewaySubscriptionId)) };
  }
  await assertNoLiveAutoRenewal(tx, input.companyId);
  return undefined;
}

/** Records one payment and applies it to the subscription (see the file header). */
export async function postPayment(tx: Tx, input: PostPaymentInput): Promise<PostedPaymentResult> {
  const { companyId, kind, seats, months, receivedOn, today } = input;
  const before = await loadBillingSnapshot(tx, input.now, companyId, true);
  const recorded = await findRecordedCharge(tx, input);
  if (recorded) return { row: recorded, alreadyRecorded: true };

  const charge = await chargeOf(tx, input);
  const { facts, posted } = before;
  const plan = planPayment({ facts, posted, today, kind, seats, months, receivedOn, charge });
  const invoice = await loadPaymentParties(tx, companyId);
  const number = await nextPlatformDocumentNumber(tx, SUBSCRIPTION_PAYMENT_PREFIX, receivedOn);
  const row = await insertPayment(tx, {
    companyId,
    number,
    kind: plan.kind,
    seats: plan.seats,
    periodFrom: plan.periodFrom,
    periodTo: plan.periodTo,
    amount: input.amount,
    ...gstColumns(input.amount, invoice),
    receivedOn,
    mode: input.mode,
    reference: input.reference,
    note: input.note,
    ...input.origin,
  });
  await updateBillingFacts(tx, companyId, plan.after);
  const suggested = gstOnPrice(plan.suggestedAmount, invoice).totalAmount;
  await auditPosted(tx, input, { row, plan, before, suggested });
  return { row, alreadyRecorded: false };
}
