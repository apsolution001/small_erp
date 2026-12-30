/**
 * The Cipherverse team acts on an organization's user, on the test database: sessions end, the
 * temporary password works once, the organization's own rules hold (last active Admin, seats), a
 * refusal leaves no trace, and a user is reachable only through their own organization.
 */
import {
  apiErrorBodySchema,
  organizationDetailSchema,
  organizationUserPasswordSchema,
  platformAuditListResponseSchema,
} from '@erp/shared';
import { and, eq } from 'drizzle-orm';
import type { FastifyInstance } from 'fastify';
import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { authUrl, Browser } from '../../../core/auth/test-support.js';
import {
  signInPlatformUser,
  type SignedInPlatformUser,
} from '../../../core/platform/test-support.js';
import { buildTestApp } from '../../../core/testing.js';
import { auditLog, platformAuditLog, session, user } from '../../../db/schema/index.js';
import {
  acquireTestDatabase,
  DB_HOOK_TIMEOUT_MS,
  testDatabaseUrl,
  type TestDatabase,
} from '../../../db/testing/test-database.js';
import {
  setTestSeats,
  signInWithRole,
  signUpAdmin,
  TEST_SEATS,
  type SignedInUser,
} from '../../settings/users/test-support.js';

describe.skipIf(testDatabaseUrl() === null)(
  'platform organization users (needs the test database)',
  () => {
    let tdb: TestDatabase;
    let app: FastifyInstance;
    let team: SignedInPlatformUser;
    let a: SignedInUser;
    let b: SignedInUser;
    let staff: SignedInUser & { id: string };

    beforeAll(async () => {
      tdb = await acquireTestDatabase();
      app = await buildTestApp({ env: { RATE_LIMIT_MAX: '100000' }, deps: { db: tdb.handle } });
      await app.ready();
      team = await signInPlatformUser(app);
      a = await signUpAdmin(app, 'Org A Steel');
      b = await signUpAdmin(app, 'Org B Plastics');
    }, DB_HOOK_TIMEOUT_MS);

    afterAll(async () => {
      await app.close();
      await tdb.release();
    });

    // Every test gets its own signed-in user.
    beforeEach(async () => {
      staff = await signInWithRole(app, a, 'Staff', 'Alpha Staff');
    });

    const path = (organizationId: string, userId: string, action: string) =>
      `/api/platform/organizations/${organizationId}/users/${userId}/${action}`;
    const act = (action: string, userId = staff.id, organizationId = a.session.company.id) =>
      team.browser.post(path(organizationId, userId, action));
    const sessionsOf = (userId: string) => tdb.db.$count(session, eq(session.userId, userId));
    const isActive = async (userId: string) =>
      (await tdb.db.select({ on: user.isActive }).from(user).where(eq(user.id, userId)))[0]?.on;
    const platformActions = async (userId: string) =>
      (
        await tdb.db
          .select({ action: platformAuditLog.action })
          .from(platformAuditLog)
          .where(eq(platformAuditLog.entityId, userId))
      ).map((row) => row.action);
    const login = (password: string) =>
      new Browser(app).post(authUrl('login'), { email: staff.email, password });

    it('deactivate ends the sessions and blocks login; activate lets them in again', async () => {
      expect((await act('deactivate')).statusCode).toBe(204);
      expect(await isActive(staff.id)).toBe(false);
      expect(await sessionsOf(staff.id)).toBe(0);
      expect((await login(staff.password)).statusCode).not.toBe(200);
      expect((await act('deactivate')).statusCode).toBe(409);

      expect((await act('activate')).statusCode).toBe(204);
      expect((await login(staff.password)).statusCode).toBe(200);
      expect((await act('activate')).statusCode).toBe(409);
      // The two refusals wrote nothing.
      expect((await platformActions(staff.id)).sort()).toEqual([
        'platform.organization_user.activate',
        'platform.organization_user.deactivate',
      ]);
    });

    it('log out ends every session and keeps the user active', async () => {
      expect(await sessionsOf(staff.id)).toBe(1);
      expect((await act('logout')).statusCode).toBe(204);
      expect(await sessionsOf(staff.id)).toBe(0);
      expect(await isActive(staff.id)).toBe(true);
      expect((await login(staff.password)).statusCode).toBe(200);
    });

    it('reset gives a temporary password that must be changed, and audits without it', async () => {
      const response = await act('reset-password');
      expect(response.statusCode).toBe(200);
      expect(response.headers['cache-control']).toBe('no-store');
      const { email, temporaryPassword } = organizationUserPasswordSchema.parse(response.json());
      expect(email).toBe(staff.email);
      expect(await sessionsOf(staff.id)).toBe(0);
      expect((await login(staff.password)).statusCode).not.toBe(200);
      expect((await login(temporaryPassword)).statusCode).toBe(200);

      const detail = organizationDetailSchema.parse(
        (await team.browser.get(`/api/platform/organizations/${a.session.company.id}`)).json(),
      );
      expect(detail.users.find((row) => row.id === staff.id)?.mustChangePassword).toBe(true);

      const rows = [
        ...(await tdb.db
          .select()
          .from(platformAuditLog)
          .where(eq(platformAuditLog.entityId, staff.id))),
        ...(await tdb.db.select().from(auditLog).where(eq(auditLog.entityId, staff.id))),
      ];
      expect(JSON.stringify(rows)).not.toContain(temporaryPassword);
    });

    it('writes the organization audit row without a user, and a readable platform row', async () => {
      await act('logout');
      const own = await tdb.db
        .select()
        .from(auditLog)
        .where(and(eq(auditLog.entityId, staff.id), eq(auditLog.action, 'settings.users.logout')));
      expect(own).toHaveLength(1);
      expect(own[0]).toMatchObject({ companyId: a.session.company.id, userId: null });

      const trail = platformAuditListResponseSchema.parse(
        (
          await team.browser.get(`/api/platform/organizations/${a.session.company.id}/audit`)
        ).json(),
      );
      expect(trail.items[0]).toMatchObject({
        actorName: team.name,
        summary: `User logged out everywhere: Alpha Staff (${staff.email})`,
      });
    });

    it('never deactivates the last active Admin, and leaves no audit row', async () => {
      const adminId = b.session.user.id;
      const refused = await act('deactivate', adminId, b.session.company.id);
      expect(refused.statusCode).toBe(409);
      expect(apiErrorBodySchema.parse(refused.json()).error.message).toContain('last active Admin');
      expect(await isActive(adminId)).toBe(true);
      expect(await platformActions(adminId)).toEqual([]);
    });

    it('activates only when a seat is free', async () => {
      await act('deactivate');
      try {
        await setTestSeats(app, a.session.company.id, 1);
        const refused = await act('activate');
        expect(refused.statusCode).toBe(409);
        const { error } = apiErrorBodySchema.parse(refused.json());
        expect(error.code).toBe('seat_limit_reached');
        expect(error.message).not.toContain('Contact Cipherverse');
        expect(await isActive(staff.id)).toBe(false);
      } finally {
        await setTestSeats(app, a.session.company.id, TEST_SEATS);
      }
    });

    it.each(['deactivate', 'activate', 'logout', 'reset-password'])(
      '%s: 404 through another organization, 401 without a platform session',
      async (action) => {
        expect((await act(action, staff.id, b.session.company.id)).statusCode).toBe(404);
        expect((await act(action, randomUUID())).statusCode).toBe(404);
        expect((await act(action, staff.id, randomUUID())).statusCode).toBe(404);
        const own = path(a.session.company.id, staff.id, action);
        expect((await a.browser.post(own)).statusCode).toBe(401);
        expect((await app.inject({ method: 'POST', url: own })).statusCode).toBe(401);
        expect(await sessionsOf(staff.id)).toBe(1);
        expect(await platformActions(staff.id)).toEqual([]);
      },
    );
  },
);
