/**
 * Starting and confirming an online payment, on the test database with a fake Razorpay: what is
 * created and saved, what is replaced or refused, two checkouts at once, and `confirm`.
 */
import { addDaysIso, apiErrorBodySchema, indiaToday } from '@erp/shared';
import type { FastifyInstance } from 'fastify';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { buildTestApp, createLogCollector } from '../../../core/testing.js';
import {
  acquireTestDatabase,
  DB_HOOK_TIMEOUT_MS,
  testDatabaseUrl,
  type TestDatabase,
} from '../../../db/testing/test-database.js';
import {
  auditActionsOf,
  chargedEvent,
  CHECKOUT_URL,
  checkoutSignature,
  CONFIRM_URL,
  deliver,
  FAKE_KEY_ID,
  FAKE_KEY_SECRET,
  FAKE_WEBHOOK_SECRET,
  FakeRazorpay,
  gatewayRow,
  gatewayRowsOf,
  hmacHex,
  newPayingOrg,
  paymentsOf,
  saveSellerSettings,
  setFacts,
  setGatewayStatus,
  startTestCheckout,
  type PayingOrg,
} from './checkout-test-support.js';

const MONTHLY = { seats: 1, interval: 'MONTHLY' };

function errorOf(response: { json: () => unknown }) {
  return apiErrorBodySchema.parse(response.json()).error;
}

const confirm = (org: PayingOrg, subscriptionId: string, paymentId: string, signature?: string) =>
  org.browser.post(CONFIRM_URL, {
    paymentId,
    gatewaySubscriptionId: subscriptionId,
    signature: signature ?? checkoutSignature(paymentId, subscriptionId),
  });

