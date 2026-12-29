/**
 * The "Choose a plan" screen data and the saved billing details, on the test database: options with
 * payments on and off, validation, permissions and tenant isolation.
 */
import { apiErrorBodySchema, checkoutOptionsSchema } from '@erp/shared';
import { eq } from 'drizzle-orm';
import type { FastifyInstance } from 'fastify';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { buildTestApp } from '../../../core/testing.js';
import {
  companies,
  companyBillingDetails,
  platformBillingSettings,
} from '../../../db/schema/index.js';
import {
  acquireTestDatabase,
  DB_HOOK_TIMEOUT_MS,
  testDatabaseUrl,
  type TestDatabase,
} from '../../../db/testing/test-database.js';
import { signInWithRole } from '../users/test-support.js';
import {
  auditActionsOf,
  billingDetails,
  CANCEL_URL,
  CHECKOUT_URL,
  CONFIRM_URL,
  DETAILS_URL,
  FakeRazorpay,
  newPayingOrg,
  QUOTE_URL,
  saveSellerSettings,
  setFacts,
  type PayingOrg,
} from './checkout-test-support.js';

const PLAN = { seats: 1, interval: 'MONTHLY' };
const AUDIT = 'settings.subscription.billing_details.update';

const put = (org: PayingOrg, payload: object) =>
  org.browser.request({ method: 'PUT', url: DETAILS_URL, payload });

async function optionsOf(org: PayingOrg) {
  const response = await org.browser.get(CHECKOUT_URL);
  expect(response.statusCode, response.body).toBe(200);
  return checkoutOptionsSchema.parse(response.json());
}

function errorOf(response: { json: () => unknown }) {
  return apiErrorBodySchema.parse(response.json()).error;
}

const writes = (org: PayingOrg) => [
  () => put(org, billingDetails()),
  () => org.browser.post(QUOTE_URL, PLAN),
  () => org.browser.post(CHECKOUT_URL, PLAN),
  () =>
    org.browser.post(CONFIRM_URL, {
      paymentId: 'pay_1',
      gatewaySubscriptionId: 'sub_1',
      signature: 'a'.repeat(64),
    }),
  () => org.browser.post(CANCEL_URL),
];

