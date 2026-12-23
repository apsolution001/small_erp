/**
 * UOM master — the reference test every master copies: CRUD, duplicate code (any case) as a field
 * error, active / inactive, list paging / search / sort / status, options `include` / `truncated`,
 * Excel export (audited), cross-company isolation and permission denials.
 */
import {
  apiErrorBodySchema,
  OPTIONS_LIMIT,
  optionsResponseSchema,
  uomListResponseSchema,
  uomSchema,
  type Uom,
} from '@erp/shared';
import { and, eq } from 'drizzle-orm';
import type { FastifyInstance, LightMyRequestResponse } from 'fastify';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { auditLog, uoms } from '../../../db/schema/index.js';
import {
  acquireTestDatabase,
  DB_HOOK_TIMEOUT_MS,
  testDatabaseUrl,
  type TestDatabase,
} from '../../../db/testing/test-database.js';
import { Browser } from '../../../core/auth/test-support.js';
import { readXlsxRows } from '../../../core/export/test-support.js';
import { nextCode } from '../../../core/masters/next-code.js';
import { withTenant } from '../../../core/tenant/with-tenant.js';
import { buildTestApp } from '../../../core/testing.js';
import {
  signInWithRole,
  signUpAdmin,
  type SignedInUser,
} from '../../settings/users/test-support.js';

const BASE = '/api/masters/uoms';

function errorOf(response: LightMyRequestResponse) {
  return apiErrorBodySchema.parse(response.json()).error;
}

