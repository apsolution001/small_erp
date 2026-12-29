/**
 * "Turn off auto-renewal" on the test database: Razorpay first, then our row; paid time is kept;
 * one organization can never end another's.
 */
import { apiErrorBodySchema, checkoutOptionsSchema } from '@erp/shared';
import type { FastifyInstance } from 'fastify';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { buildTestApp } from '../../../core/testing.js';
import {
  acquireTestDatabase,
  DB_HOOK_TIMEOUT_MS,
  testDatabaseUrl,
  type TestDatabase,
} from '../../../db/testing/test-database.js';
import {
  auditActionsOf,
  CANCEL_URL,
  CHECKOUT_URL,
  FakeRazorpay,
  factsOf,
  gatewayRow,
  newPayingOrg,
  saveSellerSettings,
  setFacts,
  setGatewayStatus,
  startTestCheckout,
  type PayingOrg,
} from './checkout-test-support.js';

const AUDIT = 'settings.subscription.auto_renewal.cancel';

describe.skipIf(testDatabaseUrl() === null)('auto-renewal (needs the test database)', () => {
  let tdb: TestDatabase;
  let app: FastifyInstance;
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

  beforeEach(() => {
    razorpay.down.clear();
  });

  afterAll(async () => {
    await app.close();
    await tdb.release();
  });

  /** An organization with a subscription in `status`. */
  async function orgWith(status: string): Promise<PayingOrg & { subscriptionId: string }> {
    const org = await newPayingOrg(app);
    const { gatewaySubscriptionId } = await startTestCheckout(org);
    await setGatewayStatus(app, gatewaySubscriptionId, status);
    return { ...org, subscriptionId: gatewaySubscriptionId };
  }

  const optionsOf = async (org: PayingOrg) =>
    checkoutOptionsSchema.parse((await org.browser.get(CHECKOUT_URL)).json());

  describe('positive cases', () => {
    it('turns a running auto-renewal off at Razorpay and here, keeping the paid time', async () => {
      const org = await orgWith('ACTIVE');
      await setFacts(app, org.companyId, { paidUntil: '2099-01-31', billingAnchorDay: 1 });
      const facts = await factsOf(app, org.companyId);
      const response = await org.browser.post(CANCEL_URL);
      expect(response.statusCode, response.body).toBe(200);
      expect(checkoutOptionsSchema.parse(response.json()).autoRenewal).toBeNull();
      expect(razorpay.cancelled).toContain(org.subscriptionId);
      const row = await gatewayRow(app, org.subscriptionId);
      expect(row.status).toBe('CANCELLED');
      expect(row.cancelledAt).not.toBeNull();
      expect(await factsOf(app, org.companyId)).toEqual(facts);
      expect(await auditActionsOf(app, org.companyId)).toContain(AUDIT);
    });

    it('shows and ends a failed (halted) auto-renewal', async () => {
      const org = await orgWith('HALTED');
      expect((await optionsOf(org)).autoRenewal).toEqual({
        status: 'HALTED',
        interval: 'MONTHLY',
        seats: 1,
        totalAmount: '236.00',
        startsOn: null,
      });
      expect((await org.browser.post(CANCEL_URL)).statusCode).toBe(200);
      expect((await gatewayRow(app, org.subscriptionId)).status).toBe('CANCELLED');
    });
  });

  describe('negative cases', () => {
    it('refuses to cancel twice and calls Razorpay only once', async () => {
      const org = await orgWith('ACTIVE');
      expect((await org.browser.post(CANCEL_URL)).statusCode).toBe(200);
      const response = await org.browser.post(CANCEL_URL);
      expect(response.statusCode, response.body).toBe(409);
      expect(apiErrorBodySchema.parse(response.json()).error.message).toBe(
        'Auto-renewal is already off.',
      );
      expect(razorpay.cancelled.filter((id) => id === org.subscriptionId)).toHaveLength(1);
    });

    it('keeps it running when Razorpay does not answer, so nothing shows as off', async () => {
      const org = await orgWith('ACTIVE');
      razorpay.down.add('cancelSubscription');
      const response = await org.browser.post(CANCEL_URL);
      expect(response.statusCode, response.body).toBe(503);
      expect((await gatewayRow(app, org.subscriptionId)).status).toBe('ACTIVE');
      expect((await optionsOf(org)).autoRenewal?.status).toBe('ACTIVE');
      expect(await auditActionsOf(app, org.companyId)).not.toContain(AUDIT);
    });

    it("never ends another organization's auto-renewal, whatever id is sent", async () => {
      const a = await orgWith('ACTIVE');
      const b = await newPayingOrg(app, { name: 'Org B' });
      const response = await b.browser.post(`${CANCEL_URL}?companyId=${a.companyId}`, {
        companyId: a.companyId,
        gatewaySubscriptionId: a.subscriptionId,
      });
      expect(response.statusCode, response.body).toBe(409);
      expect(razorpay.cancelled).not.toContain(a.subscriptionId);
      expect((await gatewayRow(app, a.subscriptionId)).status).toBe('ACTIVE');
      expect((await optionsOf(b)).autoRenewal).toBeNull();
    });
  });

  describe('edge cases', () => {
    it('lets an expired organization turn auto-renewal off', async () => {
      const org = await orgWith('PENDING');
      await setFacts(app, org.companyId, { trialEndsOn: '2020-01-01' });
      expect((await org.browser.post(CANCEL_URL)).statusCode).toBe(200);
    });

    it('does not show a checkout nobody paid, yet the button still clears it', async () => {
      const org = await orgWith('CREATED');
      expect((await optionsOf(org)).autoRenewal).toBeNull();
      expect((await org.browser.post(CANCEL_URL)).statusCode).toBe(200);
      expect((await gatewayRow(app, org.subscriptionId)).status).toBe('CANCELLED');
    });
  });
});
