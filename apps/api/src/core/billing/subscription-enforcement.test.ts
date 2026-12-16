/**
 * Subscription enforcement inside the organization app (owner decisions 2026-12-15), on the test
 * database:
 *
 * - suspended: login refused with 403 `organization_suspended` only AFTER a correct password, every
 *   request of an existing session refused, logout still works;
 * - expired (after grace, or after an unpaid trial or free period): reads 200, writes 403
 *   `subscription_read_only`, except deactivate and log-out-everywhere; a user without the
 *   permission still gets `forbidden`; a free period extended after expiry writes again;
 * - seats: create / reactivate refused with 409 `seat_limit_reached` when every seat is used, with
 *   the trial, free plan or paid text; two parallel creates for the last seat give exactly one 201.
 *
 * Status is set by writing `company_subscriptions` directly (the facts the platform would store),
 * relative to today's India date, since the app uses the real clock.
 */
import {
  addDaysIso,
  apiErrorBodySchema,
  indiaToday,
  sessionResponseSchema,
  type SessionResponse,
} from '@erp/shared';
import { and, eq } from 'drizzle-orm';
import type { FastifyInstance, LightMyRequestResponse } from 'fastify';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { auditLog, companySubscriptions } from '../../db/schema/index.js';
import {
  acquireTestDatabase,
  DB_HOOK_TIMEOUT_MS,
  testDatabaseUrl,
  type TestDatabase,
} from '../../db/testing/test-database.js';
import {
  roleIdByName,
  setTestSeats,
  signInWithRole,
  signUpAdmin,
  type SignedInUser,
} from '../../modules/settings/users/test-support.js';
import { authUrl, Browser, nextEmail, signUpCompany, TEST_PASSWORD } from '../auth/test-support.js';
import { signInPlatformUser, type SignedInPlatformUser } from '../platform/test-support.js';
import { buildTestApp } from '../testing.js';

const USERS = '/api/settings/users';
const UOMS = '/api/masters/uoms';

function errorOf(response: LightMyRequestResponse) {
  return apiErrorBodySchema.parse(response.json()).error;
}

function today(): string {
  return indiaToday(new Date());
}

