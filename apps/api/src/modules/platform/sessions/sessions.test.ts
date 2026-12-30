/**
 * Logged-in and online users on the test database: using the app keeps a session's last activity
 * fresh (at most one write a minute), the online counts follow it on the dashboard, the
 * organization list and the sessions card, and each organization shows only its own users.
 */
import {
  organizationListResponseSchema,
  organizationSessionsSchema,
  platformDashboardSchema,
} from '@erp/shared';
import { eq } from 'drizzle-orm';
import type { FastifyInstance } from 'fastify';
import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { authUrl } from '../../../core/auth/test-support.js';
import {
  signInPlatformUser,
  type SignedInPlatformUser,
} from '../../../core/platform/test-support.js';
import { buildTestApp } from '../../../core/testing.js';
import { companySubscriptions, session } from '../../../db/schema/index.js';
import {
  acquireTestDatabase,
  DB_HOOK_TIMEOUT_MS,
  testDatabaseUrl,
  type TestDatabase,
} from '../../../db/testing/test-database.js';
import {
  signInWithRole,
  signUpAdmin,
  type SignedInUser,
} from '../../settings/users/test-support.js';

const ORGS = '/api/platform/organizations';

describe.skipIf(testDatabaseUrl() === null)(
  'platform sessions and online users (needs the test database)',
  () => {
    let tdb: TestDatabase;
    let app: FastifyInstance;
    let team: SignedInPlatformUser;
    let a: SignedInUser;
    let aStaff: SignedInUser & { id: string };
    let b: SignedInUser;

    beforeAll(async () => {
      tdb = await acquireTestDatabase();
      app = await buildTestApp({ env: { RATE_LIMIT_MAX: '100000' }, deps: { db: tdb.handle } });
      await app.ready();
      team = await signInPlatformUser(app);
      a = await signUpAdmin(app, 'Org A Steel');
      aStaff = await signInWithRole(app, a, 'Staff', 'Alpha Staff');
      b = await signUpAdmin(app, 'Org B Plastics');
    }, DB_HOOK_TIMEOUT_MS);

    afterAll(async () => {
      await app.close();
      await tdb.release();
    });

    /** Sets when the user was last active. */
    async function seen(userId: string, minutesAgo: number): Promise<void> {
      await tdb.db
        .update(session)
        .set({ lastSeenAt: new Date(Date.now() - minutesAgo * 60_000) })
        .where(eq(session.userId, userId));
    }
    async function lastSeen(userId: string): Promise<number> {
      const [row] = await tdb.db
        .select({ at: session.lastSeenAt })
        .from(session)
        .where(eq(session.userId, userId));
      if (!row) throw new Error('No session');
      return row.at.getTime();
    }
    const minutesSince = async (userId: string) => (Date.now() - (await lastSeen(userId))) / 60_000;
    const sessionsOf = async (organizationId: string) =>
      organizationSessionsSchema.parse(
        (await team.browser.get(`${ORGS}/${organizationId}/sessions`)).json(),
      ).items;
    const online = async () =>
      platformDashboardSchema.parse((await team.browser.get('/api/platform/dashboard')).json())
        .usersOnline;
    const use = (user: SignedInUser) => user.browser.get(authUrl('session'));

    beforeEach(async () => {
      for (const id of [a.session.user.id, aStaff.id, b.session.user.id]) await seen(id, 0);
    });

    it('counts users online now, in total and per organization', async () => {
      expect(await online()).toEqual({ users: 3, organizations: 2 });
      await seen(aStaff.id, 4);
      expect(await online()).toEqual({ users: 3, organizations: 2 });
      await seen(aStaff.id, 6);
      expect(await online()).toEqual({ users: 2, organizations: 2 });
      await seen(b.session.user.id, 6);
      expect(await online()).toEqual({ users: 1, organizations: 1 });

      const list = organizationListResponseSchema.parse((await team.browser.get(ORGS)).json());
      const count = (id: string) => list.items.find((row) => row.id === id)?.usersOnline;
      expect(count(a.session.company.id)).toBe(1);
      expect(count(b.session.company.id)).toBe(0);
    });

    it('using the app makes a user online again, with at most one write a minute', async () => {
      await seen(aStaff.id, 30);
      expect((await use(aStaff)).statusCode).toBe(200);
      expect(await minutesSince(aStaff.id)).toBeLessThan(1);

      const before = await lastSeen(aStaff.id);
      await use(aStaff);
      expect(await lastSeen(aStaff.id)).toBe(before);
    });

    it('a suspended organization does not become online by an open tab', async () => {
      const suspend = (at: Date | null) =>
        tdb.db
          .update(companySubscriptions)
          .set({ suspendedAt: at, suspendedReason: at === null ? null : 'test' })
          .where(eq(companySubscriptions.companyId, b.session.company.id));
      await seen(b.session.user.id, 30);
      await suspend(new Date());
      try {
        await use(b);
        expect(await minutesSince(b.session.user.id)).toBeGreaterThan(29);
      } finally {
        await suspend(null);
      }
    });

    it('lists the own sessions, last active first, never a token', async () => {
      await seen(a.session.user.id, 20);
      const response = await team.browser.get(`${ORGS}/${a.session.company.id}/sessions`);
      expect(response.statusCode).toBe(200);
      const { items } = organizationSessionsSchema.parse(response.json());
      expect(items.map((row) => [row.userId, row.online])).toEqual([
        [aStaff.id, true],
        [a.session.user.id, false],
      ]);
      expect(items[0]).toMatchObject({ name: 'Alpha Staff', email: aStaff.email });
      const [stored] = await tdb.db.select().from(session).where(eq(session.userId, aStaff.id));
      expect(response.body).not.toContain(stored?.token);
      expect((await sessionsOf(b.session.company.id)).map((row) => row.userId)).toEqual([
        b.session.user.id,
      ]);
    });

    it('leaves out an expired session, and a user who was logged out', async () => {
      const gone = await signInWithRole(app, a, 'Staff', 'Gone Staff');
      const expired = await signInWithRole(app, a, 'Staff', 'Expired Staff');
      await tdb.db
        .update(session)
        .set({ expiresAt: new Date(Date.now() - 1000) })
        .where(eq(session.userId, expired.id));
      const loggedOut = await team.browser.post(
        `${ORGS}/${a.session.company.id}/users/${gone.id}/logout`,
      );
      expect(loggedOut.statusCode).toBe(204);
      const ids = (await sessionsOf(a.session.company.id)).map((row) => row.userId);
      expect(ids).not.toContain(gone.id);
      expect(ids).not.toContain(expired.id);
      expect(await online()).toEqual({ users: 3, organizations: 2 });
    });

    it('404 for an unknown organization, 401 without a platform session', async () => {
      expect((await team.browser.get(`${ORGS}/${randomUUID()}/sessions`)).statusCode).toBe(404);
      const own = `${ORGS}/${a.session.company.id}/sessions`;
      expect((await a.browser.get(own)).statusCode).toBe(401);
      expect((await app.inject({ method: 'GET', url: own })).statusCode).toBe(401);
    });
  },
);
