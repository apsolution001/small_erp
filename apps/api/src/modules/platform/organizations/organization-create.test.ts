/**
 * Free organizations created by the Cipherverse team (owner 2026-12-16) on the test database:
 * - create: same set-up as sign-up (roles, prefixes, Admin), FREE period with the given end and
 *   seats, no payment or receipt, a temporary password returned once (hash stored, must change at
 *   first login), the sign-up's 409 `email_taken`, a platform audit row without the password;
 * - its status is `free` (its own status, owner 2026-12-16) with full access;
 * - the free period ends unpaid → `expired`, read-only at once (no grace), like a trial;
 * - a payment during the free period starts a paid period on its received date (trial rule);
 * - extend: a running trial or free period, and also one that ended for an organization that never
 *   paid (the new day must then be after today; full access again); paid / grace /
 *   expired-after-paid / suspended refused; later day only, reason in the platform audit;
 * - change seats: any number during a free period; a sign-up trial keeps the old rule.
 */
import {
  addDaysIso,
  apiErrorBodySchema,
  companySubscriptionSchema,
  indiaToday,
  organizationCreateResultSchema,
  organizationDetailSchema,
  organizationListResponseSchema,
  platformAuditListResponseSchema,
  platformPaymentQuoteSchema,
  sessionResponseSchema,
  subscriptionPaymentSchema,
  trialEndsOn,
  type OrganizationCreateResult,
} from '@erp/shared';
import { and, eq } from 'drizzle-orm';
import type { FastifyInstance, LightMyRequestResponse } from 'fastify';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  authUrl,
  Browser,
  nextEmail,
  signUpCompany,
  TEST_PASSWORD,
} from '../../../core/auth/test-support.js';
import {
  signInPlatformUser,
  type SignedInPlatformUser,
} from '../../../core/platform/test-support.js';
import { buildTestApp } from '../../../core/testing.js';
import {
  account,
  companySubscriptions,
  platformAuditLog,
  subscriptionPayments,
  user,
} from '../../../db/schema/index.js';
import {
  acquireTestDatabase,
  DB_HOOK_TIMEOUT_MS,
  testDatabaseUrl,
  type TestDatabase,
} from '../../../db/testing/test-database.js';
import { saveTestBillingSettings } from '../billing-settings/test-support.js';

const ORGS = '/api/platform/organizations';

function errorOf(response: LightMyRequestResponse) {
  return apiErrorBodySchema.parse(response.json()).error;
}

