/**
 * Warehouse master (copy of the UOM reference test): CRUD, duplicate code (any case) as a field
 * error, optional address, next-code suggestion, active / inactive, list paging / search / sort /
 * status, options (`include`, `truncated`, the single-warehouse case), Excel export (audited),
 * cross-company isolation and permission denials.
 */
import {
  apiErrorBodySchema,
  nextCodeResponseSchema,
  OPTIONS_LIMIT,
  optionsResponseSchema,
  warehouseListResponseSchema,
  warehouseSchema,
  type Warehouse,
} from '@erp/shared';
import { and, eq } from 'drizzle-orm';
import type { FastifyInstance, LightMyRequestResponse } from 'fastify';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { auditLog, warehouses } from '../../../db/schema/index.js';
import {
  acquireTestDatabase,
  DB_HOOK_TIMEOUT_MS,
  testDatabaseUrl,
  type TestDatabase,
} from '../../../db/testing/test-database.js';
import { Browser } from '../../../core/auth/test-support.js';
import { readXlsxRows } from '../../../core/export/test-support.js';
import { buildTestApp } from '../../../core/testing.js';
import { inventoryKit } from '../../inventory/test-support.js';
import {
  signInWithRole,
  signUpAdmin,
  type SignedInUser,
} from '../../settings/users/test-support.js';

const BASE = '/api/masters/warehouses';

function errorOf(response: LightMyRequestResponse) {
  return apiErrorBodySchema.parse(response.json()).error;
}

