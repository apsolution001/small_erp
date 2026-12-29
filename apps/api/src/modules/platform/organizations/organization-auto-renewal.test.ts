/**
 * The Cipherverse team and a live Razorpay auto-renewal, on the test database with a fake
 * Razorpay: turning it off from the panel, no user change or typed payment while it is on, and a
 * suspension that always ends it first.
 */
import { randomUUID } from 'node:crypto';
import { addDaysIso, apiErrorBodySchema, indiaToday, organizationDetailSchema } from '@erp/shared';
import { and, eq } from 'drizzle-orm';
import type { FastifyInstance, LightMyRequestResponse } from 'fastify';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import {
  signInPlatformUser,
  type SignedInPlatformUser,
} from '../../../core/platform/test-support.js';
import { buildTestApp } from '../../../core/testing.js';
import { platformAuditLog } from '../../../db/schema/index.js';
import {
  acquireTestDatabase,
  DB_HOOK_TIMEOUT_MS,
  testDatabaseUrl,
  type TestDatabase,
} from '../../../db/testing/test-database.js';
import {
  CHECKOUT_URL,
  FakeRazorpay,
  factsOf,
  gatewayRow,
  newPayingOrg,
  paymentsOf,
  saveSellerSettings,
  setFacts,
  setGatewayStatus,
  startTestCheckout,
  type PayingOrg,
} from '../../settings/subscription/checkout-test-support.js';

type Org = PayingOrg & { subscriptionId: string };

const REFUSAL = 'Auto-renewal is on. Turn it off first; access stays until the paid date.';
const LIVE = ['AUTHENTICATED', 'ACTIVE', 'PENDING'] as const;
const today = indiaToday(new Date());

const urlOf = (org: PayingOrg, path = '') => `/api/platform/organizations/${org.companyId}${path}`;
const errorOf = (response: LightMyRequestResponse) =>
  apiErrorBodySchema.parse(response.json()).error;

