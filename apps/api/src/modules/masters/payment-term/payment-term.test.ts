/**
 * Payment term master (copy of the UOM reference test): CRUD, duplicate NAME (any case) as a
 * field error, days 0–365, active / inactive, list paging / search / sort / status, options
 * (`code` null, `include`, `truncated`), Excel export (audited), cross-company isolation and
 * permission denials.
 */
import {
  apiErrorBodySchema,
  OPTIONS_LIMIT,
  optionsResponseSchema,
  paymentTermListResponseSchema,
  paymentTermSchema,
  type PaymentTerm,
} from '@erp/shared';
import { and, eq } from 'drizzle-orm';
import type { FastifyInstance, LightMyRequestResponse } from 'fastify';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { auditLog, paymentTerms } from '../../../db/schema/index.js';
import {
  acquireTestDatabase,
  DB_HOOK_TIMEOUT_MS,
  testDatabaseUrl,
  type TestDatabase,
} from '../../../db/testing/test-database.js';
import { Browser } from '../../../core/auth/test-support.js';
import { readXlsxRows } from '../../../core/export/test-support.js';
import { buildTestApp } from '../../../core/testing.js';
import {
  signInWithRole,
  signUpAdmin,
  type SignedInUser,
} from '../../settings/users/test-support.js';

const BASE = '/api/masters/payment-terms';

function errorOf(response: LightMyRequestResponse) {
  return apiErrorBodySchema.parse(response.json()).error;
}

