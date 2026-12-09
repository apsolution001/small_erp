/**
 * Settings → Roles: list / get / create / update / activate rules, Admin read-only, name
 * uniqueness, permission effect on the next request, cross-company isolation, permission denials.
 */
import {
  ALL_PERMISSIONS,
  apiErrorBodySchema,
  roleListResponseSchema,
  roleSchema,
  type Role,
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
import { buildTestApp } from '../../../core/testing.js';
import {
  roleIdByName,
  signInWithRole,
  signUpAdmin,
  type SignedInUser,
} from '../users/test-support.js';

const BASE = '/api/settings/roles';

function errorOf(response: LightMyRequestResponse) {
  return apiErrorBodySchema.parse(response.json()).error;
}

describe.skipIf(testDatabaseUrl() === null)('settings roles (needs the test database)', () => {
  let tdb: TestDatabase;
  let app: FastifyInstance;
  let admin: SignedInUser;

  beforeAll(async () => {
    tdb = await acquireTestDatabase();
    app = await buildTestApp({ deps: { db: tdb.handle } });
    admin = await signUpAdmin(app, 'Roles Co');
  }, DB_HOOK_TIMEOUT_MS);

  afterAll(async () => {
    await app.close();
    await tdb.release();
  });

  async function createRole(name: string, permissions: string[] = []): Promise<Role> {
    const response = await admin.browser.post(BASE, { name, permissions });
    expect(response.statusCode).toBe(201);
    return roleSchema.parse(response.json());
  }

  it('lists the default roles with permissions and user counts', async () => {
    const response = await admin.browser.get(`${BASE}?sort=name`);
    expect(response.statusCode).toBe(200);
    const page = roleListResponseSchema.parse(response.json());
    const byName = Object.fromEntries(page.items.map((r) => [r.name, r]));
    expect(byName.Admin).toMatchObject({ isAdmin: true, userCount: 1, isDefault: true });
    expect(byName.Admin?.permissions).toEqual([...ALL_PERMISSIONS]);
    expect(byName.Staff?.permissions).toContain('masters.uom.view');
    expect(byName.Manager?.userCount).toBe(0);
  });

  it('creates a role (permissions de-duplicated) and audits it', async () => {
    const role = await createRole('Storekeeper', [
      'masters.uom.view',
      'masters.uom.view',
      'masters.item.view',
    ]);
    expect(role).toMatchObject({ isAdmin: false, isDefault: false, isActive: true, userCount: 0 });
    expect(role.permissions).toEqual(['masters.item.view', 'masters.uom.view']);
    const [row] = await tdb.db
      .select()
      .from(auditLog)
      .where(and(eq(auditLog.action, 'settings.roles.create'), eq(auditLog.entityId, role.id)));
    expect(row?.userId).toBe(admin.session.user.id);
  });

  it('rejects a duplicate name in any case as a field error on name', async () => {
    await createRole('Accounts');
    const response = await admin.browser.post(BASE, { name: '  ACCOUNTS ', permissions: [] });
    expect(response.statusCode).toBe(400);
    expect(errorOf(response).details?.fields).toEqual([
      expect.objectContaining({
        path: 'name',
        message: 'A role named ACCOUNTS already exists. Use a different name.',
      }),
    ]);
  });

  it('rejects an unknown permission key', async () => {
    const response = await admin.browser.post(BASE, {
      name: 'Bad',
      permissions: ['masters.nothing.view'],
    });
    expect(response.statusCode).toBe(400);
  });

  it('the Admin role cannot be edited or deactivated', async () => {
    const adminRoleId = await roleIdByName(admin, 'Admin');
    const edit = await admin.browser.request({
      method: 'PATCH',
      url: `${BASE}/${adminRoleId}`,
      payload: { name: 'Boss', permissions: [] },
    });
    expect(edit.statusCode).toBe(409);
    expect(errorOf(edit).code).toBe('not_allowed');
    const off = await admin.browser.post(`${BASE}/${adminRoleId}/deactivate`);
    expect(errorOf(off).code).toBe('not_allowed');
  });

  it('a permission change applies to the next request of users with that role', async () => {
    const staff = await signInWithRole(app, admin, 'Staff');
    expect((await staff.browser.get('/api/masters/uoms/export')).statusCode).toBe(403);
    const staffId = await roleIdByName(admin, 'Staff');
    const current = roleSchema.parse((await admin.browser.get(`${BASE}/${staffId}`)).json());
    const updated = await admin.browser.request({
      method: 'PATCH',
      url: `${BASE}/${staffId}`,
      payload: { name: 'Staff', permissions: [...current.permissions, 'masters.uom.export'] },
    });
    expect(updated.statusCode).toBe(200);
    expect((await staff.browser.get('/api/masters/uoms/export')).statusCode).toBe(200);
    const [audit] = await tdb.db
      .select()
      .from(auditLog)
      .where(and(eq(auditLog.action, 'settings.roles.update'), eq(auditLog.entityId, staffId)));
    expect(audit?.changes).toEqual({ permissions: { added: ['masters.uom.export'], removed: [] } });
  });

  it('a role cannot be deactivated while users have it; an empty one can, and back', async () => {
    const managerId = await roleIdByName(admin, 'Manager');
    await signInWithRole(app, admin, 'Manager');
    const refused = await admin.browser.post(`${BASE}/${managerId}/deactivate`);
    expect(refused.statusCode).toBe(409);
    expect(errorOf(refused).message).toMatch(/Manager is given to 1 user/);

    const spare = await createRole('Spare');
    const off = roleSchema.parse(
      (await admin.browser.post(`${BASE}/${spare.id}/deactivate`)).json(),
    );
    expect(off.isActive).toBe(false);
    const options = await admin.browser.get(`${BASE}/options?q=Spare`);
    expect(options.json<{ items: unknown[] }>().items).toEqual([]);
    const included = await admin.browser.get(`${BASE}/options?q=Spare&include=${spare.id}`);
    expect(included.json<{ items: { id: string }[] }>().items.map((i) => i.id)).toEqual([spare.id]);
    const on = roleSchema.parse((await admin.browser.post(`${BASE}/${spare.id}/activate`)).json());
    expect(on.isActive).toBe(true);
  });

  it('another company’s role is not found; a Staff user is refused', async () => {
    const other = await signUpAdmin(app, 'Other Co');
    const foreignId = await roleIdByName(other, 'Staff');
    expect((await admin.browser.get(`${BASE}/${foreignId}`)).statusCode).toBe(404);
    const patch = await admin.browser.request({
      method: 'PATCH',
      url: `${BASE}/${foreignId}`,
      payload: { name: 'Hijacked', permissions: [] },
    });
    expect(patch.statusCode).toBe(404);

    const staff = await signInWithRole(app, admin, 'Staff');
    expect((await staff.browser.get(BASE)).statusCode).toBe(403);
    expect((await staff.browser.post(BASE, { name: 'X', permissions: [] })).statusCode).toBe(403);
  });
});