describe.skipIf(testDatabaseUrl() === null)(
  'platform and auto-renewal (needs the test database)',
  () => {
    let tdb: TestDatabase;
    let app: FastifyInstance;
    let withoutKeys: FastifyInstance;
    let team: SignedInPlatformUser;
    const razorpay = new FakeRazorpay();

    beforeAll(async () => {
      tdb = await acquireTestDatabase();
      const env = { RATE_LIMIT_MAX: '100000' };
      app = await buildTestApp({ env, deps: { db: tdb.handle, razorpay } });
      withoutKeys = await buildTestApp({ env, deps: { db: tdb.handle, razorpay: null } });
      await Promise.all([app.ready(), withoutKeys.ready()]);
      await saveSellerSettings(app);
      team = await signInPlatformUser(app);
    }, DB_HOOK_TIMEOUT_MS);

    beforeEach(() => {
      razorpay.down.clear();
      razorpay.beforeSubscription = null;
    });

    afterAll(async () => {
      await withoutKeys.close();
      await app.close();
      await tdb.release();
    });

    async function orgWith(status: string): Promise<Org> {
      const org = await newPayingOrg(app);
      const { gatewaySubscriptionId } = await startTestCheckout(org);
      await setGatewayStatus(app, gatewaySubscriptionId, status);
      return { ...org, subscriptionId: gatewaySubscriptionId };
    }

    const post = (org: PayingOrg, path: string, body?: object) =>
      team.browser.post(urlOf(org, path), body);
    const turnOff = (org: PayingOrg) => post(org, '/auto-renewal/cancel');
    const suspend = (org: PayingOrg) => post(org, '/suspend', { reason: 'Unpaid' });
    const recordPayment = (org: PayingOrg) =>
      post(org, '/payments', {
        kind: 'SUBSCRIPTION',
        seats: 1,
        amount: '236.00',
        receivedOn: today,
        mode: 'UPI',
      });
    const detailOf = async (org: PayingOrg) =>
      organizationDetailSchema.parse((await team.browser.get(urlOf(org))).json());
    const statusOf = async (org: Org) => (await gatewayRow(app, org.subscriptionId)).status;

    const auditsOf = (org: PayingOrg) =>
      tdb.db
        .select()
        .from(platformAuditLog)
        .where(
          and(
            eq(platformAuditLog.companyId, org.companyId),
            eq(platformAuditLog.action, 'platform.auto_renewal.cancel'),
          ),
        );

    describe('positive cases', () => {
      it('shows a live auto-renewal and turns it off, keeping the paid time', async () => {
        const org = await orgWith('ACTIVE');
        await setFacts(app, org.companyId, { paidUntil: '2099-01-31', billingAnchorDay: 1 });
        expect((await detailOf(org)).autoRenewal).toEqual({
          status: 'ACTIVE',
          interval: 'MONTHLY',
          seats: 1,
          totalAmount: '236.00',
          startsOn: null,
        });
        const response = await turnOff(org);
        expect(response.statusCode, response.body).toBe(200);
        expect(organizationDetailSchema.parse(response.json()).autoRenewal).toBeNull();
        expect(razorpay.cancelled).toContain(org.subscriptionId);
        expect(await statusOf(org)).toBe('CANCELLED');
        expect((await factsOf(app, org.companyId)).paidUntil).toBe('2099-01-31');
        const audits = await auditsOf(org);
        expect(audits).toHaveLength(1);
        expect(audits[0]).toMatchObject({
          platformUserId: team.id,
          changes: { reason: { to: 'turned_off' }, status: { from: 'ACTIVE', to: 'CANCELLED' } },
        });
      });

      it('lets the team record a payment once auto-renewal is off', async () => {
        const org = await orgWith('ACTIVE');
        expect((await turnOff(org)).statusCode).toBe(200);
        const response = await recordPayment(org);
        expect(response.statusCode, response.body).toBe(201);
      });

      it.each(['CREATED', ...LIVE, 'HALTED'])(
        'ends a %s subscription at Razorpay before suspending',
        async (status) => {
          const org = await orgWith(status);
          const response = await suspend(org);
          expect(response.statusCode, response.body).toBe(200);
          expect(response.json()).toMatchObject({ status: 'suspended' });
          expect(razorpay.cancelled).toContain(org.subscriptionId);
          expect(await statusOf(org)).toBe('CANCELLED');
          expect((await auditsOf(org))[0]?.changes).toMatchObject({ reason: { to: 'suspended' } });
        },
      );
    });

    describe('negative cases', () => {
      it.each(LIVE)(
        'refuses a payment, a quote and a user change while auto-renewal is %s',
        async (status) => {
          const org = await orgWith(status);
          const facts = await factsOf(app, org.companyId);
          const quoteUrl = urlOf(org, '/payments/quote?kind=SUBSCRIPTION&seats=1&months=1');
          const responses = [
            await recordPayment(org),
            await team.browser.get(quoteUrl),
            await post(org, '/seats', { seats: 5 }),
          ];
          for (const response of responses) {
            expect(response.statusCode, response.body).toBe(409);
            expect(errorOf(response)).toMatchObject({ code: 'not_allowed', message: REFUSAL });
          }
          expect(await paymentsOf(app, org.companyId)).toEqual([]);
          expect(await factsOf(app, org.companyId)).toEqual(facts);
        },
      );

      it('refuses the free change from 4 to 5 users too, and allows it once it is off', async () => {
        const org = await newPayingOrg(app);
        const paid = await post(org, '/payments', {
          kind: 'SUBSCRIPTION',
          seats: 4,
          amount: '472.00',
          receivedOn: today,
          mode: 'BANK',
        });
        expect(paid.statusCode, paid.body).toBe(201);
        const { gatewaySubscriptionId } = await startTestCheckout(org, 4);
        await setGatewayStatus(app, gatewaySubscriptionId, 'AUTHENTICATED');
        const refused = await post(org, '/seats', { seats: 5 });
        expect(refused.statusCode, refused.body).toBe(409);
        expect(errorOf(refused).message).toBe(REFUSAL);
        expect((await turnOff(org)).statusCode).toBe(200);
        const allowed = await post(org, '/seats', { seats: 5 });
        expect(allowed.statusCode, allowed.body).toBe(200);
        expect((await factsOf(app, org.companyId)).seats).toBe(5);
      });

      it('does not suspend when Razorpay does not answer', async () => {
        const org = await orgWith('ACTIVE');
        razorpay.down.add('cancelSubscription');
        const response = await suspend(org);
        expect(response.statusCode, response.body).toBe(503);
        expect(errorOf(response).code).toBe('service_unavailable');
        expect(errorOf(response).message).toContain('was not suspended');
        expect((await factsOf(app, org.companyId)).suspendedAt).toBeNull();
        expect(await statusOf(org)).toBe('ACTIVE');
        expect(await auditsOf(org)).toEqual([]);
      });

      it('answers 409 when it is already off and 404 for an unknown organization', async () => {
        const org = await newPayingOrg(app);
        const off = await turnOff(org);
        expect(off.statusCode, off.body).toBe(409);
        expect(errorOf(off).message).toBe('Auto-renewal is already off.');
        const unknown = `/api/platform/organizations/${randomUUID()}/auto-renewal/cancel`;
        expect((await team.browser.post(unknown)).statusCode).toBe(404);
      });

      it('needs a platform session', async () => {
        const org = await orgWith('ACTIVE');
        const response = await org.browser.post(urlOf(org, '/auto-renewal/cancel'));
        expect(response.statusCode).toBe(401);
        expect(await statusOf(org)).toBe('ACTIVE');
      });
    });

    describe('edge cases', () => {
      it('a failed or unpaid subscription does not stop the team', async () => {
        for (const status of ['CREATED', 'HALTED', 'CANCELLED', 'COMPLETED']) {
          const org = await orgWith(status);
          const response = await recordPayment(org);
          expect(response.statusCode, `${status}: ${response.body}`).toBe(201);
        }
      });

      it('without Razorpay keys suspends an organization with nothing live, refuses otherwise', async () => {
        const other = await signInPlatformUser(withoutKeys);
        const suspendWithoutKeys = (org: PayingOrg) =>
          other.browser.post(urlOf(org, '/suspend'), { reason: 'Unpaid' });
        const quiet = await suspendWithoutKeys(await newPayingOrg(app));
        expect(quiet.statusCode, quiet.body).toBe(200);
        const live = await orgWith('ACTIVE');
        const refused = await suspendWithoutKeys(live);
        expect(refused.statusCode, refused.body).toBe(503);
        expect((await factsOf(app, live.companyId)).suspendedAt).toBeNull();
      });

      it('suspending twice is refused before Razorpay is asked anything', async () => {
        const org = await orgWith('ACTIVE');
        expect((await suspend(org)).statusCode).toBe(200);
        const before = razorpay.cancelled.length;
        expect((await suspend(org)).statusCode).toBe(409);
        expect(razorpay.cancelled).toHaveLength(before);
      });

      it('a checkout in flight while the team suspends is refused and cancelled', async () => {
        const org = await newPayingOrg(app);
        razorpay.beforeSubscription = async () => {
          expect((await suspend(org)).statusCode).toBe(200);
        };
        const response = await org.browser.post(CHECKOUT_URL, { seats: 1, interval: 'MONTHLY' });
        expect(response.statusCode, response.body).toBe(403);
        expect(errorOf(response).code).toBe('organization_suspended');
        expect(razorpay.cancelled).toContain(razorpay.subscriptions.at(-1)?.id);
      });

      it('a payment typed by the team during a checkout makes the customer start again', async () => {
        const org = await newPayingOrg(app);
        razorpay.beforeSubscription = async () => {
          expect((await recordPayment(org)).statusCode).toBe(201);
        };
        const response = await org.browser.post(CHECKOUT_URL, { seats: 1, interval: 'MONTHLY' });
        expect(response.statusCode, response.body).toBe(409);
        expect(errorOf(response).code).toBe('conflict');
        razorpay.beforeSubscription = null;
        const again = await startTestCheckout(org);
        const { paidUntil } = await factsOf(app, org.companyId);
        expect(again.quote.startsOn).toBe(addDaysIso(paidUntil ?? '', 1));
      });
    });
  },
);