describe.skipIf(testDatabaseUrl() === null)('Payment term master (needs the test database)', () => {
  let tdb: TestDatabase;
  let app: FastifyInstance;
  let admin: SignedInUser;

  beforeAll(async () => {
    tdb = await acquireTestDatabase();
    app = await buildTestApp({ deps: { db: tdb.handle } });
    admin = await signUpAdmin(app, 'Terms Co');
  }, DB_HOOK_TIMEOUT_MS);

  afterAll(async () => {
    await app.close();
    await tdb.release();
  });

  async function create(as: SignedInUser, name: string, days = 30): Promise<PaymentTerm> {
    const response = await as.browser.post(BASE, { name, days });
    expect(response.statusCode, response.body).toBe(201);
    return paymentTermSchema.parse(response.json());
  }

  describe('create, read, update', () => {
    it('creates with the name trimmed, audited', async () => {
      const net30 = await create(admin, '  Net 30 ', 30);
      expect(net30).toMatchObject({ name: 'Net 30', days: 30, isActive: true });
      expect((await admin.browser.get(`${BASE}/${net30.id}`)).json()).toEqual(net30);
      const [audit] = await tdb.db
        .select()
        .from(auditLog)
        .where(
          and(eq(auditLog.action, 'masters.paymentTerm.create'), eq(auditLog.entityId, net30.id)),
        );
      expect(audit).toMatchObject({
        userId: admin.session.user.id,
        companyId: admin.session.company.id,
        entityType: 'paymentTerm',
        outcome: 'success',
        changes: { name: { to: 'Net 30' }, days: { to: 30 } },
      });
      const [row] = await tdb.db.select().from(paymentTerms).where(eq(paymentTerms.id, net30.id));
      expect(row?.createdBy).toBe(admin.session.user.id);
    });

    it('accepts 0 and 365 days and a numeric string', async () => {
      expect((await create(admin, 'Immediate', 0)).days).toBe(0);
      expect((await create(admin, 'One year', 365)).days).toBe(365);
      const response = await admin.browser.post(BASE, { name: 'Net 45', days: '45' });
      expect(response.statusCode).toBe(201);
      expect(paymentTermSchema.parse(response.json()).days).toBe(45);
    });

    it('a duplicate name in any case is a field error on name; other companies may reuse it', async () => {
      await create(admin, 'Net 60', 60);
      const response = await admin.browser.post(BASE, { name: 'NET 60', days: 60 });
      expect(response.statusCode).toBe(400);
      const error = errorOf(response);
      expect(error.code).toBe('validation_failed');
      expect(error.details?.fields).toEqual([
        {
          path: 'name',
          code: 'duplicate',
          message:
            'The name "NET 60" is already used by another payment term. Use a different name.',
        },
      ]);
      const other = await signUpAdmin(app, 'Other Terms Co');
      await create(other, 'Net 60', 60);
    });

    it('validates input on the server with per-field errors', async () => {
      for (const days of [-1, 366, 1.5, 'ten']) {
        const response = await admin.browser.post(BASE, { name: '', days });
        expect(response.statusCode).toBe(400);
        const paths = (errorOf(response).details?.fields as { path: string }[]).map((f) => f.path);
        expect(paths.sort()).toEqual(['days', 'name']);
      }
      const tooLong = await admin.browser.post(BASE, { name: 'x'.repeat(61), days: 1 });
      expect(tooLong.statusCode).toBe(400);
    });

    it('updates, audits only the changed fields, and refuses a clashing name', async () => {
      const term = await create(admin, 'Net 15', 15);
      await create(admin, 'Net 7', 7);
      const response = await admin.browser.request({
        method: 'PATCH',
        url: `${BASE}/${term.id}`,
        payload: { name: 'Net 15', days: 20 },
      });
      expect(response.statusCode).toBe(200);
      expect(paymentTermSchema.parse(response.json()).days).toBe(20);
      const [audit] = await tdb.db
        .select()
        .from(auditLog)
        .where(
          and(eq(auditLog.action, 'masters.paymentTerm.update'), eq(auditLog.entityId, term.id)),
        );
      expect(audit?.changes).toEqual({ days: { from: 15, to: 20 } });

      // Same values again: no change, no second audit row.
      await admin.browser.request({
        method: 'PATCH',
        url: `${BASE}/${term.id}`,
        payload: { name: 'Net 15', days: 20 },
      });
      const audits = await tdb.db
        .select()
        .from(auditLog)
        .where(
          and(eq(auditLog.action, 'masters.paymentTerm.update'), eq(auditLog.entityId, term.id)),
        );
      expect(audits).toHaveLength(1);

      // Changing only the case of its own name is allowed.
      const recased = await admin.browser.request({
        method: 'PATCH',
        url: `${BASE}/${term.id}`,
        payload: { name: 'NET 15', days: 20 },
      });
      expect(recased.statusCode).toBe(200);

      const clash = await admin.browser.request({
        method: 'PATCH',
        url: `${BASE}/${term.id}`,
        payload: { name: 'net 7', days: 20 },
      });
      expect(clash.statusCode).toBe(400);
      expect(errorOf(clash).details?.fields).toEqual([expect.objectContaining({ path: 'name' })]);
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
      const term = await create(admin, 'Advance', 0);
      const off = await admin.browser.post(`${BASE}/${term.id}/deactivate`);
      expect(paymentTermSchema.parse(off.json()).isActive).toBe(false);
      await admin.browser.post(`${BASE}/${term.id}/deactivate`);
      const audits = await tdb.db
        .select()
        .from(auditLog)
        .where(
          and(
            eq(auditLog.action, 'masters.paymentTerm.deactivate'),
            eq(auditLog.entityId, term.id),
          ),
        );
      expect(audits).toHaveLength(1);

      const list = paymentTermListResponseSchema.parse(
        (await admin.browser.get(`${BASE}?q=Advance`)).json(),
      );
      expect(list.items).toEqual([]);
      const inactive = paymentTermListResponseSchema.parse(
        (await admin.browser.get(`${BASE}?q=Advance&status=inactive`)).json(),
      );
      expect(inactive.items.map((p) => p.id)).toEqual([term.id]);

      const options = optionsResponseSchema.parse(
        (await admin.browser.get(`${BASE}/options?q=Advance`)).json(),
      );
      expect(options.items).toEqual([]);
      const withSaved = optionsResponseSchema.parse(
        (await admin.browser.get(`${BASE}/options?q=Advance&include=${term.id}`)).json(),
      );
      expect(withSaved.items).toEqual([
        { id: term.id, code: null, name: 'Advance', isActive: false },
      ]);

      const on = await admin.browser.post(`${BASE}/${term.id}/activate`);
      expect(paymentTermSchema.parse(on.json()).isActive).toBe(true);
      const [activated] = await tdb.db
        .select()
        .from(auditLog)
        .where(
          and(eq(auditLog.action, 'masters.paymentTerm.activate'), eq(auditLog.entityId, term.id)),
        );
      expect(activated?.changes).toEqual({ isActive: { from: false, to: true } });
    });
  });

  describe('list, options and export', () => {
    let lister: SignedInUser;

    beforeAll(async () => {
      lister = await signUpAdmin(app, 'Term List Co');
      for (let i = 1; i <= OPTIONS_LIMIT + 5; i += 1) {
        await create(lister, `Term ${String(i).padStart(3, '0')}`, i);
      }
      await create(lister, 'cash on delivery', 0);
      await create(lister, 'Quarterly', 90);
    }, DB_HOOK_TIMEOUT_MS);

    it('pages with a stable order and a full total', async () => {
      const first = paymentTermListResponseSchema.parse(
        (await lister.browser.get(`${BASE}?pageSize=20`)).json(),
      );
      expect(first).toMatchObject({ total: OPTIONS_LIMIT + 7, page: 1, pageSize: 20 });
      const seen = new Set<string>();
      for (let page = 1; page <= Math.ceil(first.total / 20); page += 1) {
        const next = paymentTermListResponseSchema.parse(
          (await lister.browser.get(`${BASE}?pageSize=20&page=${String(page)}&sort=days`)).json(),
        );
        for (const item of next.items) seen.add(item.id);
      }
      expect(seen.size).toBe(first.total);
    });

    it('rejects a page size over 200 and an unknown sort column', async () => {
      expect((await lister.browser.get(`${BASE}?pageSize=201`)).statusCode).toBe(400);
      expect((await lister.browser.get(`${BASE}?sort=code`)).statusCode).toBe(400);
    });

    it('sorts by name (case-insensitive, the default) and by days', async () => {
      const byName = paymentTermListResponseSchema.parse(
        (await lister.browser.get(`${BASE}?pageSize=200`)).json(),
      );
      const names = byName.items.map((p) => p.name.toLowerCase());
      expect(names).toEqual([...names].sort());
      expect(byName.items[0]?.name).toBe('cash on delivery');

      const byDays = paymentTermListResponseSchema.parse(
        (await lister.browser.get(`${BASE}?pageSize=200&sort=days&dir=desc`)).json(),
      );
      const days = byDays.items.map((p) => p.days);
      expect(days).toEqual([...days].sort((a, b) => b - a));
      expect(byDays.items[0]?.name).toBe('Quarterly');
    });

    it('searches the name (case-insensitive, wildcards literal)', async () => {
      const found = paymentTermListResponseSchema.parse(
        (await lister.browser.get(`${BASE}?q=QUARTER`)).json(),
      );
      expect(found.items.map((p) => p.name)).toEqual(['Quarterly']);
      const literal = paymentTermListResponseSchema.parse(
        (await lister.browser.get(`${BASE}?q=%25`)).json(),
      );
      expect(literal.total).toBe(0);
    });

    it(`options have a null code, are capped at ${String(OPTIONS_LIMIT)} with truncated`, async () => {
      const all = optionsResponseSchema.parse((await lister.browser.get(`${BASE}/options`)).json());
      expect(all.items).toHaveLength(OPTIONS_LIMIT);
      expect(all.truncated).toBe(true);
      expect(all.items[0]?.name).toBe('cash on delivery');
      expect(all.items.every((o) => o.code === null)).toBe(true);
      const narrow = optionsResponseSchema.parse(
        (await lister.browser.get(`${BASE}/options?q=quarterly`)).json(),
      );
      expect(narrow).toEqual({
        items: [expect.objectContaining({ name: 'Quarterly', code: null, isActive: true })],
        truncated: false,
      });
    });

    it('exports every page of the current filters as Excel, audited', async () => {
      const response = await lister.browser.get(`${BASE}/export?q=Term&sort=days`);
      expect(response.statusCode).toBe(200);
      expect(response.headers['content-type']).toMatch(/spreadsheetml\.sheet/);
      expect(response.headers['content-disposition']).toMatch(
        /attachment; filename="payment-terms-\d{4}-\d{2}-\d{2}\.xlsx"/,
      );
      const rows = await readXlsxRows(response.rawPayload);
      expect(rows[0]).toEqual(['Name', 'Days', 'Status']);
      expect(rows[1]).toEqual(['Term 001', '1', 'Active']);
      expect(rows).toHaveLength(1 + OPTIONS_LIMIT + 5);
      const [audit] = await tdb.db
        .select()
        .from(auditLog)
        .where(
          and(
            eq(auditLog.action, 'masters.paymentTerm.export'),
            eq(auditLog.companyId, lister.session.company.id),
          ),
        );
      expect(audit?.changes).toMatchObject({
        rows: OPTIONS_LIMIT + 5,
        filters: { q: 'Term', sort: 'days' },
      });
    });
  });

  describe('isolation and permissions', () => {
    it('company B cannot see, change or deactivate company A’s term', async () => {
      const a = await create(admin, 'Net 90', 90);
      const b = await signUpAdmin(app, 'Term Intruder Co');
      expect((await b.browser.get(`${BASE}/${a.id}`)).statusCode).toBe(404);
      const patch = await b.browser.request({
        method: 'PATCH',
        url: `${BASE}/${a.id}`,
        payload: { name: 'Mine', days: 1 },
      });
      expect(patch.statusCode).toBe(404);
      expect((await b.browser.post(`${BASE}/${a.id}/deactivate`)).statusCode).toBe(404);
      expect((await b.browser.post(`${BASE}/${a.id}/activate`)).statusCode).toBe(404);
      const options = optionsResponseSchema.parse(
        (await b.browser.get(`${BASE}/options?include=${a.id}`)).json(),
      );
      expect(options.items.map((o) => o.id)).not.toContain(a.id);
      const list = paymentTermListResponseSchema.parse(
        (await b.browser.get(`${BASE}?status=all`)).json(),
      );
      expect(list.total).toBe(0);
      const exported = await b.browser.get(`${BASE}/export?status=all`);
      const exportedRows = await readXlsxRows(exported.rawPayload);
      expect(exportedRows).toHaveLength(1);
      expect(exportedRows.flat()).not.toContain('Net 90');
      const [row] = await tdb.db.select().from(paymentTerms).where(eq(paymentTerms.id, a.id));
      expect(row).toMatchObject({ name: 'Net 90', days: 90, isActive: true });
    });

    it('a company_id in the body is ignored', async () => {
      const b = await signUpAdmin(app, 'Sneaky Terms Co');
      const response = await b.browser.post(BASE, {
        name: 'Net 10',
        days: 10,
        companyId: admin.session.company.id,
        company_id: admin.session.company.id,
      });
      expect(response.statusCode).toBe(201);
      const [row] = await tdb.db
        .select()
        .from(paymentTerms)
        .where(eq(paymentTerms.id, response.json<PaymentTerm>().id));
      expect(row?.companyId).toBe(b.session.company.id);
    });

    it('Staff may view and create but not edit, deactivate or export; anonymous gets 401', async () => {
      const staff = await signInWithRole(app, admin, 'Staff');
      const created = await create(staff, 'Net 5', 5);
      expect((await staff.browser.get(BASE)).statusCode).toBe(200);
      const edit = await staff.browser.request({
        method: 'PATCH',
        url: `${BASE}/${created.id}`,
        payload: { name: 'Net 5', days: 6 },
      });
      expect(edit.statusCode).toBe(403);
      expect((await staff.browser.post(`${BASE}/${created.id}/deactivate`)).statusCode).toBe(403);
      expect((await staff.browser.post(`${BASE}/${created.id}/activate`)).statusCode).toBe(403);
      expect((await staff.browser.get(`${BASE}/export`)).statusCode).toBe(403);
      expect((await new Browser(app).get(BASE)).statusCode).toBe(401);
      expect((await new Browser(app).post(BASE, { name: 'X', days: 1 })).statusCode).toBe(401);
    });

    it('the dropdown works for any signed-in user, even without masters.paymentTerm.view', async () => {
      const role = await admin.browser.post('/api/settings/roles', {
        name: 'Customer Clerk',
        permissions: ['masters.customer.view', 'masters.customer.create'],
      });
      expect(role.statusCode).toBe(201);
      const clerk = await signInWithRole(app, admin, 'Customer Clerk');
      expect((await clerk.browser.get(BASE)).statusCode).toBe(403);
      expect((await clerk.browser.post(BASE, { name: 'Clerk', days: 1 })).statusCode).toBe(403);
      const options = await clerk.browser.get(`${BASE}/options`);
      expect(options.statusCode).toBe(200);
      expect(optionsResponseSchema.parse(options.json()).items.length).toBeGreaterThan(0);
      expect((await new Browser(app).get(`${BASE}/options`)).statusCode).toBe(401);
    });
  });
});
