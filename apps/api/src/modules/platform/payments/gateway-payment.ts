/**
 * Recording a Razorpay charge (first payment or auto-renewal), called by the signed webhook inside
 * its own transaction. Same posting as a payment typed by the team (post-payment.ts).
 *
 * - `companyId`, seats and months come from our own `gateway_subscriptions` row, never the payload.
 * - Safe to repeat: a charge already recorded (even one the team cancelled since) answers
 *   `alreadyRecorded` and changes nothing.
 * - A renewal charged a little before its period starts is recorded for that next period when the
 *   number of users is unchanged. With another number of users the rules refuse it until the period
 *   starts (payment-plan.ts): that error is THROWN, so the webhook keeps the event as failed and
 *   tries it again later instead of storing a wrong seat count.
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
  const { row, alreadyRecorded } = await postPayment(tx, {
    companyId: input.companyId,
    kind: 'SUBSCRIPTION',
    seats: input.seats,
    months: input.months,
    amount: input.amount,
    receivedOn: input.receivedOn,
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
    today: indiaToday(input.now),
  });
  return { paymentId: row.id, alreadyRecorded };
}
