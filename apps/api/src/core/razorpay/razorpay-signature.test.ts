/**
 * Razorpay's two HMAC-SHA256 signatures (checkout and webhook). Expected values are computed here
 * with `node:crypto`, not by the code under test.
 */
import { createHmac } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { isValidCheckoutSignature, isValidWebhookSignature } from './razorpay-signature.js';

const SECRET = 'test-secret';
const sign = (secret: string, message: string | Buffer) =>
  createHmac('sha256', secret).update(message).digest('hex');

const checkout = { paymentId: 'pay_A1', gatewaySubscriptionId: 'sub_B2' };
const goodCheckout = sign(SECRET, 'pay_A1|sub_B2');
const body = Buffer.from('{"event":"subscription.charged",  "name":"रमेश"}', 'utf8');

describe('positive cases', () => {
  it('accepts a checkout signature over the payment id, a bar and the subscription id', () => {
    expect(isValidCheckoutSignature(SECRET, { ...checkout, signature: goodCheckout })).toBe(true);
  });

  it('accepts a webhook signature over the exact bytes of the body', () => {
    expect(isValidWebhookSignature(SECRET, body, sign(SECRET, body))).toBe(true);
  });
});

describe('negative cases', () => {
  it('refuses a checkout signature made with another secret', () => {
    const signature = sign('other', 'pay_A1|sub_B2');
    expect(isValidCheckoutSignature(SECRET, { ...checkout, signature })).toBe(false);
  });

  it('refuses a checkout signature of another payment or another subscription', () => {
    const signature = goodCheckout;
    expect(isValidCheckoutSignature(SECRET, { ...checkout, paymentId: 'pay_X', signature })).toBe(
      false,
    );
    expect(
      isValidCheckoutSignature(SECRET, { ...checkout, gatewaySubscriptionId: 'sub_X', signature }),
    ).toBe(false);
  });

  it('refuses a checkout signature with the two ids in the wrong order', () => {
    const signature = sign(SECRET, 'sub_B2|pay_A1');
    expect(isValidCheckoutSignature(SECRET, { ...checkout, signature })).toBe(false);
  });

  it('refuses a webhook body that was parsed and written again, so the bytes differ', () => {
    const signature = sign(SECRET, body);
    const rewritten = Buffer.from(JSON.stringify(JSON.parse(body.toString('utf8'))), 'utf8');
    expect(rewritten.equals(body)).toBe(false);
    expect(isValidWebhookSignature(SECRET, rewritten, signature)).toBe(false);
  });
});

describe('edge cases', () => {
  it('refuses an empty, short, long, upper-case or non-hex signature without throwing', () => {
    const good = sign(SECRET, body);
    for (const signature of [
      '',
      good.slice(0, 63),
      `${good}0`,
      good.toUpperCase(),
      'z'.repeat(64),
      ` ${good}`,
    ]) {
      expect(isValidWebhookSignature(SECRET, body, signature)).toBe(false);
    }
  });

  it('checks an empty body like any other body', () => {
    const empty = Buffer.alloc(0);
    expect(isValidWebhookSignature(SECRET, empty, sign(SECRET, empty))).toBe(true);
    expect(isValidWebhookSignature(SECRET, empty, sign(SECRET, body))).toBe(false);
  });
});
