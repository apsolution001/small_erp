/**
 * The parts of a Razorpay webhook we use (razorpay.com/docs/webhooks/payloads/subscriptions,
 * checked 2026-12-29), and the pure rules that turn them into our own values.
 *
 * The envelope is checked loosely so every signed event can be stored; the parts an event needs are
 * checked when it is processed, so an unexpected one is kept as FAILED instead of being lost.
 */
import type { GatewaySubscriptionStatus, SubscriptionPaymentMode } from '@erp/shared';
import { z } from 'zod';

export const gatewayEnvelopeSchema = z.looseObject({
  event: z.string().min(1).max(100),
  /** When the event happened, in seconds. Deliveries may arrive in another order. */
  created_at: z.int().nonnegative(),
});
export type GatewayEnvelope = z.infer<typeof gatewayEnvelopeSchema>;

export const subscriptionPartSchema = z.object({
  payload: z.object({ subscription: z.object({ entity: z.object({ id: z.string().min(1) }) }) }),
});

export const paymentPartSchema = z.object({
  payload: z.object({
    payment: z.object({
      entity: z.object({
        id: z.string().startsWith('pay_'),
        /** Paise. */
        amount: z.int().positive(),
        currency: z.string(),
        method: z.string(),
        /** Seconds. */
        created_at: z.int().positive(),
      }),
    }),
  }),
});

export const CHARGED_EVENT = 'subscription.charged';
/** Razorpay has stopped trying to charge. */
export const HALTED_EVENT = 'subscription.halted';

/** The state each event means. Every other event is stored and ignored. */
const EVENT_STATUS = new Map<string, GatewaySubscriptionStatus>([
  ['subscription.authenticated', 'AUTHENTICATED'],
  ['subscription.activated', 'ACTIVE'],
  [CHARGED_EVENT, 'ACTIVE'],
  ['subscription.pending', 'PENDING'],
  [HALTED_EVENT, 'HALTED'],
  ['subscription.cancelled', 'CANCELLED'],
  ['subscription.completed', 'COMPLETED'],
]);

export function statusOfEvent(type: string): GatewaySubscriptionStatus | undefined {
  return EVENT_STATUS.get(type);
}

/**
 * The state after an event. A finished subscription stays finished, and an approval only counts for
 * one that is still waiting (it may arrive after the first charge).
 */
export function nextStatus(
  current: GatewaySubscriptionStatus,
  target: GatewaySubscriptionStatus,
): GatewaySubscriptionStatus {
  if (current === 'CANCELLED' || current === 'COMPLETED') return current;
  if (target === 'AUTHENTICATED' && current !== 'CREATED') return current;
  return target;
}

export function paymentModeOf(method: string): SubscriptionPaymentMode {
  if (method === 'upi') return 'UPI';
  if (method === 'card') return 'CARD';
  return 'BANK';
}
