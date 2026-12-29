/**
 * POST /api/webhooks/razorpay on the test database: who may call it (the signature over the raw
 * bytes), and what one charge records: one payment, the subscription active, seats set and the GST
 * invoice email queued.
 */
import { apiErrorBodySchema, indiaToday } from '@erp/shared';
import { eq } from 'drizzle-orm';
import type { FastifyInstance } from 'fastify';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { buildTestApp, createLogCollector } from '../../../core/testing.js';
import { companies, companyBillingDetails, gatewayEvents } from '../../../db/schema/index.js';
import {
  acquireTestDatabase,
  DB_HOOK_TIMEOUT_MS,
  testDatabaseUrl,
  type TestDatabase,
} from '../../../db/testing/test-database.js';
import {
  chargedEvent,
  deliver,
  emailsOf,
  eventOf,
  FAKE_KEY_SECRET,
  FAKE_WEBHOOK_SECRET,
  FakeRazorpay,
  factsOf,
  gatewayRow,
  hmacHex,
  newPayingOrg,
  paymentsOf,
  saveSellerSettings,
  setFacts,
  startTestCheckout,
  subscriptionEvent,
  WEBHOOK_URL,
  type PayingOrg,
} from '../../settings/subscription/checkout-test-support.js';

function codeOf(response: { json: () => unknown }) {
  return apiErrorBodySchema.parse(response.json()).error.code;
}

