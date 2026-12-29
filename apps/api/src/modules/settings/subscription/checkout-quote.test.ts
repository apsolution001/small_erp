/**
 * The price (plan + 18% GST) and the period of a quote, on the test database. Every figure and date
 * is worked out by hand; `now` is fixed, so the dates never depend on the day the test runs.
 */
import { apiErrorBodySchema, checkoutQuoteSchema } from '@erp/shared';
import type { FastifyInstance } from 'fastify';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { buildTestApp } from '../../../core/testing.js';
import {
  acquireTestDatabase,
  DB_HOOK_TIMEOUT_MS,
  testDatabaseUrl,
  type TestDatabase,
} from '../../../db/testing/test-database.js';
import { signInWithRole } from '../users/test-support.js';
import type { CheckoutContext } from './checkout-context.js';
import { quoteCheckout, type PlanChoice } from './checkout-quote.js';
import {
  FakeRazorpay,
  newPayingOrg,
  QUOTE_URL,
  saveSellerSettings,
  setFacts,
  type PayingOrg,
} from './checkout-test-support.js';

/** 15 May 2027, late morning in India. */
const NOW = new Date('2027-05-15T06:00:00Z');
const MONTHLY: PlanChoice = { seats: 1, interval: 'MONTHLY' };
const YEARLY: PlanChoice = { seats: 1, interval: 'YEARLY' };