describe.skipIf(testDatabaseUrl() === null)('Warehouse master (needs the test database)', () => {
  let tdb: TestDatabase;
  let app: FastifyInstance;
  let admin: SignedInUser;

  beforeAll(async () => {
    tdb = await acquireTestDatabase();
    app = await buildTestApp({ deps: { db: tdb.handle } });
    admin = await signUpAdmin(app, 'Stores Co');
  }, DB_HOOK_TIMEOUT_MS);

  afterAll(async () => {
    await app.close();
    await tdb.release();
  });

  async function create(
    as: SignedInUser,
    code: string,
    name = code,
    address?: string,
  ): Promise<Warehouse> {
    const response = await as.browser.post(BASE, { code, name, address });
    expect(response.statusCode, response.body).toBe(201);
    return warehouseSchema.parse(response.json());
  }

  async function suggested(as: SignedInUser): Promise<string> {
    const response = await as.browser.get(`${BASE}/next-code`);
    expect(response.statusCode, response.body).toBe(200);
    return nextCodeResponseSchema.parse(response.json()).code;
  }

  describe('create, read, update', () => {
    it('creates with the code upper-cased and the address trimmed, audited', async () => {
      const main = await create(admin, ' main ', 'Main store', '  Plot 4, GIDC  ');
      expect(main).toMatchObject({
        code: 'MAIN',
        name: 'Main store',
        address: 'Plot 4, GIDC',
        isActive: true,
      });
      expect((await admin.browser.get(`${BASE}/${main.id}`)).json()).toEqual(main);
      const [audit] = await tdb.db
        .select()
        .from(auditLog)
        .where(
          and(eq(auditLog.action, 'masters.warehouse.create'), eq(auditLog.entityId, main.id)),
        );
      expect(audit).toMatchObject({
        userId: admin.session.user.id,
        companyId: admin.session.company.id,
        entityType: 'warehouse',
        outcome: 'success',
        changes: {
          code: { to: 'MAIN' },
          name: { to: 'Main store' },
          address: { to: 'Plot 4, GIDC' },
        },
      });
      const [row] = await tdb.db.select().from(warehouses).where(eq(warehouses.id, main.id));
      expect(row?.createdBy).toBe(admin.session.user.id);
    });

    it('the address is optional: missing or blank is saved as null', async () => {
      expect((await create(admin, 'NOADDR', 'No address')).address).toBeNull();
      expect((await create(admin, 'BLANK', 'Blank address', '   ')).address).toBeNull();
    });

    it('a duplicate code in any case is a field error on code; other companies may reuse it', async () => {
      await create(admin, 'GODOWN', 'Godown');
      const response = await admin.browser.post(BASE, { code: 'godown', name: 'Second godown' });
      expect(response.statusCode).toBe(400);
      const error = errorOf(response);
      expect(error.code).toBe('validation_failed');
      expect(error.details?.fields).toEqual([
        {
          path: 'code',
          code: 'duplicate',
          message: 'Code GODOWN is already used by another warehouse. Use a different code.',
        },
      ]);
      const other = await signUpAdmin(app, 'Other Stores Co');
      await create(other, 'GODOWN', 'Godown');
    });

    it('validates input on the server with per-field errors', async () => {
      const response = await admin.browser.post(BASE, {
        code: 'bad code!',
        name: '',
        address: 'x'.repeat(251),
      });
      expect(response.statusCode).toBe(400);
      const paths = (errorOf(response).details?.fields as { path: string }[]).map((f) => f.path);
      expect(paths.sort()).toEqual(['address', 'code', 'name']);
    });

    it('updates, audits only the changed fields, and refuses a clashing code', async () => {
      const wh = await create(admin, 'YARD', 'Yard', 'Back side');
      await create(admin, 'SHED', 'Shed');
      const response = await admin.browser.request({
        method: 'PATCH',
        url: `${BASE}/${wh.id}`,
        payload: { code: 'YARD', name: 'Open yard', address: '' },
      });
      expect(response.statusCode).toBe(200);
      expect(warehouseSchema.parse(response.json())).toMatchObject({
        name: 'Open yard',
        address: null,
      });
      const [audit] = await tdb.db
        .select()
        .from(auditLog)
        .where(and(eq(auditLog.action, 'masters.warehouse.update'), eq(auditLog.entityId, wh.id)));
      expect(audit?.changes).toEqual({
        name: { from: 'Yard', to: 'Open yard' },
        address: { from: 'Back side', to: null },
      });

      // Same values again: no change, no second audit row.
      await admin.browser.request({
        method: 'PATCH',
        url: `${BASE}/${wh.id}`,
        payload: { code: 'yard', name: 'Open yard' },
      });
      const audits = await tdb.db
        .select()
        .from(auditLog)
        .where(and(eq(auditLog.action, 'masters.warehouse.update'), eq(auditLog.entityId, wh.id)));
      expect(audits).toHaveLength(1);

      const clash = await admin.browser.request({
        method: 'PATCH',
        url: `${BASE}/${wh.id}`,
        payload: { code: 'shed', name: 'Open yard' },
      });
      expect(clash.statusCode).toBe(400);
      expect(errorOf(clash).details?.fields).toEqual([expect.objectContaining({ path: 'code' })]);
    });

    it('an unknown or malformed id is 404', async () => {
      expect((await admin.browser.get(`${BASE}/not-a-uuid`)).statusCode).toBe(404);
      expect(
        (await admin.browser.get(`${BASE}/00000000-0000-4000-8000-000000000000`)).statusCode,
      ).toBe(404);
    });
  });

  describe('next code', () => {
    it('suggests WH-0001, then the highest numeric WH- suffix + 1, per company', async () => {
      const owner = await signUpAdmin(app, 'Next Code Stores Co');
      expect(await suggested(owner)).toBe('WH-0001');
      await create(owner, await suggested(owner), 'First');
      expect(await suggested(owner)).toBe('WH-0002');
      await create(owner, 'wh-0041', 'Typed by hand');
      await create(owner, 'WH-12A', 'Not numeric');
      await create(owner, 'WHX-0099', 'Other prefix');
      expect(await suggested(owner)).toBe('WH-0042');
      // Inactive warehouses keep their code, so the series never reuses it.
      const list = warehouseListResponseSchema.parse(
        (await owner.browser.get(`${BASE}?q=WH-0041`)).json(),
      );
      await owner.browser.post(`${BASE}/${list.items[0]?.id ?? ''}/deactivate`);
      expect(await suggested(owner)).toBe('WH-0042');
      // Another company starts its own series.
      expect(await suggested(await signUpAdmin(app, 'Fresh Stores Co'))).toBe('WH-0001');
    });

    it('taking a suggestion someone already saved is a duplicate-code field error', async () => {
      const owner = await signUpAdmin(app, 'Race Stores Co');
      const code = await suggested(owner);
      await create(owner, code, 'First user');
      const second = await owner.browser.post(BASE, { code, name: 'Second user' });
      expect(second.statusCode).toBe(400);
      expect(errorOf(second).details?.fields).toEqual([
        expect.objectContaining({ path: 'code', code: 'duplicate' }),
      ]);
    });
  });

  describe('active / inactive', () => {
    it('deactivate hides it from options (unless included) and from the default list', async () => {
      const wh = await create(admin, 'OLD', 'Old store');
      const off = await admin.browser.post(`${BASE}/${wh.id}/deactivate`);
      expect(warehouseSchema.parse(off.json()).isActive).toBe(false);
      await admin.browser.post(`${BASE}/${wh.id}/deactivate`);
      const audits = await tdb.db
        .select()
        .from(auditLog)
        .where(
          and(eq(auditLog.action, 'masters.warehouse.deactivate'), eq(auditLog.entityId, wh.id)),
        );
      expect(audits).toHaveLength(1);

      const list = warehouseListResponseSchema.parse(
        (await admin.browser.get(`${BASE}?q=OLD`)).json(),
      );
      expect(list.items).toEqual([]);
      const inactive = warehouseListResponseSchema.parse(
        (await admin.browser.get(`${BASE}?q=OLD&status=inactive`)).json(),
      );
      expect(inactive.items.map((w) => w.id)).toEqual([wh.id]);

      const options = optionsResponseSchema.parse(
        (await admin.browser.get(`${BASE}/options?q=OLD`)).json(),
      );
      expect(options.items).toEqual([]);
      const withSaved = optionsResponseSchema.parse(
        (await admin.browser.get(`${BASE}/options?q=OLD&include=${wh.id}`)).json(),
      );
      expect(withSaved.items).toEqual([
        { id: wh.id, code: 'OLD', name: 'Old store', isActive: false },
      ]);

      const on = await admin.browser.post(`${BASE}/${wh.id}/activate`);
      expect(warehouseSchema.parse(on.json()).isActive).toBe(true);
    });

    it('one holding stock can’t be deactivated; at 0 it can', async () => {
      const co = await signUpAdmin(app, 'Stocked Stores Co');
      const kit = await inventoryKit(co);
      const rod = await kit.item('Rod');
      const opening = await kit.openingStock(kit.main, [{ itemId: rod, qty: '0.001' }]);
      const url = `${BASE}/${kit.main}`;

      const refused = await co.browser.post(`${url}/deactivate`);
      expect(refused.statusCode, refused.body).toBe(409);
      expect(errorOf(refused).code).toBe('not_allowed');
      expect(errorOf(refused).message).toContain(opening.warehouse.code);
      expect(warehouseSchema.parse((await co.browser.get(url)).json()).isActive).toBe(true);
      // Stock elsewhere does not count.
      expect((await co.browser.post(`${BASE}/${kit.yard}/deactivate`)).statusCode).toBe(200);

      await kit.adjustment(kit.main, [{ itemId: rod, qty: '0.001', direction: 'OUT' }]);
      const off = await co.browser.post(`${url}/deactivate`);
      expect(off.statusCode, off.body).toBe(200);
      expect(warehouseSchema.parse(off.json()).isActive).toBe(false);
    });

    it('a company with one active warehouse gets exactly that one option', async () => {
      const solo = await signUpAdmin(app, 'Solo Stores Co');
      const only = await create(solo, 'WH-0001', 'Only store');
      const retired = await create(solo, 'WH-0002', 'Retired store');
      await solo.browser.post(`${BASE}/${retired.id}/deactivate`);
      const options = optionsResponseSchema.parse(
        (await solo.browser.get(`${BASE}/options`)).json(),
      );
      expect(options).toEqual({
        items: [{ id: only.id, code: 'WH-0001', name: 'Only store', isActive: true }],
        truncated: false,
      });
    });
  });

  describe('list, options and export', () => {
    let lister: SignedInUser;

    beforeAll(async () => {
      lister = await signUpAdmin(app, 'Store List Co');
      for (let i = 1; i <= OPTIONS_LIMIT + 5; i += 1) {
        await create(lister, `W${String(i).padStart(3, '0')}`, `Store ${String(i)}`);
      }
      await create(lister, 'FG', 'finished goods yard', 'Gate 2, "North" side');
      await create(lister, 'RM', 'Raw material bay');
    }, DB_HOOK_TIMEOUT_MS);

    it('pages with a stable order and a full total', async () => {
      const first = warehouseListResponseSchema.parse(
        (await lister.browser.get(`${BASE}?pageSize=20&sort=code`)).json(),
      );
      expect(first).toMatchObject({ total: OPTIONS_LIMIT + 7, page: 1, pageSize: 20 });
      const seen = new Set<string>();
      for (let page = 1; page <= Math.ceil(first.total / 20); page += 1) {
        const next = warehouseListResponseSchema.parse(
          (await lister.browser.get(`${BASE}?pageSize=20&page=${String(page)}&sort=code`)).json(),
        );
        for (const item of next.items) seen.add(item.id);
      }
      expect(seen.size).toBe(first.total);
    });

    it('rejects a page size over 200 and an unknown sort column', async () => {
      expect((await lister.browser.get(`${BASE}?pageSize=201`)).statusCode).toBe(400);
      expect((await lister.browser.get(`${BASE}?sort=address`)).statusCode).toBe(400);
    });

    it('searches code and name (case-insensitive, wildcards literal) and sorts by name', async () => {
      const byName = warehouseListResponseSchema.parse(
        (await lister.browser.get(`${BASE}?q=RAW`)).json(),
      );
      expect(byName.items.map((w) => w.code)).toEqual(['RM']);
      const byCode = warehouseListResponseSchema.parse(
        (await lister.browser.get(`${BASE}?q=fg`)).json(),
      );
      expect(byCode.items.map((w) => w.code)).toEqual(['FG']);
      const literal = warehouseListResponseSchema.parse(
        (await lister.browser.get(`${BASE}?q=%25`)).json(),
      );
      expect(literal.total).toBe(0);
      const sorted = warehouseListResponseSchema.parse(
        (await lister.browser.get(`${BASE}?q=r&sort=name&dir=desc&pageSize=200`)).json(),
      );
      const names = sorted.items.map((w) => w.name.toLowerCase());
      expect(names).toEqual([...names].sort().reverse());
    });

    it(`options are capped at ${String(OPTIONS_LIMIT)} with truncated`, async () => {
      const all = optionsResponseSchema.parse((await lister.browser.get(`${BASE}/options`)).json());
      expect(all.items).toHaveLength(OPTIONS_LIMIT);
      expect(all.truncated).toBe(true);
      const narrow = optionsResponseSchema.parse(
        (await lister.browser.get(`${BASE}/options?q=RM`)).json(),
      );
      expect(narrow).toEqual({
        items: [expect.objectContaining({ code: 'RM', name: 'Raw material bay' })],
        truncated: false,
      });
    });

    it('exports every page of the current filters as Excel, audited', async () => {
      const response = await lister.browser.get(`${BASE}/export?q=W0&sort=code`);
      expect(response.statusCode).toBe(200);
      expect(response.headers['content-type']).toMatch(/spreadsheetml\.sheet/);
      expect(response.headers['content-disposition']).toMatch(
        /attachment; filename="warehouses-\d{4}-\d{2}-\d{2}\.xlsx"/,
      );
      const rows = await readXlsxRows(response.rawPayload);
      expect(rows[0]).toEqual(['Code', 'Name', 'Address', 'Uses bins', 'Status']);
      expect(rows[1]).toEqual(['W001', 'Store 1', '', 'No', 'Active']);
      expect(rows).toHaveLength(1 + OPTIONS_LIMIT + 5);
      const [audit] = await tdb.db
        .select()
        .from(auditLog)
        .where(
          and(
            eq(auditLog.action, 'masters.warehouse.export'),
            eq(auditLog.companyId, lister.session.company.id),
          ),
        );
      expect(audit?.changes).toMatchObject({ rows: OPTIONS_LIMIT + 5, filters: { q: 'W0' } });
    });

    it('keeps an address with commas and quotes in one cell, as typed', async () => {
      const response = await lister.browser.get(`${BASE}/export?q=FG`);
      const rows = await readXlsxRows(response.rawPayload);
      expect(rows[1]).toEqual([
        'FG',
        'finished goods yard',
        'Gate 2, "North" side',
        'No',
        'Active',
      ]);
    });
  });

  describe('isolation and permissions', () => {
    it('company B cannot see, change or deactivate company A’s warehouse', async () => {
      const a = await create(admin, 'SECRET', 'Secret store');
      const b = await signUpAdmin(app, 'Store Intruder Co');
      expect((await b.browser.get(`${BASE}/${a.id}`)).statusCode).toBe(404);
      const patch = await b.browser.request({
        method: 'PATCH',
        url: `${BASE}/${a.id}`,
        payload: { code: 'SECRET', name: 'Mine' },
      });
      expect(patch.statusCode).toBe(404);
      expect((await b.browser.post(`${BASE}/${a.id}/deactivate`)).statusCode).toBe(404);
      expect((await b.browser.post(`${BASE}/${a.id}/activate`)).statusCode).toBe(404);
      const options = optionsResponseSchema.parse(
        (await b.browser.get(`${BASE}/options?include=${a.id}`)).json(),
      );
      expect(options.items.map((o) => o.id)).not.toContain(a.id);
      const list = warehouseListResponseSchema.parse(
        (await b.browser.get(`${BASE}?status=all`)).json(),
      );
      expect(list.total).toBe(0);
      const exported = await b.browser.get(`${BASE}/export?status=all`);
      const exportedRows = await readXlsxRows(exported.rawPayload);
      expect(exportedRows).toHaveLength(1);
      expect(exportedRows.flat()).not.toContain('SECRET');
      // B's next code ignores A's warehouses.
      expect(await suggested(b)).toBe('WH-0001');
      const [row] = await tdb.db.select().from(warehouses).where(eq(warehouses.id, a.id));
      expect(row).toMatchObject({ name: 'Secret store', isActive: true });
    });

    it('a company_id in the body is ignored', async () => {
      const b = await signUpAdmin(app, 'Sneaky Stores Co');
      const response = await b.browser.post(BASE, {
        code: 'MAIN',
        name: 'Main',
        companyId: admin.session.company.id,
        company_id: admin.session.company.id,
      });
      expect(response.statusCode).toBe(201);
      const [row] = await tdb.db
        .select()
        .from(warehouses)
        .where(eq(warehouses.id, response.json<Warehouse>().id));
      expect(row?.companyId).toBe(b.session.company.id);
    });

    it('Staff may view, create and get the next code but not edit, deactivate or export', async () => {
      const staff = await signInWithRole(app, admin, 'Staff');
      const created = await create(staff, 'STAFF', 'Staff store');
      expect((await staff.browser.get(BASE)).statusCode).toBe(200);
      expect((await staff.browser.get(`${BASE}/next-code`)).statusCode).toBe(200);
      const edit = await staff.browser.request({
        method: 'PATCH',
        url: `${BASE}/${created.id}`,
        payload: { code: 'STAFF', name: 'Renamed' },
      });
      expect(edit.statusCode).toBe(403);
      expect((await staff.browser.post(`${BASE}/${created.id}/deactivate`)).statusCode).toBe(403);
      expect((await staff.browser.post(`${BASE}/${created.id}/activate`)).statusCode).toBe(403);
      expect((await staff.browser.get(`${BASE}/export`)).statusCode).toBe(403);
    });

    it('next-code needs masters.warehouse.create; anonymous gets 401 everywhere', async () => {
      const role = await admin.browser.post('/api/settings/roles', {
        name: 'Warehouse Viewer',
        permissions: ['masters.warehouse.view'],
      });
      expect(role.statusCode).toBe(201);
      const viewer = await signInWithRole(app, admin, 'Warehouse Viewer');
      expect((await viewer.browser.get(BASE)).statusCode).toBe(200);
      expect((await viewer.browser.get(`${BASE}/next-code`)).statusCode).toBe(403);
      expect((await viewer.browser.post(BASE, { code: 'V', name: 'V' })).statusCode).toBe(403);
      const anonymous = new Browser(app);
      expect((await anonymous.get(BASE)).statusCode).toBe(401);
      expect((await anonymous.get(`${BASE}/next-code`)).statusCode).toBe(401);
      expect((await anonymous.get(`${BASE}/options`)).statusCode).toBe(401);
    });

    it('the dropdown works for any signed-in user, even without masters.warehouse.view', async () => {
      const role = await admin.browser.post('/api/settings/roles', {
        name: 'Item Clerk',
        permissions: ['masters.item.view'],
      });
      expect(role.statusCode).toBe(201);
      const clerk = await signInWithRole(app, admin, 'Item Clerk');
      expect((await clerk.browser.get(BASE)).statusCode).toBe(403);
      const options = await clerk.browser.get(`${BASE}/options`);
      expect(options.statusCode).toBe(200);
      expect(optionsResponseSchema.parse(options.json()).items.length).toBeGreaterThan(0);
    });
  });
});