describe.skipIf(testDatabaseUrl() === null)(
  'platform: create organization, extend, free seats (needs the test database)',
  () => {
    let tdb: TestDatabase;
    let app: FastifyInstance;
    let team: SignedInPlatformUser;
    const today = indiaToday(new Date());

    beforeAll(async () => {
      tdb = await acquireTestDatabase();
      app = await buildTestApp({ env: { RATE_LIMIT_MAX: '100000' }, deps: { db: tdb.handle } });
      await app.ready();
      team = await signInPlatformUser(app);
      await saveTestBillingSettings(tdb.db, team.id);
    }, DB_HOOK_TIMEOUT_MS);

    afterAll(async () => {
      await app.close();
      await tdb.release();
    });

    function createBody(overrides: Record<string, unknown> = {}) {
      return {
        companyName: 'Free Test Traders',
        name: 'Asha Admin',
        email: nextEmail('free-admin'),
        mobile: '+91 98765-43210',
        freeUntil: addDaysIso(today, 30),
        seats: 5,
        ...overrides,
      };
    }

    async function createOk(overrides: Record<string, unknown> = {}) {
      const response = await team.browser.post(ORGS, createBody(overrides));
      expect(response.statusCode, response.body).toBe(201);
      return organizationCreateResultSchema.parse(response.json());
    }

    async function setFacts(
      companyId: string,
      values: Partial<typeof companySubscriptions.$inferInsert>,
    ) {
      await tdb.db
        .update(companySubscriptions)
        .set(values)
        .where(eq(companySubscriptions.companyId, companyId));
    }

    async function auditRows(companyId: string, action: string) {
      return tdb.db
        .select()
        .from(platformAuditLog)
        .where(and(eq(platformAuditLog.companyId, companyId), eq(platformAuditLog.action, action)));
    }

    describe('create', () => {
      let created: OrganizationCreateResult;
      let email: string;

      beforeAll(async () => {
        email = nextEmail('free-admin');
        const response = await team.browser.post(
          ORGS,
          createBody({ email: ` ${email.toUpperCase()} ` }),
        );
        expect(response.statusCode, response.body).toBe(201);
        expect(response.headers['cache-control']).toBe('no-store');
        created = organizationCreateResultSchema.parse(response.json());
      }, DB_HOOK_TIMEOUT_MS);

      it('returns a strong temporary password once and the free subscription', () => {
        expect(created.adminEmail).toBe(email);
        expect(created.temporaryPassword).toMatch(/^[A-Za-z2-9]{5}(-[A-Za-z2-9]{5}){3}$/);
        expect(created.subscription).toMatchObject({
          status: 'free',
          access: 'full',
          trialKind: 'FREE',
          trialEndsOn: addDaysIso(today, 30),
          paidUntil: null,
          seats: 5,
          seatsUsed: 1,
        });
      });

      it('stores only a hash, the FREE kind, must-change-password and no payment', async () => {
        const [admin] = await tdb.db.select().from(user).where(eq(user.id, created.adminUserId));
        expect(admin).toMatchObject({
          companyId: created.organizationId,
          email,
          mobile: '9876543210',
          mustChangePassword: true,
          isActive: true,
        });
        const [credential] = await tdb.db
          .select({ password: account.password })
          .from(account)
          .where(eq(account.userId, created.adminUserId));
        expect(credential?.password).toBeDefined();
        expect(credential?.password).not.toContain(created.temporaryPassword);

        const [row] = await tdb.db
          .select()
          .from(companySubscriptions)
          .where(eq(companySubscriptions.companyId, created.organizationId));
        expect(row).toMatchObject({ trialKind: 'FREE', seats: 5, paidUntil: null });
        const payments = await tdb.db
          .select()
          .from(subscriptionPayments)
          .where(eq(subscriptionPayments.companyId, created.organizationId));
        expect(payments).toEqual([]);
      });

      it('the detail and the list show the FREE kind and the Admin role', async () => {
        const detail = organizationDetailSchema.parse(
          (await team.browser.get(`${ORGS}/${created.organizationId}`)).json(),
        );
        expect(detail.subscription).toMatchObject({ status: 'free', trialKind: 'FREE' });
        expect(detail.organization.name).toBe('Free Test Traders');
        expect(detail.users).toEqual([
          expect.objectContaining({ email, roleName: 'Admin', isActive: true }),
        ]);
        const list = organizationListResponseSchema.parse(
          (await team.browser.get(`${ORGS}?q=Free%20Test%20Traders&pageSize=100`)).json(),
        );
        expect(list.items.find((row) => row.id === created.organizationId)).toMatchObject({
          status: 'free',
          trialKind: 'FREE',
          seats: 5,
        });
      });

      it('the Admin logs in with the temporary password and must change it first', async () => {
        const browser = new Browser(app);
        const login = await browser.post(authUrl('login'), {
          email,
          password: created.temporaryPassword,
        });
        expect(login.statusCode, login.body).toBe(200);
        const session = sessionResponseSchema.parse(login.json());
        expect(session.user.mustChangePassword).toBe(true);
        expect(session.company.id).toBe(created.organizationId);
        expect(session.subscription).toMatchObject({
          status: 'free',
          access: 'full',
          trialKind: 'FREE',
        });
        // Until the password is changed, the app refuses everything else.
        const blocked = await browser.get('/api/masters/customers');
        expect(blocked.statusCode).toBe(403);
        expect(errorOf(blocked).code).toBe('password_change_required');
        const changed = await browser.post(authUrl('changePassword'), {
          currentPassword: created.temporaryPassword,
          newPassword: TEST_PASSWORD,
        });
        expect(changed.statusCode, changed.body).toBe(200);
        expect(sessionResponseSchema.parse(changed.json()).user.mustChangePassword).toBe(false);
      });

      it('writes platform.organization.create without the password, with a readable summary', async () => {
        const rows = await auditRows(created.organizationId, 'platform.organization.create');
        expect(rows).toHaveLength(1);
        expect(rows[0]?.platformUserId).toBe(team.id);
        expect(JSON.stringify(rows[0])).not.toContain(created.temporaryPassword);
        const trail = platformAuditListResponseSchema.parse(
          (await team.browser.get(`${ORGS}/${created.organizationId}/audit`)).json(),
        );
        const summary = trail.items.find(
          (r) => r.action === 'platform.organization.create',
        )?.summary;
        expect(summary).toBe(
          `Created by Cipherverse: free until ${addDaysIso(today, 30)}, 5 users, admin ${email}`,
        );
      });

      it('a taken email (any case) is the sign-up 409 email_taken under email, and nothing is created', async () => {
        const response = await team.browser.post(
          ORGS,
          createBody({ companyName: 'Duplicate Co', email: email.toUpperCase() }),
        );
        expect(response.statusCode).toBe(409);
        const error = errorOf(response);
        expect(error.code).toBe('email_taken');
        expect(error.details).toEqual({
          fields: [{ path: 'email', message: 'An account with this email already exists.' }],
        });
        const list = organizationListResponseSchema.parse(
          (await team.browser.get(`${ORGS}?q=Duplicate%20Co`)).json(),
        );
        expect(list.items).toEqual([]);
      });
    });

    it('refuses a free-until date that is today or earlier, and seats outside 1..MAX_SEATS', async () => {
      for (const freeUntil of [today, addDaysIso(today, -1)]) {
        const response = await team.browser.post(ORGS, createBody({ freeUntil }));
        expect(response.statusCode).toBe(400);
        expect(JSON.stringify(errorOf(response).details)).toContain('freeUntil');
      }
      for (const seats of [0, 1001, 2.5]) {
        const response = await team.browser.post(ORGS, createBody({ seats }));
        expect(response.statusCode).toBe(400);
        expect(JSON.stringify(errorOf(response).details)).toContain('seats');
      }
      const missing = await team.browser.post(ORGS, createBody({ name: ' ', companyName: '' }));
      expect(missing.statusCode).toBe(400);
    });

    it('needs a platform session: an organization Admin and a stranger are refused', async () => {
      const orgBrowser = new Browser(app);
      await signUpCompany(orgBrowser);
      expect((await orgBrowser.post(ORGS, createBody())).statusCode).toBe(401);
      expect((await new Browser(app).post(ORGS, createBody())).statusCode).toBe(401);
    });

    it('is free (full access) on its last day and expired (read-only, no grace) the day after', async () => {
      const created = await createOk();
      await setFacts(created.organizationId, { trialEndsOn: today });
      const lastDay = organizationDetailSchema.parse(
        (await team.browser.get(`${ORGS}/${created.organizationId}`)).json(),
      );
      expect(lastDay.subscription).toMatchObject({ status: 'free', access: 'full' });
      await setFacts(created.organizationId, { trialEndsOn: addDaysIso(today, -1) });
      const detail = organizationDetailSchema.parse(
        (await team.browser.get(`${ORGS}/${created.organizationId}`)).json(),
      );
      expect(detail.subscription).toMatchObject({
        status: 'expired',
        access: 'read_only',
        trialKind: 'FREE',
        graceEndsOn: null,
      });
      const expired = organizationListResponseSchema.parse(
        (await team.browser.get(`${ORGS}?status=expired&pageSize=100`)).json(),
      );
      expect(expired.items.map((row) => row.id)).toContain(created.organizationId);
    });

    it('the organizations list filters free organizations by the free status', async () => {
      const created = await createOk();
      const free = organizationListResponseSchema.parse(
        (await team.browser.get(`${ORGS}?status=free&pageSize=100`)).json(),
      );
      expect(free.items.map((row) => row.id)).toContain(created.organizationId);
      expect(free.items.every((row) => row.status === 'free')).toBe(true);
      const trials = organizationListResponseSchema.parse(
        (await team.browser.get(`${ORGS}?status=trial&pageSize=100`)).json(),
      );
      expect(trials.items.map((row) => row.id)).not.toContain(created.organizationId);
    });

    it('a payment during the free period starts a paid period on its received date (trial rule)', async () => {
      const created = await createOk({ seats: 3 });
      const quoted = await team.browser.get(
        `${ORGS}/${created.organizationId}/payments/quote?kind=SUBSCRIPTION&seats=3&months=1`,
      );
      expect(quoted.statusCode, quoted.body).toBe(200);
      const q = platformPaymentQuoteSchema.parse(quoted.json());
      expect(q).toMatchObject({ periodFrom: today, startsNewPeriod: true, currentSeats: 3 });
      const paid = await team.browser.post(`${ORGS}/${created.organizationId}/payments`, {
        kind: 'SUBSCRIPTION',
        seats: 3,
        months: 1,
        amount: q.amount,
        receivedOn: today,
        mode: 'UPI',
      });
      expect(paid.statusCode, paid.body).toBe(201);
      const detail = organizationDetailSchema.parse(
        (await team.browser.get(`${ORGS}/${created.organizationId}`)).json(),
      );
      // A paid period beats the free period (whose last day is still 30 days ahead).
      expect(detail.subscription).toMatchObject({
        status: 'active',
        paidUntil: q.periodTo,
        trialKind: 'FREE',
      });
    });

    describe('extend', () => {
      const extendUrl = (id: string) => `${ORGS}/${id}/extend`;

      it('moves the end of a free period, writes the audit row with from / to / reason', async () => {
        const created = await createOk();
        const until = addDaysIso(today, 60);
        const response = await team.browser.post(extendUrl(created.organizationId), {
          until,
          reason: 'Customer asked for more time',
        });
        expect(response.statusCode, response.body).toBe(200);
        expect(companySubscriptionSchema.parse(response.json())).toMatchObject({
          status: 'free',
          trialEndsOn: until,
        });
        const rows = await auditRows(created.organizationId, 'platform.organization.extend');
        expect(rows[0]?.changes).toMatchObject({
          trialEndsOn: { from: addDaysIso(today, 30), to: until },
          trialKind: { to: 'FREE' },
          status: { from: 'free', to: 'free' },
          reason: { to: 'Customer asked for more time' },
        });
        const trail = platformAuditListResponseSchema.parse(
          (await team.browser.get(`${ORGS}/${created.organizationId}/audit`)).json(),
        );
        expect(trail.items.find((r) => r.action === 'platform.organization.extend')?.summary).toBe(
          `Free period extended from ${addDaysIso(today, 30)} to ${until}: Customer asked for more time`,
        );
      });

      it('extends a sign-up trial too', async () => {
        const browser = new Browser(app);
        const { session } = await signUpCompany(browser);
        const id = session.company.id;
        const until = addDaysIso(trialEndsOn(today), 7);
        const response = await team.browser.post(extendUrl(id), {
          until,
          reason: 'Demo next week',
        });
        expect(response.statusCode, response.body).toBe(200);
        expect(companySubscriptionSchema.parse(response.json())).toMatchObject({
          status: 'trial',
          trialEndsOn: until,
        });
      });

      it('extends an expired free period that was never paid: full access again until the new day', async () => {
        const created = await createOk();
        const ended = addDaysIso(today, -5);
        await setFacts(created.organizationId, { trialEndsOn: ended });
        const until = addDaysIso(today, 14);
        const response = await team.browser.post(extendUrl(created.organizationId), {
          until,
          reason: 'Paying next week',
        });
        expect(response.statusCode, response.body).toBe(200);
        expect(companySubscriptionSchema.parse(response.json())).toMatchObject({
          status: 'free',
          access: 'full',
          trialEndsOn: until,
          paidUntil: null,
        });
        const rows = await auditRows(created.organizationId, 'platform.organization.extend');
        expect(rows[0]?.changes).toMatchObject({
          trialEndsOn: { from: ended, to: until },
          status: { from: 'expired', to: 'free' },
        });
      });

      it('extends an expired sign-up trial that was never paid', async () => {
        const browser = new Browser(app);
        const { session } = await signUpCompany(browser);
        const id = session.company.id;
        await setFacts(id, { trialEndsOn: addDaysIso(today, -1) });
        const until = addDaysIso(today, 7);
        const response = await team.browser.post(extendUrl(id), { until, reason: 'Late start' });
        expect(response.statusCode, response.body).toBe(200);
        expect(companySubscriptionSchema.parse(response.json())).toMatchObject({
          status: 'trial',
          access: 'full',
          trialEndsOn: until,
        });
      });

      it('after expiry the new day must be after today (India), not only after the old last day', async () => {
        const created = await createOk();
        await setFacts(created.organizationId, { trialEndsOn: addDaysIso(today, -5) });
        for (const until of [addDaysIso(today, -2), today]) {
          const response = await team.browser.post(extendUrl(created.organizationId), {
            until,
            reason: 'x',
          });
          expect(response.statusCode, until).toBe(400);
          expect(JSON.stringify(errorOf(response).details)).toContain(
            `Choose a day after today (${today}).`,
          );
        }
        const tomorrow = await team.browser.post(extendUrl(created.organizationId), {
          until: addDaysIso(today, 1),
          reason: 'One more day',
        });
        expect(tomorrow.statusCode, tomorrow.body).toBe(200);
      });

      it('a cancelled payment does not count: the organization still never paid', async () => {
        const created = await createOk({ seats: 1 });
        const quoted = await team.browser.get(
          `${ORGS}/${created.organizationId}/payments/quote?kind=SUBSCRIPTION&seats=1&months=1`,
        );
        expect(quoted.statusCode, quoted.body).toBe(200);
        const q = platformPaymentQuoteSchema.parse(quoted.json());
        const paid = await team.browser.post(`${ORGS}/${created.organizationId}/payments`, {
          kind: 'SUBSCRIPTION',
          seats: 1,
          months: 1,
          amount: q.amount,
          receivedOn: today,
          mode: 'CASH',
        });
        expect(paid.statusCode, paid.body).toBe(201);
        const payment = subscriptionPaymentSchema.parse(paid.json());
        const cancelled = await team.browser.post(
          `${ORGS}/${created.organizationId}/payments/${payment.id}/cancel`,
          { reason: 'Entered for the wrong organization' },
        );
        expect(cancelled.statusCode, cancelled.body).toBe(200);
        await setFacts(created.organizationId, { trialEndsOn: addDaysIso(today, -1) });
        const response = await team.browser.post(extendUrl(created.organizationId), {
          until: addDaysIso(today, 10),
          reason: 'Never really paid',
        });
        expect(response.statusCode, response.body).toBe(200);
        expect(companySubscriptionSchema.parse(response.json())).toMatchObject({
          status: 'free',
          paidUntil: null,
        });
      });

      it('refuses a day that is not after the current last day, and a missing reason', async () => {
        const created = await createOk();
        const current = addDaysIso(today, 30);
        for (const until of [current, addDaysIso(current, -1)]) {
          const response = await team.browser.post(extendUrl(created.organizationId), {
            until,
            reason: 'x',
          });
          expect(response.statusCode).toBe(400);
          expect(JSON.stringify(errorOf(response).details)).toContain('until');
        }
        const noReason = await team.browser.post(extendUrl(created.organizationId), {
          until: addDaysIso(current, 5),
          reason: '  ',
        });
        expect(noReason.statusCode).toBe(400);
        expect(
          (await auditRows(created.organizationId, 'platform.organization.extend')).length,
        ).toBe(0);
      });

      it.each([
        ['active', { paidUntil: addDaysIso(today, 10), billingAnchorDay: 1 }],
        [
          'grace',
          {
            paidUntil: addDaysIso(today, -2),
            billingAnchorDay: 1,
            trialEndsOn: addDaysIso(today, -60),
          },
        ],
        [
          'expired-after-paid',
          {
            // Paid period and its 7 grace days are over; the organization DID pay once.
            paidUntil: addDaysIso(today, -10),
            billingAnchorDay: 1,
            trialEndsOn: addDaysIso(today, -60),
          },
        ],
      ] as const)('refuses a %s organization with 409 not_allowed', async (_status, values) => {
        const created = await createOk();
        await setFacts(created.organizationId, values);
        const response = await team.browser.post(extendUrl(created.organizationId), {
          until: addDaysIso(today, 90),
          reason: 'Please',
        });
        expect(response.statusCode).toBe(409);
        expect(errorOf(response).code).toBe('not_allowed');
        expect(
          (await auditRows(created.organizationId, 'platform.organization.extend')).length,
        ).toBe(0);
      });

      it('refuses a suspended organization', async () => {
        const created = await createOk();
        const suspended = await team.browser.post(`${ORGS}/${created.organizationId}/suspend`, {
          reason: 'Hold',
        });
        expect(suspended.statusCode).toBe(200);
        const response = await team.browser.post(extendUrl(created.organizationId), {
          until: addDaysIso(today, 90),
          reason: 'Please',
        });
        expect(response.statusCode).toBe(409);
        expect(errorOf(response).message).toContain('Unsuspend');
      });

      it('an unknown organization is 404', async () => {
        const response = await team.browser.post(
          extendUrl('00000000-0000-4000-8000-000000000000'),
          { until: addDaysIso(today, 90), reason: 'x' },
        );
        expect(response.statusCode).toBe(404);
      });
    });

    describe('change seats', () => {
      const seatsUrl = (id: string) => `${ORGS}/${id}/seats`;

      it('any number of users during a free period, up and down', async () => {
        const created = await createOk({ seats: 5 });
        const up = await team.browser.post(seatsUrl(created.organizationId), { seats: 12 });
        expect(up.statusCode, up.body).toBe(200);
        expect(companySubscriptionSchema.parse(up.json()).seats).toBe(12);
        const down = await team.browser.post(seatsUrl(created.organizationId), { seats: 2 });
        expect(down.statusCode, down.body).toBe(200);
        expect(companySubscriptionSchema.parse(down.json()).seats).toBe(2);
        const same = await team.browser.post(seatsUrl(created.organizationId), { seats: 2 });
        expect(same.statusCode).toBe(409);
      });

      it('a sign-up trial keeps the old rule (no running paid period → refused)', async () => {
        const browser = new Browser(app);
        const { session } = await signUpCompany(browser);
        const response = await team.browser.post(seatsUrl(session.company.id), { seats: 3 });
        expect(response.statusCode).toBe(409);
        expect(errorOf(response).code).toBe('not_allowed');
      });

      it('a free organization that paid is active, not free: more users cost an Extra users payment', async () => {
        const created = await createOk({ seats: 3 });
        const quoted = await team.browser.get(
          `${ORGS}/${created.organizationId}/payments/quote?kind=SUBSCRIPTION&seats=3&months=1`,
        );
        const q = platformPaymentQuoteSchema.parse(quoted.json());
        const paid = await team.browser.post(`${ORGS}/${created.organizationId}/payments`, {
          kind: 'SUBSCRIPTION',
          seats: 3,
          months: 1,
          amount: q.amount,
          receivedOn: today,
          mode: 'UPI',
        });
        expect(paid.statusCode, paid.body).toBe(201);
        const response = await team.browser.post(seatsUrl(created.organizationId), { seats: 12 });
        expect(response.statusCode).toBe(409);
        expect(errorOf(response).message).toContain('Extra users payment');
      });

      it('a free organization whose period ended is no longer free: the old rule applies', async () => {
        const created = await createOk({ seats: 5 });
        await setFacts(created.organizationId, { trialEndsOn: addDaysIso(today, -1) });
        const response = await team.browser.post(seatsUrl(created.organizationId), { seats: 8 });
        expect(response.statusCode).toBe(409);
      });
    });
  },
);
