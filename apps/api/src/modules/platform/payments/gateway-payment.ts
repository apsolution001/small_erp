/**
 * Recording a Razorpay charge (first payment or auto-renewal), called by the signed webhook inside
 * its own transaction. Same posting as a payment typed by the team (post-payment.ts).
 *
 * - `companyId`, seats and months come from our own `gateway_subscriptions` row, never the payload.
 * - Safe to repeat: a charge already recorded (even one the team cancelled since) answers
 *   `alreadyRecorded` and changes nothing.
 * - The money is taken, so no business rule refuses it: a charge for another number of users before
 *   its period starts is recorded for that period, and the organization keeps the higher number
 *   (payment-plan.ts). Only a fault stops it: the seller's GST details missing, or a charge id that
 *   belongs to another organization. The webhook keeps that event and tries it again.
 * - The first charge of a Razorpay subscription paid in grace starts a new period on that day.
 * - The received date is never after today, should Razorpay's clock be a moment ahead at midnight.
 * - No platform user acts, so the audit row has a null user and no client (a server action).
 */
import { indiaToday, type SubscriptionPaymentMode } from '@erp/shared';
import type { PlatformAuditActor } from '../../../core/platform/platform-audit.js';
import type { Tx } from '../../../db/client.js';
import { postPayment } from './post-payment.js';

const SYSTEM_ACTOR: PlatformAuditActor = {
  platformUserId: null,
  client: { ip: null, userAgent: null, requestId: null },
};

export interface GatewayPaymentInput {
  companyId: string;
  /** Id of our `gateway_subscriptions` row (not Razorpay's `sub_…`). */
  gatewaySubscriptionRowId: string;
  /** Razorpay's `pay_…`. */
  gatewayPaymentId: string;
  seats: number;
  months: number;
  /** The money charged, GST included. */
  amount: string;
  /** India date of the charge. */
  receivedOn: string;
  mode: SubscriptionPaymentMode;
  now: Date;
}

export async function recordGatewayPayment(
  tx: Tx,
  input: GatewayPaymentInput,
): Promise<{ paymentId: string; alreadyRecorded: boolean }> {
  const today = indiaToday(input.now);
  const { row, alreadyRecorded } = await postPayment(tx, {
    companyId: input.companyId,
    kind: 'SUBSCRIPTION',
    seats: input.seats,
    months: input.months,
    amount: input.amount,
    receivedOn: input.receivedOn > today ? today : input.receivedOn,
    mode: input.mode,
    reference: input.gatewayPaymentId,
    note: null,
    origin: {
      source: 'RAZORPAY',
      gatewayPaymentId: input.gatewayPaymentId,
      gatewaySubscriptionId: input.gatewaySubscriptionRowId,
    },
    actor: SYSTEM_ACTOR,
    now: input.now,
    today,
  });
  return { paymentId: row.id, alreadyRecorded };
}
