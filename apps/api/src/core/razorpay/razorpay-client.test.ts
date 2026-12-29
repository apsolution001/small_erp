/**
 * The plain-fetch Razorpay client, with `fetch` replaced: what is sent, what is accepted back, how
 * failures look, and that no error carries a key. Nothing leaves the machine.
 */
import { afterEach, describe, expect, it, vi } from 'vitest';
import { createRazorpayClient, isFinishedAtRazorpay, RazorpayError } from './razorpay-client.js';

const KEYS = {
  keyId: 'rzp_test_Key1',
  keySecret: 'key-secret-never-shown',
  webhookSecret: 'webhook-secret-never-shown',
};

interface Sent {
  url: string;
  method: string;
  headers: Record<string, string>;
  body: unknown;
}

/** Answers the calls in order with `[status, body]`; returns what was sent. */
function stubFetch(...answers: [number, unknown][]): Sent[] {
  const sent: Sent[] = [];
  vi.stubGlobal('fetch', (url: string, init: RequestInit) => {
    sent.push({
      url,
      method: init.method ?? 'GET',
      headers: init.headers as Record<string, string>,
      body: typeof init.body === 'string' ? (JSON.parse(init.body) as unknown) : undefined,
    });
    const [status, body] = answers[sent.length - 1] ?? [500, {}];
    const text = typeof body === 'string' ? body : JSON.stringify(body);
    return Promise.resolve(new Response(text, { status }));
  });
  return sent;
}

const failureOf = (work: Promise<unknown>): Promise<unknown> =>
  work.then(
    () => {
      throw new Error('expected a failure');
    },
    (error: unknown) => error,
  );

const client = createRazorpayClient(KEYS);

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('positive cases', () => {
  it('creates a yearly plan with basic auth and the amount in paise', async () => {
    const sent = stubFetch([200, { id: 'plan_1', extra: 'ignored' }]);
    const plan = await client.createPlan({ interval: 'YEARLY', amountPaise: 283_200, name: 'Y' });
    expect(plan).toEqual({ id: 'plan_1' });
    expect(sent[0]?.url).toBe('https://api.razorpay.com/v1/plans');
    expect(sent[0]?.headers.authorization).toBe(
      `Basic ${Buffer.from('rzp_test_Key1:key-secret-never-shown').toString('base64')}`,
    );
    expect(sent[0]?.body).toEqual({
      period: 'yearly',
      interval: 1,
      item: { name: 'Y', amount: 283_200, currency: 'INR' },
    });
  });

  it('creates a subscription that starts later with start_at in seconds', async () => {
    const sent = stubFetch([200, { id: 'sub_1', status: 'created' }]);
    await client.createSubscription({
      gatewayPlanId: 'plan_1',
      totalCount: 120,
      startAt: new Date('2027-06-01T06:00:00+05:30'),
      notes: { company_id: 'c1' },
    });
    expect(sent[0]?.body).toEqual({
      plan_id: 'plan_1',
      total_count: 120,
      quantity: 1,
      customer_notify: true,
      start_at: Date.UTC(2027, 5, 1, 0, 30) / 1000,
      notes: { company_id: 'c1' },
    });
  });

  it('finds captured and authorized payments through the invoices and their orders', async () => {
    const sent = stubFetch(
      [
        200,
        {
          items: [
            { status: 'paid', payment_id: 'pay_paid', order_id: 'order_1' },
            { status: 'issued', payment_id: null, order_id: 'order_2' },
          ],
        },
      ],
      [
        200,
        {
          items: [
            { id: 'pay_failed', status: 'failed' },
            { id: 'pay_bank', status: 'authorized' },
            { id: 'pay_done', status: 'captured' },
          ],
        },
      ],
    );
    await expect(client.findTakenPaymentIds('sub_1')).resolves.toEqual([
      'pay_paid',
      'pay_bank',
      'pay_done',
    ]);
    expect(sent.map((call) => `${call.method} ${call.url}`)).toEqual([
      'GET https://api.razorpay.com/v1/invoices?subscription_id=sub_1',
      'GET https://api.razorpay.com/v1/orders/order_2/payments',
    ]);
  });

  it('cancels at once, not at the end of the cycle', async () => {
    const sent = stubFetch([200, { id: 'sub_1', status: 'cancelled' }]);
    await client.cancelSubscription('sub_1');
    expect(sent).toHaveLength(1);
    expect(sent[0]?.url).toBe('https://api.razorpay.com/v1/subscriptions/sub_1/cancel');
    expect(sent[0]?.body).toEqual({ cancel_at_cycle_end: false });
  });
});

