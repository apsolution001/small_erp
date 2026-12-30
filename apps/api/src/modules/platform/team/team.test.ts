/**
 * Managing the Cipherverse team on the test database: add with a temporary password, switch off and
 * on, log out, reset; never on yourself; two members can't switch each other off; organization
 * sessions have no access.
 */
import {
  apiErrorBodySchema,
  issuedPasswordSchema,
  PLATFORM_AUTH_ROUTES,
  teamMemberListResponseSchema,
} from '@erp/shared';
import { eq, inArray } from 'drizzle-orm';
import type { FastifyInstance } from 'fastify';
import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { Browser, nextEmail } from '../../../core/auth/test-support.js';
import {
  platformAuthUrl,
  signInPlatformUser,
  type SignedInPlatformUser,
} from '../../../core/platform/test-support.js';
import { buildTestApp } from '../../../core/testing.js';
import { platformAuditLog, platformSessions, platformUsers } from '../../../db/schema/index.js';
import {
  acquireTestDatabase,
  DB_HOOK_TIMEOUT_MS,
  testDatabaseUrl,
  type TestDatabase,
} from '../../../db/testing/test-database.js';
import { signUpAdmin } from '../../settings/users/test-support.js';

const TEAM = '/api/platform/team';
const ME = `/api${PLATFORM_AUTH_ROUTES.me}`;

