/**
 * Settings → Users: create with a temporary password, edit, reset password, deactivate, log out
 * everywhere; the last-active-Admin and self rules; Admin-only actions; email uniqueness;
 * inactive role; paging / search; cross-company isolation.
 */
import {
  apiErrorBodySchema,
  companyUserSchema,
  userListResponseSchema,
  type CompanyUser,
} from '@erp/shared';
import { and, eq } from 'drizzle-orm';
import type { FastifyInstance, LightMyRequestResponse } from 'fastify';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { auditLog } from '../../../db/schema/index.js';
import {
  acquireTestDatabase,
  DB_HOOK_TIMEOUT_MS,
  testDatabaseUrl,
  type TestDatabase,
} from '../../../db/testing/test-database.js';
import { authUrl, Browser, nextEmail, TEST_PASSWORD } from '../../../core/auth/test-support.js';
import { buildTestApp } from '../../../core/testing.js';
import { roleIdByName, signInWithRole, signUpAdmin, type SignedInUser } from './test-support.js';

const BASE = '/api/settings/users';
const TEMP = 'Temporary-pass-2026';

function errorOf(response: LightMyRequestResponse) {
  return apiErrorBodySchema.parse(response.json()).error;
}

describe.skipIf(testDatabaseUrl() === null)('settings users (needs the test database)', () => {
  let tdb: TestDatabase;
  let app: FastifyInstance;
  let admin: SignedInUser;

  beforeAll(async () => {
    tdb = await acquireTestDatabase();
    app = await buildTestApp({ deps: { db: tdb.handle } });
    admin = await signUpAdmin(app, 'Users Co');
  }, DB_HOOK_TIMEOUT_MS);

  afterAll(async () => {
    await app.close();
    await tdb.release();
  });

  async function create(roleName: string, overrides: Record<string, string> = {}) {
    return admin.browser.post(BASE, {
      name: 'Meena Shah',
      email: nextEmail('meena'),
      mobile: '98765 43210',
      roleId: await roleIdByName(admin, roleName),
      temporaryPassword: TEMP,
      ...overrides,
    });
  }

  it('creates a user who must change the temporary password at first login', async () => {
    const response = await create('Staff');
    expect(response.statusCode).toBe(201);
    const created = companyUserSchema.parse(response.json());
    expect(created).toMatchObject({
      name: 'Meena Shah',
      mobile: '9876543210',
      role: { name: 'Staff' },
      isActive: true,
      mustChangePassword: true,
    });
    const browser = new Browser(app);
    await browser.post(authUrl('login'), { email: created.email, password: TEMP });
    const blocked = await browser.get('/api/masters/uoms');
    expect(errorOf(blocked).code).toBe('password_change_required');

    const [audit] = await tdb.db
      .select()
      .from(auditLog)
      .where(and(eq(auditLog.action, 'settings.users.create'), eq(auditLog.entityId, created.id)));
    expect(JSON.stringify(audit?.changes)).not.toContain(TEMP);
  });

  it('409 email_taken on the email field for an email used anywhere in the app', async () => {
    const other = await signUpAdmin(app, 'Elsewhere Co');
    const response = await create('Staff', { email: other.email.toUpperCase() });
    expect(response.statusCode).toBe(409);
    const error = errorOf(response);
    expect(error.code).toBe('email_taken');
    expect(error.details?.fields).toEqual([expect.objectContaining({ path: 'email' })]);
  });

  it('refuses an inactive role and another company’s role as field errors on roleId', async () => {
    const role = await admin.browser.post('/api/settings/roles', {
      name: 'Old Role',
      permissions: [],
    });
    const roleId = role.json<{ id: string }>().id;
    await admin.browser.post(`/api/settings/roles/${roleId}/deactivate`);
    const inactive = await create('Staff', { roleId });
    expect(inactive.statusCode).toBe(400);
    expect(errorOf(inactive).details?.fields).toEqual([
      expect.objectContaining({
        path: 'roleId',
        message: 'Role Old Role is inactive. Choose an active one.',
      }),
    ]);

    const other = await signUpAdmin(app, 'Foreign Co');
    const foreign = await create('Staff', { roleId: await roleIdByName(other, 'Staff') });
    expect(foreign.statusCode).toBe(400);
    expect(errorOf(foreign).details?.fields).toEqual([
      expect.objectContaining({
        path: 'roleId',
        message: 'Role not found. Choose one from the list.',
      }),
    ]);
  });

  it('updates name, mobile and role, audited with before/after', async () => {
    const created = companyUserSchema.parse((await create('Staff')).json());
    const response = await admin.browser.request({
      method: 'PATCH',
      url: `${BASE}/${created.id}`,
      payload: { name: 'Meena S.', mobile: '', roleId: await roleIdByName(admin, 'Manager') },
    });
    expect(response.statusCode).toBe(200);
    expect(companyUserSchema.parse(response.json())).toMatchObject({
      name: 'Meena S.',
      mobile: null,
      role: { name: 'Manager' },
    });
    const [audit] = await tdb.db
      .select()
      .from(auditLog)
      .where(and(eq(auditLog.action, 'settings.users.update'), eq(auditLog.entityId, created.id)));
    expect(audit?.changes).toMatchObject({
      name: { from: 'Meena Shah', to: 'Meena S.' },
      mobile: { from: '9876543210', to: null },
      role: { from: { name: 'Staff' }, to: { name: 'Manager' } },
    });
  });

  it('keeps at least one active Admin; never deactivates yourself', async () => {
    const self = admin.session.user.id;
    const selfOff = await admin.browser.post(`${BASE}/${self}/deactivate`);
    expect(selfOff.statusCode).toBe(409);
    expect(errorOf(selfOff).message).toMatch(/can't deactivate yourself/);

    const demote = await admin.browser.request({
      method: 'PATCH',
      url: `${BASE}/${self}`,
      payload: { name: 'Owner', mobile: '', roleId: await roleIdByName(admin, 'Staff') },
    });
    expect(demote.statusCode).toBe(409);
    expect(errorOf(demote).message).toMatch(/last active Admin/);

    // With a second Admin, the first may step down.
    const second = companyUserSchema.parse((await create('Admin')).json());
    const ok = await admin.browser.request({
      method: 'PATCH',
      url: `${BASE}/${second.id}`,
      payload: { name: 'Second Admin', mobile: '', roleId: await roleIdByName(admin, 'Staff') },
    });
    expect(ok.statusCode).toBe(200);
  });

  it('only an Admin may give the Admin role or act on an Admin user', async () => {
    const managersRole = await admin.browser.post('/api/settings/roles', {
      name: 'User Manager',
      permissions: [
        'settings.users.view',
        'settings.users.create',
        'settings.users.edit',
        'settings.users.deactivate',
      ],
    });
    expect(managersRole.statusCode).toBe(201);
    const manager = await signInWithRole(app, admin, 'User Manager');
    const adminRoleId = await roleIdByName(admin, 'Admin');

    const selfPromote = await manager.browser.request({
      method: 'PATCH',
      url: `${BASE}/${manager.id}`,
      payload: { name: 'Me', mobile: '', roleId: adminRoleId },
    });
    expect(selfPromote.statusCode).toBe(409);
    expect(errorOf(selfPromote).message).toBe('Only an Admin can give the Admin role.');

    const resetAdmin = await manager.browser.post(
      `${BASE}/${admin.session.user.id}/reset-password`,
      {
        temporaryPassword: TEMP,
      },
    );
    expect(resetAdmin.statusCode).toBe(409);
    expect(errorOf(resetAdmin).message).toMatch(/Only an Admin can change an Admin user/);
  });

  it('reset password: forced change, every session ends, audited; never for yourself', async () => {
    const staff = await signInWithRole(app, admin, 'Staff');
    const response = await admin.browser.post(`${BASE}/${staff.id}/reset-password`, {
      temporaryPassword: 'Reset-temp-pass-2026',
    });
    expect(response.statusCode).toBe(200);
    expect(companyUserSchema.parse(response.json()).mustChangePassword).toBe(true);
    expect((await staff.browser.get(authUrl('session'))).statusCode).toBe(401);
    const login = await new Browser(app).post(authUrl('login'), {
      email: staff.email,
      password: 'Reset-temp-pass-2026',
    });
    expect(login.statusCode).toBe(200);
    const [audit] = await tdb.db
      .select()
      .from(auditLog)
      .where(
        and(eq(auditLog.action, 'settings.users.reset_password'), eq(auditLog.entityId, staff.id)),
      );
    expect(audit?.changes).toMatchObject({ sessionsEnded: 1 });
    expect(JSON.stringify(audit)).not.toContain('Reset-temp-pass-2026');

    const self = await admin.browser.post(`${BASE}/${admin.session.user.id}/reset-password`, {
      temporaryPassword: TEMP,
    });
    expect(self.statusCode).toBe(409);
  });

  it('deactivate ends sessions and blocks login; activate restores; log out everywhere', async () => {
    const staff = await signInWithRole(app, admin, 'Staff');
    const off = await admin.browser.post(`${BASE}/${staff.id}/deactivate`);
    expect(companyUserSchema.parse(off.json()).isActive).toBe(false);
    expect((await staff.browser.get(authUrl('session'))).statusCode).toBe(401);
    const blocked = await new Browser(app).post(authUrl('login'), {
      email: staff.email,
      password: TEST_PASSWORD,
    });
    expect(errorOf(blocked).code).toBe('account_disabled');

    await admin.browser.post(`${BASE}/${staff.id}/activate`);
    const browser = new Browser(app);
    expect(
      (await browser.post(authUrl('login'), { email: staff.email, password: TEST_PASSWORD }))
        .statusCode,
    ).toBe(200);
    const kicked = await admin.browser.post(`${BASE}/${staff.id}/logout`);
    expect(kicked.statusCode).toBe(200);
    expect((await browser.get(authUrl('session'))).statusCode).toBe(401);
  });

  it('lists with paging, search and status; other companies are invisible', async () => {
    const page = userListResponseSchema.parse(
      (await admin.browser.get(`${BASE}?pageSize=2&sort=name&status=all`)).json(),
    );
    expect(page.items).toHaveLength(2);
    expect(page.total).toBeGreaterThan(2);
    const all: CompanyUser[] = [];
    for (let p = 1; p <= Math.ceil(page.total / 2); p += 1) {
      const next = userListResponseSchema.parse(
        (
          await admin.browser.get(`${BASE}?pageSize=2&page=${String(p)}&sort=name&status=all`)
        ).json(),
      );
      all.push(...next.items);
    }
    expect(new Set(all.map((u) => u.id)).size).toBe(page.total);

    const found = userListResponseSchema.parse(
      (await admin.browser.get(`${BASE}?q=${encodeURIComponent(admin.email)}`)).json(),
    );
    expect(found.items.map((u) => u.id)).toEqual([admin.session.user.id]);

    const other = await signUpAdmin(app, 'Hidden Co');
    expect((await admin.browser.get(`${BASE}/${other.session.user.id}`)).statusCode).toBe(404);
    const theirs = userListResponseSchema.parse(
      (await admin.browser.get(`${BASE}?q=${encodeURIComponent(other.email)}&status=all`)).json(),
    );
    expect(theirs.total).toBe(0);
    const deactivateForeign = await admin.browser.post(
      `${BASE}/${other.session.user.id}/deactivate`,
    );
    expect(deactivateForeign.statusCode).toBe(404);
  });

  it('a Staff user cannot reach the users screen', async () => {
    const staff = await signInWithRole(app, admin, 'Staff');
    expect((await staff.browser.get(BASE)).statusCode).toBe(403);
    expect((await staff.browser.get('/api/settings/roles/options')).statusCode).toBe(403);
  });
});