describe.skipIf(testDatabaseUrl() === null)('checkout (needs the test database)', () => {
  let tdb: TestDatabase;
  let app: FastifyInstance;
  const razorpay = new FakeRazorpay();
  const logs = createLogCollector();

  beforeAll(async () => {
    tdb = await acquireTestDatabase();
    app = await buildTestApp({
      env: { RATE_LIMIT_MAX: '100000', LOG_LEVEL: 'info' },
      deps: { db: tdb.handle, razorpay, logStream: logs.stream },
    });
    await app.ready();
    await saveSellerSettings(app);
  }, DB_HOOK_TIMEOUT_MS);

  beforeEach(() => {
    razorpay.down.clear();
    razorpay.beforeSubscription = null;
  });

  afterAll(async () => {
    await app.close();
    await tdb.release();
  });

  describe('positive cases', () => {
    it('creates the subscription at Razorpay, saves it and returns what Checkout needs', async () => {
      const org = await newPayingOrg(app);
      const session = await startTestCheckout(org);
      expect(session).toMatchObject({
        keyId: FAKE_KEY_ID,
        quote: { totalAmount: '236.00', startsOn: null },
        prefill: { name: 'Test Admin', email: 'accounts@customer.example.com', contact: null },
      });
      const sent = razorpay.subscriptions.at(-1);
      expect(sent).toMatchObject({
        id: session.gatewaySubscriptionId,
        totalCount: 120,
        startAt: null,
        notes: { company_id: org.companyId },
      });
      expect(await gatewayRow(app, session.gatewaySubscriptionId)).toMatchObject({
        companyId: org.companyId,
        status: 'CREATED',
        interval: 'MONTHLY',
        seats: 1,
        totalAmount: '236.00',
        startsOn: null,
      });
      expect(await auditActionsOf(app, org.companyId)).toContain(
        'settings.subscription.checkout.start',
      );
      expect(await paymentsOf(app, org.companyId)).toEqual([]);
    });

    it('creates one Razorpay plan per price and reuses it for the next organization', async () => {
      const first = await newPayingOrg(app);
      const second = await newPayingOrg(app);
      const before = razorpay.plans.length;
      await startTestCheckout(first, 17);
      await startTestCheckout(second, 17);
      expect(razorpay.plans.slice(before)).toMatchObject([
        { interval: 'MONTHLY', amountPaise: 118_000 },
      ]);
      expect(razorpay.subscriptions.at(-1)?.gatewayPlanId).toBe(razorpay.plans.at(-1)?.id);
      await startTestCheckout(second, 17, 'YEARLY');
      expect(razorpay.plans.at(-1)).toMatchObject({ interval: 'YEARLY', amountPaise: 1_416_000 });
      expect(razorpay.subscriptions.at(-1)?.totalCount).toBe(10);
    });

    it('asks Razorpay to charge an active company on the day after its paid time', async () => {
      const org = await newPayingOrg(app);
      const paidUntil = addDaysIso(indiaToday(new Date()), 10);
      await setFacts(app, org.companyId, { paidUntil, billingAnchorDay: 1 });
      const session = await startTestCheckout(org);
      const startsOn = addDaysIso(paidUntil, 1);
      expect(session.quote.startsOn).toBe(startsOn);
      expect(razorpay.subscriptions.at(-1)?.startAt).toEqual(
        new Date(`${startsOn}T06:00:00+05:30`),
      );
      expect((await gatewayRow(app, session.gatewaySubscriptionId)).startsOn).toBe(startsOn);
    });

    it('confirms a good signature, and says activated once the webhook recorded it', async () => {
      const org = await newPayingOrg(app);
      const { gatewaySubscriptionId: id } = await startTestCheckout(org);
      const waiting = await confirm(org, id, 'pay_Confirm1');
      expect(waiting.statusCode, waiting.body).toBe(200);
      expect(waiting.json()).toEqual({ activated: false });
      const event = chargedEvent({ subscriptionId: id, paymentId: 'pay_Confirm1' });
      expect((await deliver(app, 'evt_confirm_1', event)).statusCode).toBe(200);
      expect((await confirm(org, id, 'pay_Confirm1')).json()).toEqual({ activated: true });
    });
  });

  describe('negative cases', () => {
    it('refuses to start without saved billing details and creates nothing', async () => {
      const org = await newPayingOrg(app, { details: false });
      const before = razorpay.subscriptions.length;
      const response = await org.browser.post(CHECKOUT_URL, MONTHLY);
      expect(response.statusCode, response.body).toBe(409);
      expect(errorOf(response).message).toBe('Save your billing details first, then pay.');
      expect(razorpay.subscriptions).toHaveLength(before);
      expect(await gatewayRowsOf(app, org.companyId)).toEqual([]);
    });

    it('refuses a second auto-renewal while one is running and calls nothing', async () => {
      for (const status of ['AUTHENTICATED', 'ACTIVE']) {
        const org = await newPayingOrg(app);
        const { gatewaySubscriptionId: id } = await startTestCheckout(org);
        await setGatewayStatus(app, id, status);
        const before = razorpay.subscriptions.length;
        const response = await org.browser.post(CHECKOUT_URL, MONTHLY);
        expect(response.statusCode, response.body).toBe(409);
        expect(errorOf(response).message).toContain('Turn off auto-renewal first');
        expect(razorpay.subscriptions).toHaveLength(before);
        expect(razorpay.cancelled).not.toContain(id);
      }
    });

    it('never replaces a checkout the customer already approved at Razorpay', async () => {
      const org = await newPayingOrg(app);
      const { gatewaySubscriptionId: id } = await startTestCheckout(org);
      razorpay.statuses.set(id, 'authenticated');
      const before = razorpay.subscriptions.length;
      const response = await org.browser.post(CHECKOUT_URL, MONTHLY);
      expect(response.statusCode, response.body).toBe(409);
      expect(errorOf(response).message).toContain('being confirmed');
      expect((await gatewayRow(app, id)).status).toBe('AUTHENTICATED');
      expect(razorpay.cancelled).not.toContain(id);
      expect(razorpay.subscriptions).toHaveLength(before);
    });

    it('never cancels a checkout whose payment is at the bank or captured but not recorded', async () => {
      for (const status of ['CREATED', 'PENDING']) {
        const org = await newPayingOrg(app);
        const { gatewaySubscriptionId: id } = await startTestCheckout(org);
        await setGatewayStatus(app, id, status);
        razorpay.statuses.set(id, status.toLowerCase());
        razorpay.taken.set(id, ['pay_OnTheWay']);
        const before = razorpay.subscriptions.length;
        const response = await org.browser.post(CHECKOUT_URL, MONTHLY);
        expect(response.statusCode, response.body).toBe(409);
        expect(errorOf(response)).toMatchObject({
          code: 'not_allowed',
          message: 'A payment is being confirmed. Wait a minute.',
        });
        expect(razorpay.cancelled).not.toContain(id);
        expect((await gatewayRow(app, id)).status).toBe(status);
        expect(razorpay.subscriptions).toHaveLength(before);
      }
    });

    it('answers 503 with a plain message when Razorpay is down and saves nothing', async () => {
      for (const call of ['createPlan', 'createSubscription'] as const) {
        const org = await newPayingOrg(app);
        razorpay.down.add(call);
        // A price no other test uses, so the plan has to be created.
        const seats = call === 'createPlan' ? 23 : 24;
        const response = await org.browser.post(CHECKOUT_URL, { seats, interval: 'MONTHLY' });
        razorpay.down.clear();
        expect(response.statusCode, response.body).toBe(503);
        expect(errorOf(response).code).toBe('service_unavailable');
        expect(response.body).not.toContain('TimeoutError');
        expect(await gatewayRowsOf(app, org.companyId)).toEqual([]);
      }
    });

    it('keeps the old checkout when Razorpay cannot be asked about it', async () => {
      for (const call of ['fetchSubscription', 'findTakenPaymentIds'] as const) {
        const org = await newPayingOrg(app);
        const { gatewaySubscriptionId: id } = await startTestCheckout(org);
        razorpay.down.add(call);
        const response = await org.browser.post(CHECKOUT_URL, MONTHLY);
        razorpay.down.clear();
        expect(response.statusCode, response.body).toBe(503);
        expect((await gatewayRow(app, id)).status).toBe('CREATED');
        expect(await gatewayRowsOf(app, org.companyId)).toHaveLength(1);
      }
    });

    it('rejects a wrong signature and changes nothing', async () => {
      const org = await newPayingOrg(app);
      const { gatewaySubscriptionId: id } = await startTestCheckout(org);
      const signatures = [
        'a'.repeat(64),
        hmacHex(FAKE_WEBHOOK_SECRET, `pay_Bad|${id}`),
        checkoutSignature('pay_Other', id),
      ];
      for (const signature of signatures) {
        const response = await confirm(org, id, 'pay_Bad', signature);
        expect(response.statusCode, response.body).toBe(400);
        expect(errorOf(response).details?.fields).toMatchObject([{ path: 'signature' }]);
        expect(response.body).not.toContain(signature);
      }
      expect((await gatewayRow(app, id)).status).toBe('CREATED');
      expect(await paymentsOf(app, org.companyId)).toEqual([]);
    });

    it("answers 404 for another organization's subscription id, even with a good signature", async () => {
      const a = await newPayingOrg(app, { name: 'Org A' });
      const b = await newPayingOrg(app, { name: 'Org B' });
      const { gatewaySubscriptionId: id } = await startTestCheckout(a);
      const response = await confirm(b, id, 'pay_Cross');
      expect(response.statusCode, response.body).toBe(404);
      expect(errorOf(response).code).toBe('not_found');
      expect((await confirm(b, 'sub_DoesNotExist', 'pay_Cross')).statusCode).toBe(404);
    });

    it('refuses ids and a signature of the wrong shape', async () => {
      const org = await newPayingOrg(app);
      const good = {
        paymentId: 'pay_1',
        gatewaySubscriptionId: 'sub_1',
        signature: 'a'.repeat(64),
      };
      for (const change of [
        { paymentId: 'order_1' },
        { gatewaySubscriptionId: 'sub_1/../x' },
        { signature: 'A'.repeat(64) },
        { signature: undefined },
      ]) {
        const response = await org.browser.post(CONFIRM_URL, { ...good, ...change });
        expect(response.statusCode, JSON.stringify(change)).toBe(400);
      }
    });
  });

  describe('edge cases', () => {
    it('replaces an unfinished or a failed checkout, cancelling the old one first', async () => {
      for (const status of ['CREATED', 'PENDING', 'HALTED']) {
        const org = await newPayingOrg(app);
        const { gatewaySubscriptionId: old } = await startTestCheckout(org);
        await setGatewayStatus(app, old, status);
        razorpay.statuses.set(old, status.toLowerCase());
        const next = await startTestCheckout(org);
        expect(razorpay.cancelled).toContain(old);
        expect((await gatewayRow(app, old)).status).toBe('CANCELLED');
        expect((await gatewayRow(app, next.gatewaySubscriptionId)).status).toBe('CREATED');
      }
    });

    it('replaces a failed auto-renewal whose earlier payments are all recorded', async () => {
      const org = await newPayingOrg(app);
      const { gatewaySubscriptionId: old } = await startTestCheckout(org);
      const event = chargedEvent({ subscriptionId: old, paymentId: 'pay_EarlierCycle' });
      expect((await deliver(app, 'evt_earlier_cycle', event)).statusCode).toBe(200);
      await setGatewayStatus(app, old, 'PENDING');
      razorpay.statuses.set(old, 'pending');
      razorpay.taken.set(old, ['pay_EarlierCycle']);
      const next = await startTestCheckout(org);
      expect(razorpay.cancelled).toContain(old);
      expect((await gatewayRow(app, next.gatewaySubscriptionId)).status).toBe('CREATED');
    });

    it('does not cancel again what Razorpay already finished, but closes our row', async () => {
      const org = await newPayingOrg(app);
      const { gatewaySubscriptionId: old } = await startTestCheckout(org);
      razorpay.statuses.set(old, 'expired');
      await startTestCheckout(org);
      expect(razorpay.cancelled).not.toContain(old);
      expect((await gatewayRow(app, old)).status).toBe('CANCELLED');
    });

    it('saves only one of two checkouts started at the same moment and cancels the other', async () => {
      const org = await newPayingOrg(app);
      let release: () => void = () => undefined;
      const both = new Promise<void>((resolve) => {
        release = resolve;
      });
      let waiting = 0;
      razorpay.beforeSubscription = () => {
        waiting += 1;
        if (waiting === 2) release();
        return both;
      };
      const before = razorpay.subscriptions.length;
      const responses = await Promise.all([
        org.browser.post(CHECKOUT_URL, MONTHLY),
        org.browser.post(CHECKOUT_URL, MONTHLY),
      ]);
      expect(responses.map((r) => r.statusCode).sort()).toEqual([200, 409]);
      const rows = await gatewayRowsOf(app, org.companyId);
      expect(rows).toHaveLength(1);
      const made = razorpay.subscriptions.slice(before).map((s) => s.id);
      const lost = made.filter((id) => id !== rows[0]?.gatewaySubscriptionId);
      expect(lost).toHaveLength(1);
      expect(razorpay.cancelled).toContain(lost[0]);
      expect(razorpay.cancelled).not.toContain(rows[0]?.gatewaySubscriptionId);
    });

    it('says activated for a later start as soon as it is approved, before any charge', async () => {
      const org = await newPayingOrg(app);
      const paidUntil = addDaysIso(indiaToday(new Date()), 5);
      await setFacts(app, org.companyId, { paidUntil, billingAnchorDay: 1 });
      const { gatewaySubscriptionId: id } = await startTestCheckout(org);
      expect((await confirm(org, id, 'pay_Later')).json()).toEqual({ activated: false });
      await setGatewayStatus(app, id, 'AUTHENTICATED');
      expect((await confirm(org, id, 'pay_Later')).json()).toEqual({ activated: true });
    });

    it('has no side effects however often confirm is asked', async () => {
      const org = await newPayingOrg(app);
      const { gatewaySubscriptionId: id } = await startTestCheckout(org);
      const actions = await auditActionsOf(app, org.companyId);
      const row = await gatewayRow(app, id);
      for (let i = 0; i < 3; i += 1) {
        expect((await confirm(org, id, 'pay_Again')).json()).toEqual({ activated: false });
      }
      expect(await auditActionsOf(app, org.companyId)).toEqual(actions);
      expect(await gatewayRow(app, id)).toEqual(row);
    });

    it('never puts the key secret, the webhook secret or a signature in logs or answers', async () => {
      const org = await newPayingOrg(app);
      const response = await org.browser.post(CHECKOUT_URL, MONTHLY);
      const id = response.json<{ gatewaySubscriptionId: string }>().gatewaySubscriptionId;
      const signature = checkoutSignature('pay_Secret', id);
      const confirmed = await confirm(org, id, 'pay_Secret', signature);
      const seen = `${response.body} ${confirmed.body} ${JSON.stringify(logs.lines)}`;
      expect(logs.lines.length).toBeGreaterThan(0);
      for (const secret of [FAKE_KEY_SECRET, FAKE_WEBHOOK_SECRET, signature]) {
        expect(seen).not.toContain(secret);
      }
    });
  });
});