describe('negative cases', () => {
  it('turns an error answer into a RazorpayError with the status and no key in it', async () => {
    stubFetch([401, { error: { description: 'Authentication failed' } }]);
    const error = await failureOf(client.fetchSubscription('sub_1'));
    expect(error).toBeInstanceOf(RazorpayError);
    expect(error).toMatchObject({ status: 401 });
    const text = `${String(error)} ${JSON.stringify(error)} ${(error as Error).stack ?? ''}`;
    expect(text).toContain('Authentication failed');
    expect(text).not.toContain(KEYS.keySecret);
    expect(text).not.toContain(Buffer.from(`${KEYS.keyId}:${KEYS.keySecret}`).toString('base64'));
  });

  it('turns a network failure into a RazorpayError without a status', async () => {
    vi.stubGlobal('fetch', () => Promise.reject(new TypeError('fetch failed')));
    const error = await failureOf(client.fetchSubscription('sub_1'));
    expect(error).toBeInstanceOf(RazorpayError);
    expect(error).toMatchObject({ status: null });
  });

  it('refuses an answer that is not JSON or has the wrong id', async () => {
    stubFetch([200, '<html>gateway</html>'], [200, { id: 'order_1' }]);
    const input = { interval: 'MONTHLY', amountPaise: 1, name: 'M' } as const;
    await expect(client.createPlan(input)).rejects.toBeInstanceOf(RazorpayError);
    await expect(client.createPlan(input)).rejects.toBeInstanceOf(RazorpayError);
  });

  it('keeps the cancel failure when the subscription is still running', async () => {
    stubFetch(
      [400, { error: { description: 'Cannot cancel' } }],
      [200, { id: 'sub_1', status: 'active' }],
    );
    await expect(client.cancelSubscription('sub_1')).rejects.toMatchObject({ status: 400 });
  });

  it('fails instead of saying "no payment" when an order cannot be read', async () => {
    stubFetch([200, { items: [{ status: 'issued', order_id: 'order_1' }] }], [500, {}]);
    await expect(client.findTakenPaymentIds('sub_1')).rejects.toBeInstanceOf(RazorpayError);
  });

  it('does not ask again or hide a server error of a cancel', async () => {
    const sent = stubFetch([500, {}]);
    await expect(client.cancelSubscription('sub_1')).rejects.toMatchObject({ status: 500 });
    expect(sent).toHaveLength(1);
  });
});

describe('edge cases', () => {
  it('succeeds when Razorpay says the subscription is already cancelled', async () => {
    const sent = stubFetch(
      [400, { error: { description: 'Subscription is not cancellable' } }],
      [200, { id: 'sub_1', status: 'cancelled' }],
    );
    await expect(client.cancelSubscription('sub_1')).resolves.toBeUndefined();
    expect(sent.map((call) => call.method)).toEqual(['POST', 'GET']);
  });

  it('finds no payment when there is no invoice, no order or only failed and open ones', async () => {
    stubFetch(
      [200, { items: [] }],
      [200, { items: [{ status: 'issued' }] }],
      [200, { items: [{ status: 'issued', order_id: 'order_1' }] }],
      [
        200,
        {
          items: [
            { id: 'pay_1', status: 'failed' },
            { id: 'pay_2', status: 'created' },
          ],
        },
      ],
    );
    await expect(client.findTakenPaymentIds('sub_1')).resolves.toEqual([]);
    await expect(client.findTakenPaymentIds('sub_1')).resolves.toEqual([]);
    await expect(client.findTakenPaymentIds('sub_1')).resolves.toEqual([]);
  });

  it('leaves start_at out when the charge is at once', async () => {
    const sent = stubFetch([200, { id: 'sub_1', status: 'created' }]);
    await client.createSubscription({
      gatewayPlanId: 'plan_1',
      totalCount: 10,
      startAt: null,
      notes: {},
    });
    expect(sent[0]?.body).not.toHaveProperty('start_at');
  });

  it('encodes an id so it cannot change the path', async () => {
    const sent = stubFetch([200, { id: 'sub_1', status: 'created' }]);
    await client.fetchSubscription('../plans');
    expect(sent[0]?.url).toBe('https://api.razorpay.com/v1/subscriptions/..%2Fplans');
  });

  it('treats only cancelled, completed and expired as finished', () => {
    for (const status of ['cancelled', 'completed', 'expired']) {
      expect(isFinishedAtRazorpay(status)).toBe(true);
    }
    for (const status of ['created', 'authenticated', 'active', 'pending', 'halted', '']) {
      expect(isFinishedAtRazorpay(status)).toBe(false);
    }
  });
});
