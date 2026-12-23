/**
 * Shift master: CRUD, duplicate name (any case), optional times, active / inactive in the dropdown,
 * list sort, Excel export, audit, cross-company isolation and permission denials.
 */
import {
  optionsResponseSchema,
  shiftListResponseSchema,
  shiftSchema,
  type Shift,
} from '@erp/shared';
import { eq } from 'drizzle-orm';
import type { FastifyInstance } from 'fastify';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { Browser } from '../../../core/auth/test-support.js';
import { readXlsxRows } from '../../../core/export/test-support.js';
import { buildTestApp } from '../../../core/testing.js';
import { auditLog } from '../../../db/schema/index.js';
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

const BASE = '/api/masters/shifts';

describe.skipIf(testDatabaseUrl() === null)('Shift master (needs the test database)', () => {
  let tdb: TestDatabase;
  let app: FastifyInstance;
  let admin: SignedInUser;

  beforeAll(async () => {
    tdb = await acquireTestDatabase();
    app = await buildTestApp({ deps: { db: tdb.handle } });
    admin = await signUpAdmin(app, 'Shift Co');
  }, DB_HOOK_TIMEOUT_MS);

  afterAll(async () => {
    await app.close();
    await tdb.release();
  });

  async function create(as: SignedInUser, body: object): Promise<Shift> {
    const response = await as.browser.post(BASE, body);
    expect(response.statusCode, response.body).toBe(201);
    return shiftSchema.parse(response.json());
  }

  const patch = (as: SignedInUser, id: string, payload: object) =>
    as.browser.request({ method: 'PATCH', url: `${BASE}/${id}`, payload });

  it('creates and updates, audited; a night shift may end before it starts', async () => {
    const night = await create(admin, { name: ' Night ', startTime: '20:00', endTime: '08:00' });
    expect(night).toMatchObject({ name: 'Night', startTime: '20:00', endTime: '08:00' });
    const changed = await patch(admin, night.id, {
      name: 'Night',
      startTime: '21:30',
      endTime: '',
    });
    expect(shiftSchema.parse(changed.json())).toMatchObject({ startTime: '21:30', endTime: null });
    const audits = await tdb.db.select().from(auditLog).where(eq(auditLog.entityId, night.id));
    expect(audits.map((row) => row.action).sort()).toEqual([
      'masters.shift.create',
      'masters.shift.update',
    ]);
  });

  it('refuses a name already used (any case), an empty name and a wrong time', async () => {
    await create(admin, { name: 'General' });
    for (const [body, path] of [
      [{ name: 'GENERAL' }, 'name'],
      [{ name: ' ' }, 'name'],
      [{ name: 'Late', startTime: '25:00' }, 'startTime'],
    ] as const) {
      const response = await admin.browser.post(BASE, body);
      expect(response.statusCode).toBe(400);
      expect(response.body).toContain(`"path":"${path}"`);
    }
  });

  it('an inactive shift leaves the dropdown unless it is the saved one', async () => {
    const old = await create(admin, { name: 'Old shift' });
    expect((await admin.browser.post(`${BASE}/${old.id}/deactivate`)).statusCode).toBe(200);
    const options = async (query: string) =>
      optionsResponseSchema.parse((await admin.browser.get(`${BASE}/options?q=Old${query}`)).json())
        .items;
    expect(await options('')).toEqual([]);
    expect(await options(`&include=${old.id}`)).toEqual([
      { id: old.id, code: null, name: 'Old shift', isActive: false },
    ]);
  });

  it('sorts by start time and exports to Excel', async () => {
    const other = await signUpAdmin(app, 'Shift List Co');
    await create(other, { name: 'A', startTime: '14:00', endTime: '22:00' });
    await create(other, { name: 'B', startTime: '06:00', endTime: '14:00' });
    const list = shiftListResponseSchema.parse(
      (await other.browser.get(`${BASE}?sort=startTime`)).json(),
    );
    expect(list.items.map((shift) => shift.name)).toEqual(['B', 'A']);
    const exported = await other.browser.get(`${BASE}/export`);
    expect(await readXlsxRows(exported.rawPayload)).toEqual([
      ['Name', 'Start time', 'End time', 'Status'],
      ['A', '14:00', '22:00', 'Active'],
      ['B', '06:00', '14:00', 'Active'],
    ]);
  });

  it("hides another company's shift, and needs the permission", async () => {
    const mine = await create(admin, { name: 'Private' });
    const other = await signUpAdmin(app, 'Shift Outsider Co');
    expect((await other.browser.get(`${BASE}/${mine.id}`)).statusCode).toBe(404);
    expect((await patch(other, mine.id, { name: 'Taken' })).statusCode).toBe(404);
    await create(other, { name: 'Private' });

    // Staff may view and create masters, not edit or deactivate them.
    const staff = await signInWithRole(app, admin, 'Staff');
    expect((await staff.browser.get(BASE)).statusCode).toBe(200);
    expect((await patch(staff, mine.id, { name: 'No' })).statusCode).toBe(403);
    expect((await staff.browser.post(`${BASE}/${mine.id}/deactivate`)).statusCode).toBe(403);
    expect((await new Browser(app).get(`${BASE}/options`)).statusCode).toBe(401);
  });
});