describe.skipIf(testDatabaseUrl() === null)(
  'subscription enforcement (needs the test database)',
  () => {
    let tdb: TestDatabase;
    let app: FastifyInstance;
    let team: SignedInPlatformUser;
    let codeCounter = 0;

    beforeAll(async () => {
      tdb = await acquireTestDatabase();
      app = await buildTestApp({ env: { RATE_LIMIT_MAX: '100000' }, deps: { db: tdb.handle } });
      await app.ready();
      team = await signInPlatformUser(app);
    }, DB_HOOK_TIMEOUT_MS);

    afterAll(async () => {
      await app.close();
      await tdb.release();
    });

    async function setFacts(
      companyId: string,
      facts: Partial<typeof companySubscriptions.$inferInsert>,
    ): Promise<void> {
      await tdb.db
        .update(companySubscriptions)
        .set(facts)
        .where(eq(companySubscriptions.companyId, companyId));
    }

    /** Expired after grace: paid until 8 days ago, trial long over. */
    async function expire(companyId: string): Promise<void> {
      await setFacts(companyId, {
        trialEndsOn: addDaysIso(today(), -60),
        paidUntil: addDaysIso(today(), -8),
        billingAnchorDay: 1,
      });
    }

    function createUom(as: SignedInUser): Promise<LightMyRequestResponse> {
      codeCounter += 1;
      return as.browser.post(UOMS, {
        code: `ZQ${String(codeCounter)}`,
        name: `Test unit ${String(codeCounter)}`,
        decimals: 0,
      });
    }

    async function createUser(
      admin: SignedInUser,
      roleName = 'Staff',
    ): Promise<LightMyRequestResponse> {
      return admin.browser.post(USERS, {
        name: 'New Person',
        email: nextEmail('seat'),
        roleId: await roleIdByName(admin, roleName),
        temporaryPassword: 'Temporary-pass-2026',
      });
    }

    describe('suspended organization', () => {
      it('refuses login after a correct password only, existing sessions, and allows logout', async () => {
        const admin = await signUpAdmin(app, 'Suspended Co');
        const companyId = admin.session.company.id;
        const suspend = await team.browser.post(
          `/api/platform/organizations/${companyId}/suspend`,
          { reason: 'Unpaid for two months' },
        );
        expect(suspend.statusCode, suspend.body).toBe(200);

        // Existing session: every non-public route refused, even the session route.
        for (const url of [authUrl('session'), UOMS, '/api/settings/subscription']) {
          const response = await admin.browser.get(url);
          expect(response.statusCode, url).toBe(403);
          expect(errorOf(response).code).toBe('organization_suspended');
        }
        const write = await createUom(admin);
        expect(write.statusCode).toBe(403);
        expect(errorOf(write).code).toBe('organization_suspended');

        // Logout still works.
        expect((await admin.browser.post(authUrl('logout'))).statusCode).toBe(204);

        // Wrong password: the generic 401, nothing about the suspension.
        const wrong = await new Browser(app).post(authUrl('login'), {
          email: admin.email,
          password: 'Wrong-password-2026',
        });
        expect(wrong.statusCode).toBe(401);
        expect(errorOf(wrong).code).toBe('invalid_credentials');

        // Correct password: told it is suspended, no session cookie.
        const browser = new Browser(app);
        const refused = await browser.post(authUrl('login'), {
          email: admin.email,
          password: admin.password,
        });
        expect(refused.statusCode).toBe(403);
        expect(errorOf(refused).code).toBe('organization_suspended');
        expect(browser.cookies.size).toBe(0);
        const audits = await tdb.db
          .select()
          .from(auditLog)
          .where(and(eq(auditLog.companyId, companyId), eq(auditLog.action, 'auth.login.failed')));
        expect(
          audits.some(
            (row) =>
              (row.changes as { reason?: string } | null)?.reason === 'organization_suspended',
          ),
        ).toBe(true);

        // Unsuspended: login works again.
        const unsuspend = await team.browser.post(
          `/api/platform/organizations/${companyId}/unsuspend`,
        );
        expect(unsuspend.statusCode).toBe(200);
        const again = await new Browser(app).post(authUrl('login'), {
          email: admin.email,
          password: admin.password,
        });
        expect(again.statusCode).toBe(200);
      });
    });

    describe('expired organization (read-only)', () => {
      let admin: SignedInUser;
      let staff: SignedInUser & { id: string };
      let other: SignedInUser & { id: string };

      beforeAll(async () => {
        admin = await signUpAdmin(app, 'Expired Co');
        staff = await signInWithRole(app, admin, 'Staff');
        other = await signInWithRole(app, admin, 'Manager');
        await expire(admin.session.company.id);
      });

      it('still logs in and reads; the session says expired / read_only', async () => {
        const browser = new Browser(app);
        const login = await browser.post(authUrl('login'), {
          email: admin.email,
          password: admin.password,
        });
        expect(login.statusCode).toBe(200);
        admin = { ...admin, browser };
        const session: SessionResponse = sessionResponseSchema.parse(
          (await browser.get(authUrl('session'))).json(),
        );
        expect(session.subscription).toMatchObject({ status: 'expired', access: 'read_only' });
        expect((await browser.get(UOMS)).statusCode).toBe(200);
        expect((await browser.get(USERS)).statusCode).toBe(200);
        expect((await browser.get('/api/settings/subscription')).statusCode).toBe(200);
      });

      it('refuses writes with 403 subscription_read_only', async () => {
        const uom = await createUom(admin);
        expect(uom.statusCode).toBe(403);
        expect(errorOf(uom).code).toBe('subscription_read_only');

        const user = await createUser(admin);
        expect(user.statusCode).toBe(403);
        expect(errorOf(user).code).toBe('subscription_read_only');

        const edit = await admin.browser.request({
          method: 'PATCH',
          url: `${USERS}/${other.id}`,
          payload: { name: 'Renamed', email: other.email, roleId: other.session.role?.id },
        });
        expect(edit.statusCode).toBe(403);
        expect(errorOf(edit).code).toBe('subscription_read_only');
      });

      it('a user without the permission gets forbidden, not read-only', async () => {
        const response = await staff.browser.post(USERS, {
          name: 'New Person',
          email: nextEmail('seat'),
          roleId: staff.session.role?.id,
          temporaryPassword: 'Temporary-pass-2026',
        });
        expect(response.statusCode).toBe(403);
        expect(errorOf(response).code).toBe('forbidden');
      });

      it('allows log-out-everywhere and deactivate; refuses reactivate', async () => {
        const logout = await admin.browser.post(`${USERS}/${other.id}/logout`);
        expect(logout.statusCode, logout.body).toBe(200);
        const off = await admin.browser.post(`${USERS}/${other.id}/deactivate`);
        expect(off.statusCode, off.body).toBe(200);
        const on = await admin.browser.post(`${USERS}/${other.id}/activate`);
        expect(on.statusCode).toBe(403);
        expect(errorOf(on).code).toBe('subscription_read_only');
      });

      it('change password (a session route) stays possible', async () => {
        const changed = await staff.browser.post(authUrl('changePassword'), {
          currentPassword: TEST_PASSWORD,
          newPassword: 'Changed-strong-2026',
        });
        expect(changed.statusCode).toBe(200);
      });

      it('grace (paidUntil + 7) still writes; paidUntil + 8 does not', async () => {
        const graceAdmin = await signUpAdmin(app, 'Grace Co');
        const id = graceAdmin.session.company.id;
        await setFacts(id, {
          trialEndsOn: addDaysIso(today(), -60),
          paidUntil: addDaysIso(today(), -7),
          billingAnchorDay: 1,
        });
        expect((await createUom(graceAdmin)).statusCode).toBe(201);
        await setFacts(id, { paidUntil: addDaysIso(today(), -8) });
        const refused = await createUom(graceAdmin);
        expect(refused.statusCode).toBe(403);
        expect(errorOf(refused).code).toBe('subscription_read_only');
      });

      it('an unpaid trial is read-only the day after it ends (no grace)', async () => {
        const trialAdmin = await signUpAdmin(app, 'Trial Over Co');
        const id = trialAdmin.session.company.id;
        await setFacts(id, { trialEndsOn: today() });
        expect((await createUom(trialAdmin)).statusCode).toBe(201);
        await setFacts(id, { trialEndsOn: addDaysIso(today(), -1) });
        const refused = await createUom(trialAdmin);
        expect(refused.statusCode).toBe(403);
        expect(errorOf(refused).code).toBe('subscription_read_only');
      });

      it('a free period: full access on its last day, read-only the day after, full again once extended', async () => {
        const freeAdmin = await signUpAdmin(app, 'Free Over Co');
        const id = freeAdmin.session.company.id;
        await setFacts(id, { trialKind: 'FREE', trialEndsOn: today(), seats: 3 });
        const lastDay = sessionResponseSchema.parse(
          (await freeAdmin.browser.get(authUrl('session'))).json(),
        );
        expect(lastDay.subscription).toMatchObject({
          status: 'free',
          access: 'full',
          trialKind: 'FREE',
        });
        expect((await createUom(freeAdmin)).statusCode).toBe(201);

        await setFacts(id, { trialEndsOn: addDaysIso(today(), -1) });
        const after = sessionResponseSchema.parse(
          (await freeAdmin.browser.get(authUrl('session'))).json(),
        );
        expect(after.subscription).toMatchObject({ status: 'expired', access: 'read_only' });
        const refused = await createUom(freeAdmin);
        expect(refused.statusCode).toBe(403);
        expect(errorOf(refused).code).toBe('subscription_read_only');

        // Never paid → the team may extend it after expiry; the organization can write again.
        const extended = await team.browser.post(`/api/platform/organizations/${id}/extend`, {
          until: addDaysIso(today(), 7),
          reason: 'More time to decide',
        });
        expect(extended.statusCode, extended.body).toBe(200);
        expect((await createUom(freeAdmin)).statusCode).toBe(201);
      });
    });

    describe('seats', () => {
      it('a new company is a 1-seat trial: creating a second user gives the trial text', async () => {
        const browser = new Browser(app);
        const { session } = await signUpCompany(browser, { companyName: 'Fresh Trial Co' });
        expect(session.subscription).toMatchObject({
          status: 'trial',
          seats: 1,
          seatsUsed: 1,
          planName: 'Solo',
        });
        const admin: SignedInUser = { browser, email: '', password: TEST_PASSWORD, session };
        const response = await createUser(admin);
        expect(response.statusCode).toBe(409);
        const error = errorOf(response);
        expect(error.code).toBe('seat_limit_reached');
        expect(error.message).toBe(
          'The free trial allows 1 user. Contact Cipherverse to add more users.',
        );
        expect(error.details).toEqual({ seats: 1, seatsUsed: 1 });
      });

      it('a free organization gets the free plan text when its seats are used', async () => {
        const admin = await signUpAdmin(app, 'Free Seats Co');
        const id = admin.session.company.id;
        await setFacts(id, { trialKind: 'FREE', trialEndsOn: addDaysIso(today(), 10), seats: 2 });
        expect((await createUser(admin)).statusCode).toBe(201);
        const refused = await createUser(admin);
        expect(refused.statusCode).toBe(409);
        const error = errorOf(refused);
        expect(error.code).toBe('seat_limit_reached');
        expect(error.message).toBe(
          'Your free plan allows 2 users. Contact Cipherverse to add more users.',
        );
        expect(error.details).toEqual({ seats: 2, seatsUsed: 2 });
      });

      it('a paid organization gets the paid text, plural', async () => {
        const admin = await signUpAdmin(app, 'Paid Seats Co');
        const id = admin.session.company.id;
        await setTestSeats(app, id, 2);
        await setFacts(id, {
          trialEndsOn: addDaysIso(today(), -60),
          paidUntil: addDaysIso(today(), 10),
          billingAnchorDay: 1,
        });
        expect((await createUser(admin)).statusCode).toBe(201);
        const refused = await createUser(admin);
        expect(refused.statusCode).toBe(409);
        expect(errorOf(refused).message).toBe(
          'All 2 paid users are in use. Contact Cipherverse to add a user.',
        );
      });

      it('reactivating a user needs a free seat; deactivating frees one', async () => {
        const admin = await signUpAdmin(app, 'Reactivate Co');
        const id = admin.session.company.id;
        await setTestSeats(app, id, 2);
        const first = await createUser(admin);
        expect(first.statusCode).toBe(201);
        const firstId = first.json<{ id: string }>().id;

        expect((await admin.browser.post(`${USERS}/${firstId}/deactivate`)).statusCode).toBe(200);
        // The freed seat can be taken by a new user …
        expect((await createUser(admin)).statusCode).toBe(201);
        // … and then the old user cannot come back.
        const back = await admin.browser.post(`${USERS}/${firstId}/activate`);
        expect(back.statusCode).toBe(409);
        expect(errorOf(back).code).toBe('seat_limit_reached');
        expect(errorOf(back).message).toBe(
          'The free trial allows 2 users. Contact Cipherverse to add more users.',
        );

        await setTestSeats(app, id, 3);
        expect((await admin.browser.post(`${USERS}/${firstId}/activate`)).statusCode).toBe(200);
      });

      it('two parallel creates for the last seat: exactly one 201', async () => {
        const admin = await signUpAdmin(app, 'Race Co');
        await setTestSeats(app, admin.session.company.id, 2);
        const roleId = await roleIdByName(admin, 'Staff');
        const body = () => ({
          name: 'Racer',
          email: nextEmail('race'),
          roleId,
          temporaryPassword: 'Temporary-pass-2026',
        });
        const results = await Promise.all([
          admin.browser.post(USERS, body()),
          admin.browser.post(USERS, body()),
          admin.browser.post(USERS, body()),
        ]);
        const codes = results.map((r) => r.statusCode).sort();
        expect(codes).toEqual([201, 409, 409]);
        const session = sessionResponseSchema.parse(
          (await admin.browser.get(authUrl('session'))).json(),
        );
        expect(session.subscription?.seatsUsed).toBe(2);
      });
    });
  },
);
