/**
 * Razorpay's two signatures, both HMAC-SHA256 in lower-case hex. Pure, no IO.
 *
 * - Checkout (subscriptions): `payment_id|subscription_id`, keyed with the API key SECRET. The
 *   subscription id must be the one stored on our side, not the one the browser sent.
 * - Webhook (`X-Razorpay-Signature`): the raw request body, byte for byte, keyed with the WEBHOOK
 *   secret. Parsing and re-serialising the body first would change the bytes and break it.
 *
 * Compared in constant time, so the answer time says nothing about how much of a guess was right.
 */
import { createHmac, timingSafeEqual } from 'node:crypto';

function hmacSha256(secret: string, message: string | Buffer): Buffer {
  return createHmac('sha256', secret).update(message).digest();
}

const SHA256_HEX = /^[0-9a-f]{64}$/;

function matches(expected: Buffer, signature: string): boolean {
  if (!SHA256_HEX.test(signature)) return false;
  return timingSafeEqual(expected, Buffer.from(signature, 'hex'));
}

export interface CheckoutSignatureInput {
  /** `pay_…` */
  paymentId: string;
  /** `sub_…`, read from our own row. */
  gatewaySubscriptionId: string;
  signature: string;
}

export function isValidCheckoutSignature(
  keySecret: string,
  { paymentId, gatewaySubscriptionId, signature }: CheckoutSignatureInput,
): boolean {
  return matches(hmacSha256(keySecret, `${paymentId}|${gatewaySubscriptionId}`), signature);
}

export function isValidWebhookSignature(
  webhookSecret: string,
  rawBody: Buffer,
  signature: string,
): boolean {
  return matches(hmacSha256(webhookSecret, rawBody), signature);
}