describe.skipIf(testDatabaseUrl() === null)('billing details (needs the test database)', () => {
  let tdb: TestDatabase;
  let app: FastifyInstance;
  let noKeys: FastifyInstance;
  const razorpay = new FakeRazorpay();

  beforeAll(async () => {
    tdb = await acquireTestDatabase();
    const env = { RATE_LIMIT_MAX: '100000' };
    app = await buildTestApp({ env, deps: { db: tdb.handle, razorpay } });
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

  describe('positive cases', () => {
    it('offers online payment when the keys and the seller details are set', async () => {
      const org = await newPayingOrg(app, { details: false });
      const options = await optionsOf(org);
      expect(options).toMatchObject({
        paymentsEnabled: true,
        billingDetailsSaved: false,
        seatsUsed: 1,
        autoRenewal: null,
      });
    });

    it('prefills the billing details from the company settings until they are saved', async () => {
      const org = await newPayingOrg(app, { details: false });
      await app.db
        .update(companies)
        .set({ stateCode: '27', city: 'Pune', email: 'office@pune.example.com' })
        .where(eq(companies.id, org.companyId));
      const options = await optionsOf(org);
      expect(options.billingDetails).toMatchObject({
        stateCode: '27',
        city: 'Pune',
        email: 'office@pune.example.com',
      });
      expect(options.billingDetailsSaved).toBe(false);
    });

    it('saves the details, answers the fresh options and writes one audit row', async () => {
      const org = await newPayingOrg(app, { details: false });
      const response = await put(org, {
        ...billingDetails('24'),
        email: '  Accounts@Customer.Example.COM ',
        gstin: '24aaacb1234c1z6',
      });
      expect(response.statusCode, response.body).toBe(200);
      const options = checkoutOptionsSchema.parse(response.json());
      expect(options.billingDetailsSaved).toBe(true);
      expect(options.billingDetails).toMatchObject({
        email: 'accounts@customer.example.com',
        gstin: '24AAACB1234C1Z6',
      });
      const actions = await auditActionsOf(app, org.companyId);
      expect(actions.filter((a) => a === AUDIT)).toHaveLength(1);
    });
  });

  describe('negative cases', () => {
    it('reports payments off without keys and answers 503 on every payment route', async () => {
      const org = await newPayingOrg(noKeys, { details: false });
      expect((await optionsOf(org)).paymentsEnabled).toBe(false);
      for (const send of writes(org).slice(1)) {
        const response = await send();
        expect(response.statusCode, response.body).toBe(503);
        expect(errorOf(response).code).toBe('payments_not_configured');
      }
      expect((await put(org, billingDetails())).statusCode).toBe(200);
    });

    it('reports payments off and refuses a quote while the seller details are missing', async () => {
      const org = await newPayingOrg(app);
      await app.db.delete(platformBillingSettings);
      try {
        expect((await optionsOf(org)).paymentsEnabled).toBe(false);
        for (const url of [QUOTE_URL, CHECKOUT_URL]) {
          const response = await org.browser.post(url, PLAN);
          expect(response.statusCode, response.body).toBe(503);
          expect(errorOf(response).code).toBe('payments_not_configured');
        }
      } finally {
        await saveSellerSettings(app);
      }
    });

    it('refuses a GSTIN of another state, a blank pincode and a bad email', async () => {
      const org = await newPayingOrg(app, { details: false });
      const cases: [string, object][] = [
        ['gstin', { gstin: '27AAACB1234C1Z6' }],
        ['pincode', { pincode: '' }],
        ['email', { email: 'not-an-email' }],
        ['name', { name: '   ' }],
        ['stateCode', { stateCode: '99' }],
      ];
      for (const [path, change] of cases) {
        const response = await put(org, { ...billingDetails('24'), ...change });
        expect(response.statusCode, response.body).toBe(400);
        const fields = errorOf(response).details?.fields as { path: string }[];
        expect(fields.map((field) => field.path)).toContain(path);
      }
      expect((await optionsOf(org)).billingDetailsSaved).toBe(false);
    });

    it('lets a user with view only read the options but refuses every write with 403', async () => {
      const org = await newPayingOrg(app);
      const role = await org.browser.post('/api/settings/roles', {
        name: 'Company viewer',
        permissions: ['masters.company.view'],
      });
      expect(role.statusCode, role.body).toBe(201);
      const viewer = {
        ...(await signInWithRole(app, org, 'Company viewer')),
        companyId: org.companyId,
      };
      expect((await viewer.browser.get(CHECKOUT_URL)).statusCode).toBe(200);
      const created = razorpay.subscriptions.length;
      for (const send of writes(viewer)) {
        const response = await send();
        expect(response.statusCode, response.body).toBe(403);
        expect(errorOf(response).code).toBe('forbidden');
      }
      expect(razorpay.subscriptions).toHaveLength(created);
    });

    it('answers 401 without a session', async () => {
      expect((await app.inject({ method: 'GET', url: CHECKOUT_URL })).statusCode).toBe(401);
      for (const url of [QUOTE_URL, CHECKOUT_URL, CONFIRM_URL, CANCEL_URL]) {
        const response = await app.inject({ method: 'POST', url, payload: PLAN });
        expect(response.statusCode, url).toBe(401);
      }
    });

    it('refuses every route of a suspended organization', async () => {
      const org = await newPayingOrg(app);
      await setFacts(app, org.companyId, { suspendedAt: new Date(), suspendedReason: 'Test' });
      const all = [() => org.browser.get(CHECKOUT_URL), ...writes(org)];
      for (const send of all) {
        const response = await send();
        expect(response.statusCode, response.body).toBe(403);
        expect(errorOf(response).code).toBe('organization_suspended');
      }
    });
  });

  describe('edge cases', () => {
    it('lets an expired organization save details, get a quote and check out', async () => {
      const org = await newPayingOrg(app, { details: false });
      await setFacts(app, org.companyId, { trialEndsOn: '2020-01-01' });
      expect((await put(org, billingDetails())).statusCode).toBe(200);
      expect((await org.browser.post(QUOTE_URL, PLAN)).statusCode).toBe(200);
      expect((await org.browser.post(CHECKOUT_URL, PLAN)).statusCode).toBe(200);
      expect((await org.browser.post(CANCEL_URL)).statusCode).toBe(200);
    });

    it('keeps one organization details away from another, whatever company id is sent', async () => {
      const a = await newPayingOrg(app, { name: 'Org A' });
      const b = await newPayingOrg(app, { name: 'Org B', details: false });
      const response = await put(b, {
        ...billingDetails('27'),
        name: 'B Billing',
        companyId: a.companyId,
      });
      expect(response.statusCode, response.body).toBe(200);
      expect((await optionsOf(a)).billingDetails).toMatchObject({
        name: 'Customer Traders',
        stateCode: '24',
      });
      const rows = await app.db
        .select()
        .from(companyBillingDetails)
        .where(eq(companyBillingDetails.companyId, a.companyId));
      expect(rows).toHaveLength(1);
      expect(rows[0]?.name).toBe('Customer Traders');
    });

    it('writes no second audit row when nothing changed', async () => {
      const org = await newPayingOrg(app);
      expect((await put(org, billingDetails())).statusCode).toBe(200);
      const actions = await auditActionsOf(app, org.companyId);
      expect(actions.filter((a) => a === AUDIT)).toHaveLength(1);
    });
  });
});
