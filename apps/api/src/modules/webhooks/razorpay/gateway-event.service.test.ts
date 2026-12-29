/**
 * Razorpay delivers events more than once, out of order and after failures: every case here ends
 * with one payment per charge, the right state and one email per notice.
 */
import { addDaysIso } from '@erp/shared';
import type { FastifyInstance } from 'fastify';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { buildTestApp } from '../../../core/testing.js';
import { platformBillingSettings } from '../../../db/schema/index.js';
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
  FakeRazorpay,
  factsOf,
  gatewayRow,
  newPayingOrg,
  nowSeconds,
  paymentsOf,
  saveSellerSettings,
  setFacts,
  startTestCheckout,
  subscriptionEvent,
  type ChargeOptions,
  type PayingOrg,
} from '../../settings/subscription/checkout-test-support.js';
import { gatewayEnvelopeSchema } from './gateway-event.schema.js';
import { handleGatewayEvent } from './gateway-event.service.js';

type Org = PayingOrg & { subscriptionId: string };

const seconds = (iso: string): number => Date.parse(iso) / 1000;

describe.skipIf(testDatabaseUrl() === null)('gateway events (needs the test database)', () => {
  let tdb: TestDatabase;
  let app: FastifyInstance;
  let counter = 0;
  const razorpay = new FakeRazorpay();

  beforeAll(async () => {
    tdb = await acquireTestDatabase();
    app = await buildTestApp({
      env: { RATE_LIMIT_MAX: '100000' },
      deps: { db: tdb.handle, razorpay },
    });
    await app.ready();
    await saveSellerSettings(app);
  }, DB_HOOK_TIMEOUT_MS);

  afterAll(async () => {
    await app.close();
    await tdb.release();
  });

  async function checkedOut(): Promise<Org> {
    const org = await newPayingOrg(app);
    const session = await startTestCheckout(org);
    return { ...org, subscriptionId: session.gatewaySubscriptionId };
  }

  const nextKey = (prefix: string): string => {
    counter += 1;
    return `${prefix}_Ev${String(counter)}`;
  };

  /** Delivers over HTTP; answers the status code. */
  const send = async (eventId: string, body: object) =>
    (await deliver(app, eventId, body)).statusCode;

  const charge = (org: Org, options: Partial<ChargeOptions> = {}) =>
    chargedEvent({ subscriptionId: org.subscriptionId, paymentId: nextKey('pay'), ...options });

  const event = (org: Org, name: string, at = nowSeconds()) =>
    subscriptionEvent(`subscription.${name}`, org.subscriptionId, at);

  const statusOf = async (org: Org) => (await gatewayRow(app, org.subscriptionId)).status;

  const emailKinds = async (org: Org) =>
    (await emailsOf(app, org.companyId)).map((email) => email.kind).sort();

  /** Applies an event at a fixed `now`, for tests about dates. */
  function handleAt(eventId: string, body: object, now: string): Promise<boolean> {
    const envelope = gatewayEnvelopeSchema.parse(body);
    return handleGatewayEvent({ db: app.db, log: app.log }, { eventId, envelope }, new Date(now));
  }

  describe('positive cases', () => {
    it('continues the period on a renewal charge', async () => {
      const org = await checkedOut();
      const first = charge(org, { at: seconds('2027-03-10T06:00:00Z') });
      expect(await handleAt(nextKey('evt'), first, '2027-03-10T06:01:00Z')).toBe(true);
      const second = charge(org, { at: seconds('2027-04-10T06:00:00Z') });
      expect(await handleAt(nextKey('evt'), second, '2027-04-10T06:01:00Z')).toBe(true);
      const periods = (await paymentsOf(app, org.companyId))
        .map((p) => [p.periodFrom, p.periodTo])
        .sort();
      expect(periods).toEqual([
        ['2027-03-10', '2027-04-09'],
        ['2027-04-10', '2027-05-09'],
      ]);
      expect(await factsOf(app, org.companyId)).toMatchObject({
        paidUntil: '2027-05-09',
        billingAnchorDay: 10,
      });
      expect(await emailKinds(org)).toEqual(['GST_INVOICE', 'GST_INVOICE']);
    });

    it('queues one email each for a pending and a halted charge', async () => {
      const org = await checkedOut();
      const pendingId = nextKey('evt');
      const haltedId = nextKey('evt');
      const at = nowSeconds();
      expect(await send(pendingId, event(org, 'pending', at - 20))).toBe(200);
      expect(await statusOf(org)).toBe('PENDING');
      expect(await send(haltedId, event(org, 'halted', at - 10))).toBe(200);
      expect(await statusOf(org)).toBe('HALTED');
      const emails = await emailsOf(app, org.companyId);
      expect(emails.map((e) => e.kind)).toEqual(['PAYMENT_FAILED', 'PAYMENT_FAILED']);
      expect(emails.map((e) => e.reference).sort()).toEqual([pendingId, haltedId].sort());
      expect(await paymentsOf(app, org.companyId)).toEqual([]);
    });

    it('becomes active again when a halted subscription is charged', async () => {
      const org = await checkedOut();
      const at = nowSeconds();
      await send(nextKey('evt'), event(org, 'halted', at - 10));
      expect(await send(nextKey('evt'), charge(org, { at }))).toBe(200);
      expect(await statusOf(org)).toBe('ACTIVE');
    });

    it('moves through authenticated, activated and completed', async () => {
      const org = await checkedOut();
      const at = nowSeconds();
      const steps = [
        ['authenticated', 'AUTHENTICATED'],
        ['activated', 'ACTIVE'],
        ['completed', 'COMPLETED'],
      ] as const;
      for (const [index, [name, status]] of steps.entries()) {
        expect(await send(nextKey('evt'), event(org, name, at + index))).toBe(200);
        expect(await statusOf(org)).toBe(status);
      }
      expect(await paymentsOf(app, org.companyId)).toEqual([]);
    });
  });

  describe('negative cases', () => {
    it.each([
      ['amount', { paise: 23_599 }],
      ['currency', { currency: 'USD' }],
    ])('keeps a wrong %s as failed, answers 500 and succeeds on a retry', async (_name, wrong) => {
      const org = await checkedOut();
      const eventId = nextKey('evt');
      const paymentId = nextKey('pay');
      const bad = await deliver(app, eventId, charge(org, { paymentId, ...wrong }));
      expect(bad.statusCode, bad.body).toBe(500);
      expect(bad.body).not.toContain(paymentId);
      expect(await eventOf(app, eventId)).toMatchObject({ status: 'FAILED', attempts: 1 });
      expect((await eventOf(app, eventId))?.error).toContain('expected 23600 INR');
      expect(await paymentsOf(app, org.companyId)).toEqual([]);
      expect(await emailsOf(app, org.companyId)).toEqual([]);
      expect(await statusOf(org)).toBe('CREATED');

      expect(await send(eventId, charge(org, { paymentId }))).toBe(200);
      expect(await eventOf(app, eventId)).toMatchObject({
        status: 'PROCESSED',
        attempts: 2,
        error: null,
      });
      expect(await paymentsOf(app, org.companyId)).toHaveLength(1);
    });

    it('rolls everything back when recording fails and records it on the next delivery', async () => {
      const org = await checkedOut();
      const eventId = nextKey('evt');
      const body = charge(org);
      await app.db.delete(platformBillingSettings);
      try {
        expect(await send(eventId, body)).toBe(500);
        expect((await eventOf(app, eventId))?.status).toBe('FAILED');
        expect(await paymentsOf(app, org.companyId)).toEqual([]);
        expect(await statusOf(org)).toBe('CREATED');
        expect((await factsOf(app, org.companyId)).paidUntil).toBeNull();
      } finally {
        await saveSellerSettings(app);
      }
      expect(await send(eventId, body)).toBe(200);
      expect(await paymentsOf(app, org.companyId)).toHaveLength(1);
      expect(await emailKinds(org)).toEqual(['GST_INVOICE']);
    });

    it('keeps a charged event without its payment as failed', async () => {
      const org = await checkedOut();
      const eventId = nextKey('evt');
      expect(await send(eventId, event(org, 'charged'))).toBe(500);
      expect((await eventOf(app, eventId))?.status).toBe('FAILED');
      expect(await statusOf(org)).toBe('CREATED');
    });

    it('records an early renewal for another number of users instead of refusing the money', async () => {
      const org = await checkedOut();
      const first = charge(org, { at: seconds('2027-03-10T06:00:00Z') });
      await handleAt(nextKey('evt'), first, '2027-03-10T06:01:00Z');
      await setFacts(app, org.companyId, { seats: 4 });
      const eventId = nextKey('evt');
      const renewal = charge(org, { at: seconds('2027-04-09T06:00:00Z') });
      expect(await handleAt(eventId, renewal, '2027-04-09T06:01:00Z')).toBe(true);
      expect(await paymentsOf(app, org.companyId)).toHaveLength(2);
      expect(await factsOf(app, org.companyId)).toMatchObject({
        paidUntil: '2027-05-09',
        seats: 4,
      });
    });
  });

  describe('edge cases', () => {
    it('does nothing the second time the same event arrives', async () => {
      const org = await checkedOut();
      const eventId = nextKey('evt');
      const body = charge(org);
      expect(await send(eventId, body)).toBe(200);
      const facts = await factsOf(app, org.companyId);
      expect(await send(eventId, body)).toBe(200);
      expect(await paymentsOf(app, org.companyId)).toHaveLength(1);
      expect(await emailKinds(org)).toEqual(['GST_INVOICE']);
      expect(await factsOf(app, org.companyId)).toEqual(facts);
      expect((await eventOf(app, eventId))?.attempts).toBe(1);
    });

    it('records a payment once when it comes again under a new event id', async () => {
      const org = await checkedOut();
      const body = charge(org);
      expect(await send(nextKey('evt'), body)).toBe(200);
      const facts = await factsOf(app, org.companyId);
      expect(await send(nextKey('evt'), body)).toBe(200);
      expect(await paymentsOf(app, org.companyId)).toHaveLength(1);
      expect(await emailKinds(org)).toEqual(['GST_INVOICE']);
      expect(await factsOf(app, org.companyId)).toEqual(facts);
    });

    it.each([
      ['the same event id', true],
      ['two event ids', false],
    ])('records one payment for two deliveries at once with %s', async (_name, sameId) => {
      const org = await checkedOut();
      const body = charge(org);
      const firstId = nextKey('evt');
      const secondId = sameId ? firstId : nextKey('evt');
      const codes = await Promise.all([send(firstId, body), send(secondId, body)]);
      expect(codes).toEqual([200, 200]);
      expect(await paymentsOf(app, org.companyId)).toHaveLength(1);
      expect(await emailKinds(org)).toEqual(['GST_INVOICE']);
    });

    it.each(['pending', 'halted'])(
      'mails a repeated %s once per billing cycle and again in the next one',
      async (name) => {
        const org = await checkedOut();
        const at = nowSeconds();
        const failures = async () =>
          (await emailKinds(org)).filter((kind) => kind === 'PAYMENT_FAILED').length;
        await send(nextKey('evt'), event(org, name, at - 50));
        await send(nextKey('evt'), event(org, name, at - 40));
        expect(await failures()).toBe(1);
        await send(nextKey('evt'), charge(org, { at: at - 30 }));
        await send(nextKey('evt'), event(org, name, at - 20));
        await send(nextKey('evt'), event(org, name, at - 10));
        expect(await failures()).toBe(2);
      },
    );

    it("does not count another organization's failure email as sent", async () => {
      const [a, b] = [await checkedOut(), await checkedOut()];
      await send(nextKey('evt'), event(a, 'pending'));
      await send(nextKey('evt'), event(b, 'pending'));
      expect(await emailKinds(a)).toEqual(['PAYMENT_FAILED']);
      expect(await emailKinds(b)).toEqual(['PAYMENT_FAILED']);
    });

    it('does not let a delayed pending undo the charge that came after it', async () => {
      const org = await checkedOut();
      const at = nowSeconds();
      await send(nextKey('evt'), charge(org, { at }));
      expect(await send(nextKey('evt'), event(org, 'pending', at - 60))).toBe(200);
      expect(await statusOf(org)).toBe('ACTIVE');
      expect(await emailKinds(org)).toEqual(['GST_INVOICE']);
    });

    it('still records a delayed charge but keeps the newer halted state', async () => {
      const org = await checkedOut();
      const at = nowSeconds();
      await send(nextKey('evt'), event(org, 'halted', at));
      expect(await send(nextKey('evt'), charge(org, { at: at - 60 }))).toBe(200);
      expect(await statusOf(org)).toBe('HALTED');
      expect(await paymentsOf(app, org.companyId)).toHaveLength(1);
    });

    it('cancels even when the cancel event arrives late, and stays cancelled', async () => {
      const org = await checkedOut();
      const at = nowSeconds();
      await send(nextKey('evt'), charge(org, { at }));
      expect(await send(nextKey('evt'), event(org, 'cancelled', at - 60))).toBe(200);
      expect((await gatewayRow(app, org.subscriptionId)).cancelledAt).not.toBeNull();
      expect(await send(nextKey('evt'), event(org, 'activated', at + 60))).toBe(200);
      expect(await send(nextKey('evt'), event(org, 'pending', at + 61))).toBe(200);
      expect(await statusOf(org)).toBe('CANCELLED');
      expect(await emailKinds(org)).toEqual(['GST_INVOICE']);
    });

    it('records money charged after a cancel without switching auto-renewal on', async () => {
      const org = await checkedOut();
      await send(nextKey('evt'), event(org, 'cancelled'));
      expect(await send(nextKey('evt'), charge(org))).toBe(200);
      expect(await statusOf(org)).toBe('CANCELLED');
      expect(await paymentsOf(app, org.companyId)).toHaveLength(1);
      expect(await emailKinds(org)).toEqual(['GST_INVOICE']);
    });

    it('dates a charge just after India midnight on the new India day', async () => {
      const org = await checkedOut();
      const body = charge(org, { at: seconds('2027-06-30T18:45:00Z') });
      expect(await handleAt(nextKey('evt'), body, '2027-06-30T18:46:00Z')).toBe(true);
      const [payment] = await paymentsOf(app, org.companyId);
      expect(payment).toMatchObject({
        receivedOn: '2027-07-01',
        periodFrom: '2027-07-01',
        periodTo: '2027-07-31',
      });
      expect(payment?.number.startsWith('SUB-0727-')).toBe(true);
    });

    it('starts the period after the paid time when a later start is charged', async () => {
      const org = await checkedOut();
      const paidUntil = '2027-08-14';
      await setFacts(app, org.companyId, { paidUntil, billingAnchorDay: 15, seats: 1 });
      const startsOn = addDaysIso(paidUntil, 1);
      const body = charge(org, { at: seconds(`${startsOn}T00:30:00Z`), method: 'netbanking' });
      expect(await handleAt(nextKey('evt'), body, `${startsOn}T00:31:00Z`)).toBe(true);
      expect(await paymentsOf(app, org.companyId)).toMatchObject([
        { periodFrom: '2027-08-15', periodTo: '2027-09-14', mode: 'BANK' },
      ]);
    });
  });
});