describe.skipIf(testDatabaseUrl() === null)('UOM master (needs the test database)', () => {
  let tdb: TestDatabase;
  let app: FastifyInstance;
  let admin: SignedInUser;

  beforeAll(async () => {
    tdb = await acquireTestDatabase();
    app = await buildTestApp({ deps: { db: tdb.handle } });
    admin = await signUpAdmin(app, 'Units Co');
  }, DB_HOOK_TIMEOUT_MS);

  afterAll(async () => {
    await app.close();
    await tdb.release();
  });

  async function create(as: SignedInUser, code: string, name = code, decimals = 0): Promise<Uom> {
    const response = await as.browser.post(BASE, { code, name, decimals });
    expect(response.statusCode, response.body).toBe(201);
    return uomSchema.parse(response.json());
  }

  describe('create, read, update', () => {
    it('creates with the code upper-cased, audited', async () => {
      const kg = await create(admin, ' kg ', 'Kilogram', 3);
      expect(kg).toMatchObject({ code: 'KG', name: 'Kilogram', decimals: 3, isActive: true });
      expect((await admin.browser.get(`${BASE}/${kg.id}`)).json()).toEqual(kg);
      const [audit] = await tdb.db
        .select()
        .from(auditLog)
        .where(and(eq(auditLog.action, 'masters.uom.create'), eq(auditLog.entityId, kg.id)));
      expect(audit).toMatchObject({
        userId: admin.session.user.id,
        companyId: admin.session.company.id,
        outcome: 'success',
        changes: { code: { to: 'KG' }, name: { to: 'Kilogram' }, decimals: { to: 3 } },
      });
      const [row] = await tdb.db.select().from(uoms).where(eq(uoms.id, kg.id));
      expect(row?.createdBy).toBe(admin.session.user.id);
    });

    it('a duplicate code in any case is a field error on code; other companies may reuse it', async () => {
      await create(admin, 'MTR', 'Metre', 2);
      const response = await admin.browser.post(BASE, { code: 'mtr', name: 'Meter', decimals: 2 });
      expect(response.statusCode).toBe(400);
      const error = errorOf(response);
      expect(error.code).toBe('validation_failed');
      expect(error.details?.fields).toEqual([
        {
          path: 'code',
          code: 'duplicate',
          message: 'Code MTR is already used by another unit. Use a different code.',
        },
      ]);
      const other = await signUpAdmin(app, 'Other Units Co');
      await create(other, 'MTR', 'Metre', 2);
    });

    it('validates input on the server with per-field errors', async () => {
      const response = await admin.browser.post(BASE, { code: 'bad code!', name: '', decimals: 5 });
      expect(response.statusCode).toBe(400);
      const paths = (errorOf(response).details?.fields as { path: string }[]).map((f) => f.path);
      expect(paths.sort()).toEqual(['code', 'decimals', 'name']);
    });

    it('updates, audits only the changed fields, and refuses a clashing code', async () => {
      const box = await create(admin, 'BOX', 'Box');
      await create(admin, 'PKT', 'Packet');
      const response = await admin.browser.request({
        method: 'PATCH',
        url: `${BASE}/${box.id}`,
        payload: { code: 'BOX', name: 'Carton box', decimals: 0 },
      });
      expect(response.statusCode).toBe(200);
      expect(uomSchema.parse(response.json()).name).toBe('Carton box');
      const [audit] = await tdb.db
        .select()
        .from(auditLog)
        .where(and(eq(auditLog.action, 'masters.uom.update'), eq(auditLog.entityId, box.id)));
      expect(audit?.changes).toEqual({ name: { from: 'Box', to: 'Carton box' } });

      const clash = await admin.browser.request({
        method: 'PATCH',
        url: `${BASE}/${box.id}`,
        payload: { code: 'pkt', name: 'Carton box', decimals: 0 },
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

  describe('active / inactive', () => {
    it('deactivate hides it from options (unless included) and from the default list', async () => {
      const ltr = await create(admin, 'LTR', 'Litre', 3);
      const off = await admin.browser.post(`${BASE}/${ltr.id}/deactivate`);
      expect(uomSchema.parse(off.json()).isActive).toBe(false);
      // Again: no change, no second audit row.
      await admin.browser.post(`${BASE}/${ltr.id}/deactivate`);
      const audits = await tdb.db
        .select()
        .from(auditLog)
        .where(and(eq(auditLog.action, 'masters.uom.deactivate'), eq(auditLog.entityId, ltr.id)));
      expect(audits).toHaveLength(1);

      const list = uomListResponseSchema.parse((await admin.browser.get(`${BASE}?q=LTR`)).json());
      expect(list.items).toEqual([]);
      const inactive = uomListResponseSchema.parse(
        (await admin.browser.get(`${BASE}?q=LTR&status=inactive`)).json(),
      );
      expect(inactive.items.map((u) => u.id)).toEqual([ltr.id]);

      const options = optionsResponseSchema.parse(
        (await admin.browser.get(`${BASE}/options?q=LTR`)).json(),
      );
      expect(options.items).toEqual([]);
      const withSaved = optionsResponseSchema.parse(
        (await admin.browser.get(`${BASE}/options?q=LTR&include=${ltr.id}`)).json(),
      );
      expect(withSaved.items).toEqual([
        { id: ltr.id, code: 'LTR', name: 'Litre', isActive: false },
      ]);

      const on = await admin.browser.post(`${BASE}/${ltr.id}/activate`);
      expect(uomSchema.parse(on.json()).isActive).toBe(true);
    });
  });

  describe('list, options and export', () => {
    let lister: SignedInUser;

    beforeAll(async () => {
      lister = await signUpAdmin(app, 'List Co');
      for (let i = 1; i <= OPTIONS_LIMIT + 5; i += 1) {
        await create(lister, `U${String(i).padStart(3, '0')}`, `Unit ${String(i)}`);
      }
      await create(lister, 'NOS', 'Numbers');
      await create(lister, 'DOZ', 'dozen');
    }, DB_HOOK_TIMEOUT_MS);

    it('pages with a stable order and a full total', async () => {
      const first = uomListResponseSchema.parse(
        (await lister.browser.get(`${BASE}?pageSize=20&sort=code`)).json(),
      );
      expect(first).toMatchObject({ total: OPTIONS_LIMIT + 7, page: 1, pageSize: 20 });
      const seen = new Set<string>();
      for (let page = 1; page <= Math.ceil(first.total / 20); page += 1) {
        const next = uomListResponseSchema.parse(
          (await lister.browser.get(`${BASE}?pageSize=20&page=${String(page)}&sort=code`)).json(),
        );
        for (const item of next.items) seen.add(item.id);
      }
      expect(seen.size).toBe(first.total);
    });

    it('rejects a page size over 200 and an unknown sort column', async () => {
      expect((await lister.browser.get(`${BASE}?pageSize=201`)).statusCode).toBe(400);
      expect((await lister.browser.get(`${BASE}?sort=decimals`)).statusCode).toBe(400);
    });

    it('searches code and name (case-insensitive, wildcards literal) and sorts by name', async () => {
      const byName = uomListResponseSchema.parse(
        (await lister.browser.get(`${BASE}?q=DOZE`)).json(),
      );
      expect(byName.items.map((u) => u.code)).toEqual(['DOZ']);
      const literal = uomListResponseSchema.parse(
        (await lister.browser.get(`${BASE}?q=%25`)).json(),
      );
      expect(literal.total).toBe(0);
      const sorted = uomListResponseSchema.parse(
        (await lister.browser.get(`${BASE}?q=o&sort=name&dir=desc`)).json(),
      );
      const names = sorted.items.map((u) => u.name.toLowerCase());
      expect(names).toEqual([...names].sort().reverse());
    });

    it(`options are capped at ${String(OPTIONS_LIMIT)} with truncated`, async () => {
      const all = optionsResponseSchema.parse((await lister.browser.get(`${BASE}/options`)).json());
      expect(all.items).toHaveLength(OPTIONS_LIMIT);
      expect(all.truncated).toBe(true);
      const narrow = optionsResponseSchema.parse(
        (await lister.browser.get(`${BASE}/options?q=NOS`)).json(),
      );
      expect(narrow).toEqual({
        items: [expect.objectContaining({ code: 'NOS' })],
        truncated: false,
      });
    });

    it('exports every page of the current filters as Excel, audited', async () => {
      const response = await lister.browser.get(`${BASE}/export?q=U0&sort=code`);
      expect(response.statusCode).toBe(200);
      expect(response.headers['content-type']).toMatch(/spreadsheetml\.sheet/);
      expect(response.headers['content-disposition']).toMatch(
        /attachment; filename="units-\d{4}-\d{2}-\d{2}\.xlsx"/,
      );
      const rows = await readXlsxRows(response.rawPayload);
      expect(rows[0]).toEqual(['Code', 'Name', 'Decimals', 'Status']);
      expect(rows).toHaveLength(1 + OPTIONS_LIMIT + 5);
      const [audit] = await tdb.db
        .select()
        .from(auditLog)
        .where(
          and(
            eq(auditLog.action, 'masters.uom.export'),
            eq(auditLog.companyId, lister.session.company.id),
          ),
        );
      expect(audit?.changes).toMatchObject({ rows: OPTIONS_LIMIT + 5, filters: { q: 'U0' } });
    });
  });

  describe('isolation and permissions', () => {
    it('company B cannot see, change or deactivate company A’s unit', async () => {
      const a = await create(admin, 'SET', 'Set');
      const b = await signUpAdmin(app, 'Intruder Co');
      expect((await b.browser.get(`${BASE}/${a.id}`)).statusCode).toBe(404);
      const patch = await b.browser.request({
        method: 'PATCH',
        url: `${BASE}/${a.id}`,
        payload: { code: 'SET', name: 'Mine', decimals: 0 },
      });
      expect(patch.statusCode).toBe(404);
      expect((await b.browser.post(`${BASE}/${a.id}/deactivate`)).statusCode).toBe(404);
      const options = optionsResponseSchema.parse(
        (await b.browser.get(`${BASE}/options?include=${a.id}`)).json(),
      );
      expect(options.items.map((o) => o.id)).not.toContain(a.id);
      const list = uomListResponseSchema.parse((await b.browser.get(`${BASE}?status=all`)).json());
      expect(list.total).toBe(0);
    });

    it('a company_id in the body is ignored', async () => {
      const b = await signUpAdmin(app, 'Sneaky Co');
      const response = await b.browser.post(BASE, {
        code: 'PCS',
        name: 'Pieces',
        decimals: 0,
        companyId: admin.session.company.id,
        company_id: admin.session.company.id,
      });
      expect(response.statusCode).toBe(201);
      const [row] = await tdb.db.select().from(uoms).where(eq(uoms.id, response.json<Uom>().id));
      expect(row?.companyId).toBe(b.session.company.id);
    });

    it('Staff may view and create but not edit, deactivate or export; anonymous gets 401', async () => {
      const staff = await signInWithRole(app, admin, 'Staff');
      const created = await create(staff, 'GRM', 'Gram', 3);
      expect((await staff.browser.get(BASE)).statusCode).toBe(200);
      const edit = await staff.browser.request({
        method: 'PATCH',
        url: `${BASE}/${created.id}`,
        payload: { code: 'GRM', name: 'Grams', decimals: 3 },
      });
      expect(edit.statusCode).toBe(403);
      expect((await staff.browser.post(`${BASE}/${created.id}/deactivate`)).statusCode).toBe(403);
      expect((await staff.browser.get(`${BASE}/export`)).statusCode).toBe(403);
      expect((await new Browser(app).get(BASE)).statusCode).toBe(401);
    });

    it('the dropdown works for any signed-in user, even without masters.uom.view', async () => {
      const role = await admin.browser.post('/api/settings/roles', {
        name: 'Item Clerk',
        permissions: ['masters.item.view', 'masters.item.create'],
      });
      expect(role.statusCode).toBe(201);
      const clerk = await signInWithRole(app, admin, 'Item Clerk');
      expect((await clerk.browser.get(BASE)).statusCode).toBe(403);
      const options = await clerk.browser.get(`${BASE}/options`);
      expect(options.statusCode).toBe(200);
      expect(optionsResponseSchema.parse(options.json()).items.length).toBeGreaterThan(0);
      expect((await new Browser(app).get(`${BASE}/options`)).statusCode).toBe(401);
    });
  });

  it('nextCode suggests PREFIX-0001, then the highest numeric suffix + 1', async () => {
    const owner = await signUpAdmin(app, 'Codes Co');
    const companyId = owner.session.company.id;
    const columns = { table: uoms, code: uoms.code, companyId: uoms.companyId };
    const suggest = () => withTenant(tdb.db, companyId, (t) => nextCode(t, columns, 'WH'));
    expect(await suggest()).toBe('WH-0001');
    await create(owner, 'WH-0007', 'Seven');
    await create(owner, 'WH-12A', 'Not numeric');
    await create(owner, 'WHX-0099', 'Other prefix');
    expect(await suggest()).toBe('WH-0008');
    await create(owner, 'wh-10000', 'Ten thousand');
    expect(await suggest()).toBe('WH-10001');
  });
});