describe.skipIf(testDatabaseUrl() === null)('razorpay webhook (needs the test database)', () => {
  let tdb: TestDatabase;
  let app: FastifyInstance;
  let noKeys: FastifyInstance;
  const razorpay = new FakeRazorpay();
  const logs = createLogCollector();

  beforeAll(async () => {
    tdb = await acquireTestDatabase();
    const env = { RATE_LIMIT_MAX: '100000', LOG_LEVEL: 'info' };
    app = await buildTestApp({
      env,
      deps: { db: tdb.handle, razorpay, logStream: logs.stream },
    });
    noKeys = await buildTestApp({ env, deps: { db: tdb.handle, razorpay: null } });
    await app.ready();
    await noKeys.ready();
    await saveSellerSettings(app);
  }, DB_HOOK_TIMEOUT_MS);

  afterAll(async () => {
    await app.close();
    await noKeys.close();
    await tdb.release();
  });

  async function checkedOut(
    seats = 1,
    interval: 'MONTHLY' | 'YEARLY' = 'MONTHLY',
    stateCode = '24',
  ): Promise<PayingOrg & { subscriptionId: string }> {
    const org = await newPayingOrg(app, { stateCode });
    const session = await startTestCheckout(org, seats, interval);
    return { ...org, subscriptionId: session.gatewaySubscriptionId };
  }

  async function assertNothingRecorded(org: PayingOrg & { subscriptionId: string }) {
    expect(await paymentsOf(app, org.companyId)).toEqual([]);
    expect(await emailsOf(app, org.companyId)).toEqual([]);
    expect((await gatewayRow(app, org.subscriptionId)).status).toBe('CREATED');
    expect((await factsOf(app, org.companyId)).paidUntil).toBeNull();
  }

  describe('positive cases', () => {
    it('records one GST payment, activates, sets the seats and queues the invoice', async () => {
      const org = await checkedOut(3);
      const event = chargedEvent({
        subscriptionId: org.subscriptionId,
        paymentId: 'pay_First',
        paise: 41_300,
      });
      const response = await deliver(app, 'evt_first', event);
      expect(response.statusCode, response.body).toBe(200);
      expect(response.json()).toEqual({ received: true });

      const row = await gatewayRow(app, org.subscriptionId);
      expect(row.status).toBe('ACTIVE');
      const payments = await paymentsOf(app, org.companyId);
      expect(payments).toHaveLength(1);
      const today = indiaToday(new Date(event.created_at * 1000));
      expect(payments[0]).toMatchObject({
        kind: 'SUBSCRIPTION',
        seats: 3,
        amount: '413.00',
        taxableAmount: '350.00',
        cgstAmount: '31.50',
        sgstAmount: '31.50',
        igstAmount: '0.00',
        mode: 'UPI',
        source: 'RAZORPAY',
        status: 'POSTED',
        gatewayPaymentId: 'pay_First',
        gatewaySubscriptionId: row.id,
        receivedOn: today,
        periodFrom: today,
      });
      expect(payments[0]?.number).toMatch(/^SUB-\d{4}-\d{4}$/);
      const facts = await factsOf(app, org.companyId);
      expect(facts).toMatchObject({ seats: 3, paidUntil: payments[0]?.periodTo });
      expect(await emailsOf(app, org.companyId)).toMatchObject([
        {
          kind: 'GST_INVOICE',
          reference: payments[0]?.id,
          toEmail: 'accounts@customer.example.com',
          status: 'PENDING',
        },
      ]);
      expect(await eventOf(app, 'evt_first')).toMatchObject({
        status: 'PROCESSED',
        attempts: 1,
        error: null,
      });
    });

    it('splits a yearly charge of another state into IGST', async () => {
      const org = await checkedOut(1, 'YEARLY', '27');
      const event = chargedEvent({
        subscriptionId: org.subscriptionId,
        paymentId: 'pay_Yearly',
        paise: 283_200,
        method: 'card',
      });
      expect((await deliver(app, 'evt_yearly', event)).statusCode).toBe(200);
      expect(await paymentsOf(app, org.companyId)).toMatchObject([
        { amount: '2832.00', taxableAmount: '2400.00', igstAmount: '432.00', mode: 'CARD' },
      ]);
    });

    it('accepts the signature of the exact bytes Razorpay sent, spaces included', async () => {
      const org = await checkedOut();
      const raw = JSON.stringify(
        chargedEvent({ subscriptionId: org.subscriptionId, paymentId: 'pay_Spaces' }),
        null,
        3,
      );
      expect((await deliver(app, 'evt_spaces', raw)).statusCode).toBe(200);
      expect(await paymentsOf(app, org.companyId)).toHaveLength(1);
    });
  });

  describe('negative cases', () => {
    it('answers 401 and stores nothing for a missing or wrong signature', async () => {
      const org = await checkedOut();
      const event = chargedEvent({ subscriptionId: org.subscriptionId, paymentId: 'pay_Forged' });
      const raw = JSON.stringify(event, null, 2);
      const signatures = [
        null,
        '',
        'a'.repeat(64),
        hmacHex(FAKE_KEY_SECRET, raw),
        // Right secret, but over the re-written JSON instead of the raw bytes.
        hmacHex(FAKE_WEBHOOK_SECRET, JSON.stringify(event)),
      ];
      for (const [index, signature] of signatures.entries()) {
        const eventId = `evt_forged_${String(index)}`;
        const response = await deliver(app, eventId, raw, { signature });
        expect(response.statusCode, response.body).toBe(401);
        expect(codeOf(response)).toBe('unauthorized');
        expect(await eventOf(app, eventId)).toBeUndefined();
      }
      await assertNothingRecorded(org);
    });

    it('answers 503 while the server has no Razorpay keys', async () => {
      const response = await deliver(noKeys, 'evt_nokeys', subscriptionEvent('x', 'sub_1'));
      expect(response.statusCode, response.body).toBe(503);
      expect(codeOf(response)).toBe('payments_not_configured');
      expect(await eventOf(app, 'evt_nokeys')).toBeUndefined();
    });

    it('answers 400 for a signed body that is not an event or has no event id', async () => {
      const cases: [string, object | string][] = [
        ['evt_notjson', 'not json'],
        ['evt_noevent', { created_at: 1 }],
        ['', subscriptionEvent('subscription.charged', 'sub_1')],
        ['bad id!', subscriptionEvent('subscription.charged', 'sub_1')],
      ];
      const stored = await app.db.select().from(gatewayEvents);
      for (const [eventId, body] of cases) {
        const response = await deliver(app, eventId, body);
        expect(response.statusCode, response.body).toBe(400);
      }
      expect(await app.db.select().from(gatewayEvents)).toHaveLength(stored.length);
    });

    it('ignores an unknown subscription and an event it has no use for', async () => {
      const unknown = chargedEvent({ subscriptionId: 'sub_Nobody', paymentId: 'pay_Nobody' });
      expect((await deliver(app, 'evt_unknown', unknown)).statusCode).toBe(200);
      expect((await eventOf(app, 'evt_unknown'))?.status).toBe('IGNORED');
      const org = await checkedOut();
      const other = subscriptionEvent('subscription.updated', org.subscriptionId);
      expect((await deliver(app, 'evt_other', other)).statusCode).toBe(200);
      expect((await eventOf(app, 'evt_other'))?.status).toBe('IGNORED');
      await assertNothingRecorded(org);
    });
  });

  describe('edge cases', () => {
    it("records the charge for our row's company, not one named in the payload", async () => {
      const a = await checkedOut();
      const b = await checkedOut();
      const event = chargedEvent({ subscriptionId: a.subscriptionId, paymentId: 'pay_Notes' });
      const response = await deliver(app, 'evt_notes', {
        ...event,
        company_id: b.companyId,
        notes: { company_id: b.companyId },
      });
      expect(response.statusCode).toBe(200);
      expect(await paymentsOf(app, a.companyId)).toHaveLength(1);
      await assertNothingRecorded(b);
    });

    it('records the money of an expired or suspended organization too', async () => {
      for (const facts of [
        { trialEndsOn: '2020-01-01' },
        { suspendedAt: new Date(), suspendedReason: 'Test' },
      ]) {
        const org = await checkedOut();
        await setFacts(app, org.companyId, facts);
        const paymentId = `pay_State${String(razorpay.subscriptions.length)}`;
        const event = chargedEvent({ subscriptionId: org.subscriptionId, paymentId });
        expect((await deliver(app, `evt_${paymentId}`, event)).statusCode).toBe(200);
        expect(await paymentsOf(app, org.companyId)).toHaveLength(1);
      }
    });

    it('records the payment without an email when the company has no billing email', async () => {
      const org = await checkedOut();
      await app.db
        .delete(companyBillingDetails)
        .where(eq(companyBillingDetails.companyId, org.companyId));
      await app.db.update(companies).set({ email: null }).where(eq(companies.id, org.companyId));
      const event = chargedEvent({ subscriptionId: org.subscriptionId, paymentId: 'pay_NoMail' });
      expect((await deliver(app, 'evt_nomail', event)).statusCode).toBe(200);
      expect(await paymentsOf(app, org.companyId)).toHaveLength(1);
      expect(await emailsOf(app, org.companyId)).toEqual([]);
    });

    it('keeps normal JSON parsing on every other route', async () => {
      const org = await newPayingOrg(app);
      const response = await org.browser.post('/api/settings/subscription/checkout/quote', {
        seats: 1,
        interval: 'MONTHLY',
      });
      expect(response.statusCode, response.body).toBe(200);
      expect((await app.inject({ method: 'GET', url: WEBHOOK_URL })).statusCode).toBe(404);
    });

    it('never writes a secret or a signature to the logs or the answer', async () => {
      const org = await checkedOut();
      const raw = JSON.stringify(
        chargedEvent({ subscriptionId: org.subscriptionId, paymentId: 'pay_Quiet' }),
      );
      const good = hmacHex(FAKE_WEBHOOK_SECRET, raw);
      const bad = hmacHex('someone-else', raw);
      const refused = await deliver(app, 'evt_quiet_bad', raw, { signature: bad });
      const accepted = await deliver(app, 'evt_quiet', raw);
      const seen = `${refused.body} ${accepted.body} ${JSON.stringify(logs.lines)}`;
      expect(logs.lines.length).toBeGreaterThan(0);
      for (const secret of [FAKE_KEY_SECRET, FAKE_WEBHOOK_SECRET, good, bad]) {
        expect(seen).not.toContain(secret);
      }
    });
  });
});