describe.skipIf(testDatabaseUrl() === null)('platform team (needs the test database)', () => {
  let tdb: TestDatabase;
  let app: FastifyInstance;
  let boss: SignedInPlatformUser;
  let member: SignedInPlatformUser;

  beforeAll(async () => {
    tdb = await acquireTestDatabase();
    app = await buildTestApp({ env: { RATE_LIMIT_MAX: '100000' }, deps: { db: tdb.handle } });
    await app.ready();
    boss = await signInPlatformUser(app, { name: 'Boss' });
  }, DB_HOOK_TIMEOUT_MS);

  afterAll(async () => {
    await app.close();
    await tdb.release();
  });

  // Every test gets its own signed-in member.
  beforeEach(async () => {
    member = await signInPlatformUser(app, { name: 'Asha Patel' });
  });

  const act = (action: string, id = member.id, by = boss) =>
    by.browser.post(`${TEAM}/${id}/${action}`);
  const login = (email: string, password: string, browser = new Browser(app)) =>
    browser.post(platformAuthUrl('login'), { email, password });
  const sessionsOf = (id: string) =>
    tdb.db.$count(platformSessions, eq(platformSessions.platformUserId, id));
  const isActive = async (id: string) =>
    (
      await tdb.db
        .select({ on: platformUsers.isActive })
        .from(platformUsers)
        .where(eq(platformUsers.id, id))
    )[0]?.on;
  const auditOf = async (id: string) =>
    (await tdb.db.select().from(platformAuditLog).where(eq(platformAuditLog.entityId, id))).filter(
      (row) => row.action.startsWith('platform.user.'),
    );
  const list = async (query: string) =>
    teamMemberListResponseSchema.parse((await boss.browser.get(`${TEAM}?${query}`)).json());

  describe('add', () => {
    it('gives a temporary password that must be changed first, and audits without it', async () => {
      const email = nextEmail('newmember');
      const response = await boss.browser.post(TEAM, {
        name: ' New Member ',
        email: email.toUpperCase(),
      });
      expect(response.statusCode).toBe(201);
      expect(response.headers['cache-control']).toBe('no-store');
      const issued = issuedPasswordSchema.parse(response.json());
      expect(issued.email).toBe(email);

      const browser = new Browser(app);
      expect((await login(email, issued.temporaryPassword, browser)).statusCode).toBe(200);
      const blocked = await browser.get(TEAM);
      expect(blocked.statusCode).toBe(403);
      expect(apiErrorBodySchema.parse(blocked.json()).error.code).toBe('password_change_required');

      const row = (await list(`q=${encodeURIComponent(email)}`)).items[0];
      expect(row).toMatchObject({ name: 'New Member', isActive: true, mustChangePassword: true });
      const audit = await auditOf(row?.id ?? '');
      expect(audit.map((entry) => entry.action)).toEqual(['platform.user.create']);
      expect(audit[0]?.platformUserId).toBe(boss.id);
      expect(JSON.stringify(audit)).not.toContain(issued.temporaryPassword);
    });

    it('refuses an email that is already in the team, whatever its case', async () => {
      const response = await boss.browser.post(TEAM, {
        name: 'Twin',
        email: member.email.toUpperCase(),
      });
      expect(response.statusCode).toBe(409);
      const { error } = apiErrorBodySchema.parse(response.json());
      expect(error.code).toBe('email_taken');
      expect(error.details).toMatchObject({ fields: [{ path: 'email' }] });
    });

    it.each([
      ['an empty name', { name: '  ', email: 'someone@example.com' }],
      ['a name over 100 characters', { name: 'x'.repeat(101), email: 'someone@example.com' }],
      ['a malformed email', { name: 'Someone', email: 'not-an-email' }],
      ['no body', {}],
    ])('refuses %s', async (_case, body) => {
      expect((await boss.browser.post(TEAM, body)).statusCode).toBe(400);
    });
  });

  it('lists active members by default, inactive ones on request, never a password hash', async () => {
    await act('deactivate');
    const q = `q=${encodeURIComponent(member.email)}`;
    expect((await list(q)).total).toBe(0);
    expect((await list(`${q}&status=inactive`)).items.map((row) => row.id)).toEqual([member.id]);
    const all = await boss.browser.get(`${TEAM}?${q}&status=all`);
    expect(all.body).not.toMatch(/hash/i);
    expect(teamMemberListResponseSchema.parse(all.json()).items[0]?.lastLoginAt).not.toBeNull();
  });

  it('deactivate ends the sessions and blocks login; activate lets them in again', async () => {
    expect((await act('deactivate')).statusCode).toBe(204);
    expect(await sessionsOf(member.id)).toBe(0);
    expect((await member.browser.get(ME)).statusCode).toBe(401);
    expect((await login(member.email, member.password)).statusCode).toBe(403);
    expect((await act('deactivate')).statusCode).toBe(409);

    expect((await act('activate')).statusCode).toBe(204);
    expect((await login(member.email, member.password)).statusCode).toBe(200);
    expect((await act('activate')).statusCode).toBe(409);
    // The two refusals wrote nothing.
    expect((await auditOf(member.id)).map((row) => row.action).sort()).toEqual([
      'platform.user.activate',
      'platform.user.create',
      'platform.user.deactivate',
    ]);
  });

  it('log out ends every session, on every device, and keeps the member active', async () => {
    await login(member.email, member.password);
    expect(await sessionsOf(member.id)).toBe(2);
    expect((await act('logout')).statusCode).toBe(204);
    expect(await sessionsOf(member.id)).toBe(0);
    expect(await isActive(member.id)).toBe(true);
    // The one who acted stays signed in.
    expect((await boss.browser.get(ME)).statusCode).toBe(200);
  });

  it('reset replaces the password, ends the sessions and forces a change', async () => {
    const response = await act('reset-password');
    expect(response.statusCode).toBe(200);
    expect(response.headers['cache-control']).toBe('no-store');
    const issued = issuedPasswordSchema.parse(response.json());
    expect(issued.email).toBe(member.email);
    expect(await sessionsOf(member.id)).toBe(0);
    expect((await login(member.email, member.password)).statusCode).toBe(401);
    const signedIn = await login(member.email, issued.temporaryPassword);
    expect(signedIn.statusCode).toBe(200);
    expect(signedIn.json()).toMatchObject({ user: { mustChangePassword: true } });
    expect(JSON.stringify(await auditOf(member.id))).not.toContain(issued.temporaryPassword);
  });

  it.each(['deactivate', 'activate', 'logout', 'reset-password'])(
    '%s: never on yourself, 404 for an unknown member',
    async (action) => {
      const own = await act(action, member.id, member);
      expect(own.statusCode).toBe(409);
      expect(apiErrorBodySchema.parse(own.json()).error.code).toBe('not_allowed');
      expect((await member.browser.get(ME)).statusCode).toBe(200);
      expect((await auditOf(member.id)).map((row) => row.action)).toEqual(['platform.user.create']);
      expect((await act(action, randomUUID())).statusCode).toBe(404);
    },
  );

  it('two members who switch each other off at the same moment: only one succeeds', async () => {
    const other = await signInPlatformUser(app, { name: 'Other' });
    const answers = await Promise.all([
      act('deactivate', other.id, member),
      act('deactivate', member.id, other),
    ]);
    expect(answers.map((answer) => answer.statusCode).sort()).toEqual([204, 401]);
    const rows = await tdb.db
      .select({ on: platformUsers.isActive })
      .from(platformUsers)
      .where(inArray(platformUsers.id, [member.id, other.id]));
    expect(rows.filter((row) => row.on)).toHaveLength(1);
  });

  it('is closed to anonymous callers and organization Admins', async () => {
    const admin = await signUpAdmin(app, 'Org A Steel');
    const input = { name: 'Intruder', email: nextEmail('intruder') };
    expect((await app.inject({ method: 'GET', url: TEAM })).statusCode).toBe(401);
    expect((await admin.browser.get(TEAM)).statusCode).toBe(401);
    expect((await admin.browser.post(TEAM, input)).statusCode).toBe(401);
    for (const action of ['deactivate', 'activate', 'logout', 'reset-password']) {
      const response = await admin.browser.post(`${TEAM}/${member.id}/${action}`);
      expect(response.statusCode).toBe(401);
    }
    expect(await sessionsOf(member.id)).toBe(1);
  });
});
