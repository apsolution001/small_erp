/**
 * The worker's second try of stored Razorpay events, on the test database: a charge that failed is
 * recorded once its cause is gone, waits grow, nothing is applied twice, and an event that keeps
 * failing is logged as an error after a day.
 */
import { eq } from 'drizzle-orm';
import type { FastifyInstance } from 'fastify';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { buildTestApp, createLogCollector } from '../core/testing.js';
import { gatewayEvents, platformBillingSettings } from '../db/schema/index.js';
import {
  acquireTestDatabase,
  DB_HOOK_TIMEOUT_MS,
  testDatabaseUrl,
  type TestDatabase,
} from '../db/testing/test-database.js';
import {
  chargedEvent,
  deliver,
  eventOf,
  FakeRazorpay,
  gatewayRow,
  newPayingOrg,
  nowSeconds,
  paymentsOf,
  saveSellerSettings,
  startTestCheckout,
  subscriptionEvent,
} from '../modules/settings/subscription/checkout-test-support.js';
import { retryGatewayEvents } from './retry-gateway-events.job.js';

const MINUTE = 60_000;
const HOUR = 60 * MINUTE;
const STILL_FAILING = 'razorpay event still failing after a day: a payment may be missing';

describe.skipIf(testDatabaseUrl() === null)(
  'retry of Razorpay events (needs the test database)',
  () => {
    let tdb: TestDatabase;
    let app: FastifyInstance;
    let counter = 0;
    const logs = createLogCollector();

    beforeAll(async () => {
      tdb = await acquireTestDatabase();
      app = await buildTestApp({
        env: { RATE_LIMIT_MAX: '100000', LOG_LEVEL: 'info' },
        deps: { db: tdb.handle, razorpay: new FakeRazorpay(), logStream: logs.stream },
      });
      await app.ready();
      await saveSellerSettings(app);
    }, DB_HOOK_TIMEOUT_MS);

    beforeEach(async () => {
      await tdb.db.delete(gatewayEvents);
      logs.lines.length = 0;
    });

    afterAll(async () => {
      await app.close();
      await tdb.release();
    });

    const nextKey = (prefix: string): string => {
      counter += 1;
      return `${prefix}_Retry${String(counter)}`;
    };

    async function newOrg() {
      const org = await newPayingOrg(app);
      const { gatewaySubscriptionId } = await startTestCheckout(org);
      return { companyId: org.companyId, subscriptionId: gatewaySubscriptionId };
    }

    /** Runs the job as if `ms` had passed. */
    const runAfter = (ms: number) => retryGatewayEvents(app, new Date(Date.now() + ms));

    /** A charge that failed because the seller's GST details were missing, now saved again. */
    async function failedCharge() {
      const org = await newOrg();
      const eventId = nextKey('evt');
      const body = chargedEvent({ subscriptionId: org.subscriptionId, paymentId: nextKey('pay') });
      await app.db.delete(platformBillingSettings);
      try {
        expect((await deliver(app, eventId, body)).statusCode).toBe(500);
      } finally {
        await saveSellerSettings(app);
      }
      return { ...org, eventId, body };
    }

    describe('positive cases', () => {
      it('records a failed charge once its cause is fixed', async () => {
        const charge = await failedCharge();
        await runAfter(16 * MINUTE);
        expect(await eventOf(app, charge.eventId)).toMatchObject({
          status: 'PROCESSED',
          attempts: 2,
          error: null,
        });
        expect(await paymentsOf(app, charge.companyId)).toHaveLength(1);
        expect((await gatewayRow(app, charge.subscriptionId)).status).toBe('ACTIVE');
      });

      it('finishes an event that was stored but never worked on', async () => {
        const org = await newOrg();
        const eventId = nextKey('evt');
        const payload = subscriptionEvent('subscription.authenticated', org.subscriptionId);
        await tdb.db.insert(gatewayEvents).values({ eventId, type: payload.event, payload });
        await runAfter(6 * MINUTE);
        expect((await eventOf(app, eventId))?.status).toBe('PROCESSED');
        expect((await gatewayRow(app, org.subscriptionId)).status).toBe('AUTHENTICATED');
      });

      it('works on the oldest event first', async () => {
        const org = await newOrg();
        const insert = async (hoursAgo: number, paymentId: string) => {
          const at = nowSeconds() - hoursAgo * 3600;
          const payload = chargedEvent({ subscriptionId: org.subscriptionId, paymentId, at });
          const stored = new Date(at * 1000);
          await tdb.db.insert(gatewayEvents).values({
            eventId: nextKey('evt'),
            type: payload.event,
            payload,
            createdAt: stored,
            updatedAt: stored,
          });
        };
        const [older, newer] = [nextKey('pay'), nextKey('pay')];
        await insert(1, newer);
        await insert(2, older);
        await runAfter(0);
        const rows = await paymentsOf(app, org.companyId);
        rows.sort((a, b) => a.periodFrom.localeCompare(b.periodFrom));
        expect(rows.map((row) => row.gatewayPaymentId)).toEqual([older, newer]);
      });
    });

    describe('negative cases', () => {
      it('leaves young, processed and ignored events alone', async () => {
        const org = await newOrg();
        const payload = subscriptionEvent('subscription.halted', org.subscriptionId);
        const young = nextKey('evt');
        await tdb.db.insert(gatewayEvents).values({ eventId: young, type: payload.event, payload });
        await runAfter(4 * MINUTE);
        expect(await eventOf(app, young)).toMatchObject({ status: 'RECEIVED', attempts: 0 });
        for (const status of ['PROCESSED', 'IGNORED']) {
          await tdb.db
            .update(gatewayEvents)
            .set({ status })
            .where(eq(gatewayEvents.eventId, young));
          await runAfter(48 * HOUR);
          expect(await eventOf(app, young)).toMatchObject({ status, attempts: 0 });
        }
        expect((await gatewayRow(app, org.subscriptionId)).status).toBe('CREATED');
      });

      it('keeps a wrong amount failed and logs an error only after a day', async () => {
        const org = await newOrg();
        const eventId = nextKey('evt');
        const paymentId = nextKey('pay');
        const body = chargedEvent({ subscriptionId: org.subscriptionId, paymentId, paise: 100 });
        expect((await deliver(app, eventId, body)).statusCode).toBe(500);
        await runAfter(HOUR);
        expect(await eventOf(app, eventId)).toMatchObject({ status: 'FAILED', attempts: 2 });
        expect(logs.lines.some((line) => line.msg === STILL_FAILING)).toBe(false);
        await runAfter(25 * HOUR);
        const lines = logs.lines.filter((line) => line.msg === STILL_FAILING);
        expect(lines).toMatchObject([{ eventId, level: 50, attempts: 3 }]);
        expect(await paymentsOf(app, org.companyId)).toEqual([]);
      });
    });

    describe('edge cases', () => {
      it('waits longer after every failed try', async () => {
        const org = await newOrg();
        const eventId = nextKey('evt');
        const paymentId = nextKey('pay');
        const body = chargedEvent({ subscriptionId: org.subscriptionId, paymentId, paise: 100 });
        await deliver(app, eventId, body);
        const attempts = async () => (await eventOf(app, eventId))?.attempts;
        await runAfter(14 * MINUTE);
        expect(await attempts()).toBe(1);
        await runAfter(16 * MINUTE);
        expect(await attempts()).toBe(2);
        await runAfter(44 * MINUTE);
        expect(await attempts()).toBe(2);
        await runAfter(46 * MINUTE);
        expect(await attempts()).toBe(3);
      });

      it('tries again at least once a day, however often it failed', async () => {
        const charge = await failedCharge();
        await tdb.db
          .update(gatewayEvents)
          .set({ attempts: 500 })
          .where(eq(gatewayEvents.eventId, charge.eventId));
        await runAfter(23 * HOUR);
        expect((await eventOf(app, charge.eventId))?.attempts).toBe(500);
        await runAfter(25 * HOUR);
        expect((await eventOf(app, charge.eventId))?.status).toBe('PROCESSED');
      });

      it('two workers and a Razorpay delivery at once record one payment', async () => {
        const charge = await failedCharge();
        const [, , delivered] = await Promise.all([
          runAfter(16 * MINUTE),
          runAfter(16 * MINUTE),
          deliver(app, charge.eventId, charge.body),
        ]);
        expect(delivered.statusCode).toBe(200);
        expect(await paymentsOf(app, charge.companyId)).toHaveLength(1);
      });

      it('an unreadable stored event does not stop the others', async () => {
        await tdb.db
          .insert(gatewayEvents)
          .values({ eventId: nextKey('evt'), type: 'broken', payload: { nothing: true } });
        const charge = await failedCharge();
        await runAfter(16 * MINUTE);
        expect((await eventOf(app, charge.eventId))?.status).toBe('PROCESSED');
      });
    });
  },
);
