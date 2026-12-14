/**
 * My profile: every signed-in user reads their OWN details (from the session, never the request),
 * with the current session as the last login + device. Logged out → 401; a pending forced
 * password change → 403. There is no way to change the profile here (no PATCH).
 */
import { apiErrorBodySchema, myProfileSchema } from '@erp/shared';
import { eq } from 'drizzle-orm';
import type { FastifyInstance } from 'fastify';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { authUrl, Browser, nextEmail } from '../../../core/auth/test-support.js';
import { buildTestApp } from '../../../core/testing.js';
import { session, user } from '../../../db/schema/index.js';
import {
  acquireTestDatabase,
  DB_HOOK_TIMEOUT_MS,
  testDatabaseUrl,
  type TestDatabase,
} from '../../../db/testing/test-database.js';
import {
  roleIdByName,
  signInWithRole,
  signUpAdmin,
  type SignedInUser,
} from '../../settings/users/test-support.js';

const URL = '/api/me/profile';

describe.skipIf(testDatabaseUrl() === null)('My profile (needs the test database)', () => {
  let tdb: TestDatabase;
  let app: FastifyInstance;
  let admin: SignedInUser;

  beforeAll(async () => {
    tdb = await acquireTestDatabase();
    app = await buildTestApp({ deps: { db: tdb.handle } });
    admin = await signUpAdmin(app, 'Profile Co');
  }, DB_HOOK_TIMEOUT_MS);

  afterAll(async () => {
    await app.close();
    await tdb.release();
  });

  it('shows the signed-in admin their own details and the current session as last login', async () => {
    const response = await admin.browser.get(URL);
    expect(response.statusCode, response.body).toBe(200);
    const profile = myProfileSchema.parse(response.json());

    const [row] = await tdb.db
      .select({
        createdAt: session.createdAt,
        userAgent: session.userAgent,
        ipAddress: session.ipAddress,
      })
      .from(session)
      .innerJoin(user, eq(user.id, session.userId))
      .where(eq(user.email, admin.email));
    expect(profile).toEqual({
      name: admin.session.user.name,
      email: admin.email,
      mobile: null,
      roleName: 'Admin',
      companyName: 'Profile Co',
      lastLoginAt: row?.createdAt.toISOString(),
      signedInDevice: { userAgent: row?.userAgent, ipAddress: admin.browser.ip },
    });
  });

  it('shows a staff user their own details only, with the browser they logged in from', async () => {
    const staff = await signInWithRole(app, admin, 'Staff', 'Sita Staff');
    // A new login from another browser replaces the session (one device at a time).
    const browser = new Browser(app, '10.201.0.9');
    const login = await browser.request({
      method: 'POST',
      url: authUrl('login'),
      payload: { email: staff.email, password: staff.password },
      headers: { 'user-agent': 'Profile-Test-Browser/2.0' },
    });
    expect(login.statusCode, login.body).toBe(200);

    const response = await browser.get(URL);
    expect(response.statusCode, response.body).toBe(200);
    expect(myProfileSchema.parse(response.json())).toMatchObject({
      name: 'Sita Staff',
      email: staff.email,
      roleName: 'Staff',
      companyName: 'Profile Co',
      signedInDevice: { userAgent: 'Profile-Test-Browser/2.0', ipAddress: '10.201.0.9' },
    });
    // The replaced browser is signed out.
    expect((await staff.browser.get(URL)).statusCode).toBe(401);
  });

  it('answers 401 without a session', async () => {
    const response = await new Browser(app).get(URL);
    expect(response.statusCode).toBe(401);
  });

  it('answers 403 while a temporary password must still be changed', async () => {
    const email = nextEmail('temp');
    const created = await admin.browser.post('/api/settings/users', {
      name: 'Temp User',
      email,
      roleId: await roleIdByName(admin, 'Staff'),
      temporaryPassword: 'Temporary-pass-2026',
    });
    expect(created.statusCode, created.body).toBe(201);
    const browser = new Browser(app);
    const login = await browser.post(authUrl('login'), {
      email,
      password: 'Temporary-pass-2026',
    });
    expect(login.statusCode, login.body).toBe(200);

    const response = await browser.get(URL);
    expect(response.statusCode).toBe(403);
    expect(apiErrorBodySchema.parse(response.json()).error.code).toBe('password_change_required');
  });

  it('cannot be changed (no PATCH route)', async () => {
    const response = await admin.browser.request({
      method: 'PATCH',
      url: URL,
      payload: { name: 'Someone Else' },
    });
    expect(response.statusCode).toBe(404);
  });
});
