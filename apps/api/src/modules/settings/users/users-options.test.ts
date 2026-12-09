/**
 * `GET /api/settings/users/options`: the people dropdown (assign a lead or a follow-up). Active
 * users of the session's company only, `include` for a saved (inactive) one, any signed-in user.
 */
import { companyUserSchema, optionsResponseSchema } from '@erp/shared';
import type { FastifyInstance } from 'fastify';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  acquireTestDatabase,
  DB_HOOK_TIMEOUT_MS,
  testDatabaseUrl,
  type TestDatabase,
} from '../../../db/testing/test-database.js';
import { Browser, nextEmail } from '../../../core/auth/test-support.js';
import { buildTestApp } from '../../../core/testing.js';
import { roleIdByName, signInWithRole, signUpAdmin, type SignedInUser } from './test-support.js';

const URL = '/api/settings/users/options';

describe.skipIf(testDatabaseUrl() === null)('users options (needs the test database)', () => {
  let tdb: TestDatabase;
  let app: FastifyInstance;
  let admin: SignedInUser;

  beforeAll(async () => {
    tdb = await acquireTestDatabase();
    app = await buildTestApp({ deps: { db: tdb.handle } });
    admin = await signUpAdmin(app, 'People Options Co');
  }, DB_HOOK_TIMEOUT_MS);

  afterAll(async () => {
    await app.close();
    await tdb.release();
  });

  async function addUser(name: string): Promise<string> {
    const response = await admin.browser.post('/api/settings/users', {
      name,
      email: nextEmail('person'),
      roleId: await roleIdByName(admin, 'Staff'),
      temporaryPassword: 'Temporary-pass-2026',
    });
    expect(response.statusCode, response.body).toBe(201);
    return companyUserSchema.parse(response.json()).id;
  }

  async function options(as: SignedInUser, query = '') {
    const response = await as.browser.get(`${URL}${query}`);
    expect(response.statusCode, response.body).toBe(200);
    return optionsResponseSchema.parse(response.json());
  }

  it('lists the company’s active users by name, code null; inactive only through include', async () => {
    const zara = await addUser('Zara Patel');
    const asha = await addUser('asha Rao');
    const gone = await addUser('Gone Kumar');
    expect((await admin.browser.post(`/api/settings/users/${gone}/deactivate`)).statusCode).toBe(
      200,
    );

    const all = await options(admin);
    expect(all.truncated).toBe(false);
    const names = all.items.map((item) => item.name);
    expect(names.indexOf('asha Rao')).toBeLessThan(names.indexOf('Zara Patel'));
    expect(all.items.map((item) => item.id)).not.toContain(gone);
    expect(all.items.find((item) => item.id === asha)).toEqual({
      id: asha,
      code: null,
      name: 'asha Rao',
      isActive: true,
    });

    const searched = await options(admin, '?q=zara');
    expect(searched.items.map((item) => item.id)).toEqual([zara]);

    const included = await options(admin, `?q=zara&include=${gone}`);
    expect(included.items[0]).toEqual({
      id: gone,
      code: null,
      name: 'Gone Kumar',
      isActive: false,
    });
  });

  it('never shows another company’s users, not even through include', async () => {
    const other = await signUpAdmin(app, 'Other People Co');
    const list = await options(admin, `?include=${other.session.user.id}`);
    expect(list.items.map((item) => item.id)).not.toContain(other.session.user.id);
    const theirs = await options(other);
    expect(theirs.items.map((item) => item.id)).toEqual([other.session.user.id]);
  });

  it('any signed-in user may use it (no users permission); anonymous is 401', async () => {
    const staff = await signInWithRole(app, admin, 'Staff', 'Staff Picker');
    expect((await staff.browser.get('/api/settings/users')).statusCode).toBe(403);
    const list = await options(staff);
    expect(list.items.map((item) => item.name)).toContain('Staff Picker');
    expect((await new Browser(app).get(URL)).statusCode).toBe(401);
  });

  it('rejects a malformed include', async () => {
    expect((await admin.browser.get(`${URL}?include=nope`)).statusCode).toBe(400);
  });
});