describe.skipIf(testDatabaseUrl() === null)('checkout quote (needs the test database)', () => {
  let tdb: TestDatabase;
  let app: FastifyInstance;
  let gujarat: PayingOrg;
  let maharashtra: PayingOrg;
  const razorpay = new FakeRazorpay();

  beforeAll(async () => {
    tdb = await acquireTestDatabase();
    app = await buildTestApp({
      env: { RATE_LIMIT_MAX: '100000' },
      deps: { db: tdb.handle, razorpay },
    });
    await app.ready();
    await saveSellerSettings(app);
    gujarat = await newPayingOrg(app, { name: 'Same State', stateCode: '24' });
    maharashtra = await newPayingOrg(app, { name: 'Other State', stateCode: '27' });
  }, DB_HOOK_TIMEOUT_MS);

  afterAll(async () => {
    await app.close();
    await tdb.release();
  });

  const context = (org: PayingOrg): CheckoutContext => ({
    db: app.db,
    razorpay,
    scope: {
      companyId: org.companyId,
      userId: org.session.user.id,
      isAdmin: true,
      client: { ip: null, userAgent: null, requestId: null },
    },
  });

  /** A company with these stored facts, quoted at `now`. */
  async function quoteWith(
    facts: { trialEndsOn: string; paidUntil: string | null; billingAnchorDay: number | null },
    choice: PlanChoice = MONTHLY,
    now: Date = NOW,
  ) {
    await setFacts(app, gujarat.companyId, facts);
    return quoteCheckout(context(gujarat), choice, now);
  }

  const inTrial = { trialEndsOn: '2027-05-20', paidUntil: null, billingAnchorDay: null };

  describe('positive cases', () => {
    it('adds CGST and SGST for a customer in the seller state, monthly and yearly', async () => {
      await expect(quoteWith(inTrial)).resolves.toEqual({
        seats: 1,
        interval: 'MONTHLY',
        planName: 'Solo',
        monthlyPrice: 200,
        taxableAmount: '200.00',
        gstRate: 18,
        cgstAmount: '18.00',
        sgstAmount: '18.00',
        igstAmount: '0.00',
        gstAmount: '36.00',
        totalAmount: '236.00',
        periodFrom: '2027-05-15',
        periodTo: '2027-06-14',
        startsOn: null,
      });
      await expect(quoteWith(inTrial, YEARLY)).resolves.toMatchObject({
        taxableAmount: '2400.00',
        cgstAmount: '216.00',
        sgstAmount: '216.00',
        totalAmount: '2832.00',
        periodFrom: '2027-05-15',
        periodTo: '2028-05-14',
      });
    });

    it('adds IGST for a customer in another state, monthly and yearly', async () => {
      await setFacts(app, maharashtra.companyId, inTrial);
      const ctx = context(maharashtra);
      await expect(
        quoteCheckout(ctx, { seats: 3, interval: 'MONTHLY' }, NOW),
      ).resolves.toMatchObject({
        planName: 'Team',
        taxableAmount: '350.00',
        cgstAmount: '0.00',
        sgstAmount: '0.00',
        igstAmount: '63.00',
        totalAmount: '413.00',
      });
      await expect(
        quoteCheckout(ctx, { seats: 3, interval: 'YEARLY' }, NOW),
      ).resolves.toMatchObject({
        taxableAmount: '4200.00',
        igstAmount: '756.00',
        totalAmount: '4956.00',
      });
    });

    it('starts an active company on the day after its paid time, monthly and yearly', async () => {
      const active = { trialEndsOn: '2027-01-01', paidUntil: '2027-05-31', billingAnchorDay: 1 };
      await expect(quoteWith(active)).resolves.toMatchObject({
        startsOn: '2027-06-01',
        periodFrom: '2027-06-01',
        periodTo: '2027-06-30',
      });
      await expect(quoteWith(active, YEARLY)).resolves.toMatchObject({
        startsOn: '2027-06-01',
        periodTo: '2028-05-31',
      });
    });

    it('charges a company in grace at once and continues from its last paid day', async () => {
      const grace = { trialEndsOn: '2027-01-01', paidUntil: '2027-05-12', billingAnchorDay: 13 };
      await expect(quoteWith(grace)).resolves.toMatchObject({
        startsOn: null,
        periodFrom: '2027-05-13',
        periodTo: '2027-06-12',
      });
    });

    it('charges an expired company at once with a new period from today', async () => {
      const expired = { trialEndsOn: '2027-01-01', paidUntil: '2027-04-01', billingAnchorDay: 2 };
      await expect(quoteWith(expired)).resolves.toMatchObject({
        startsOn: null,
        periodFrom: '2027-05-15',
        periodTo: '2027-06-14',
      });
    });
  });

  describe('negative cases', () => {
    it('refuses fewer users than are active and says how many are needed', async () => {
      const org = await newPayingOrg(app, { name: 'Three Users' });
      await signInWithRole(app, org, 'Staff', 'Second');
      await signInWithRole(app, org, 'Staff', 'Third');
      const response = await org.browser.post(QUOTE_URL, { seats: 2, interval: 'MONTHLY' });
      expect(response.statusCode, response.body).toBe(400);
      expect(apiErrorBodySchema.parse(response.json()).error.details?.fields).toEqual([
        {
          path: 'seats',
          code: 'too_few_seats',
          message: 'You have 3 active users. Choose at least 3, or deactivate users first.',
        },
      ]);
      const enough = await org.browser.post(QUOTE_URL, { seats: 3, interval: 'MONTHLY' });
      expect(checkoutQuoteSchema.parse(enough.json()).totalAmount).toBe('413.00');
    });

    it('refuses zero, a fraction, too many users and an unknown interval', async () => {
      for (const body of [
        { seats: 0, interval: 'MONTHLY' },
        { seats: 1.5, interval: 'MONTHLY' },
        { seats: 1001, interval: 'MONTHLY' },
        { seats: 1, interval: 'WEEKLY' },
        { seats: 1 },
      ]) {
        const response = await gujarat.browser.post(QUOTE_URL, body);
        expect(response.statusCode, JSON.stringify(body)).toBe(400);
      }
    });
  });

  describe('edge cases', () => {
    it('treats the last paid day as still paid, so the plan starts tomorrow', async () => {
      const lastDay = { trialEndsOn: '2027-01-01', paidUntil: '2027-05-15', billingAnchorDay: 16 };
      await expect(quoteWith(lastDay)).resolves.toMatchObject({
        startsOn: '2027-05-16',
        periodTo: '2027-06-15',
      });
    });

    it('uses the India date just after India midnight', async () => {
      const quote = await quoteWith(
        { trialEndsOn: '2027-06-10', paidUntil: null, billingAnchorDay: null },
        MONTHLY,
        new Date('2027-05-31T18:45:00Z'),
      );
      expect(quote).toMatchObject({ periodFrom: '2027-06-01', periodTo: '2027-06-30' });
    });

    it('ends a period that starts on the 31st before the end of a short month', async () => {
      const quote = await quoteWith(
        { trialEndsOn: '2027-02-10', paidUntil: null, billingAnchorDay: null },
        MONTHLY,
        new Date('2027-01-31T06:00:00Z'),
      );
      expect(quote).toMatchObject({ periodFrom: '2027-01-31', periodTo: '2027-02-27' });
    });

    it('prices six users as Business plus one', async () => {
      await expect(quoteWith(inTrial, { seats: 6, interval: 'MONTHLY' })).resolves.toMatchObject({
        planName: 'Business + 1',
        taxableAmount: '450.00',
        totalAmount: '531.00',
      });
    });

    it('ignores an amount or a company id sent by the browser', async () => {
      const response = await gujarat.browser.post(QUOTE_URL, {
        seats: 1,
        interval: 'MONTHLY',
        totalAmount: '1.00',
        companyId: maharashtra.companyId,
      });
      expect(checkoutQuoteSchema.parse(response.json())).toMatchObject({
        totalAmount: '236.00',
        igstAmount: '0.00',
      });
    });
  });
});
