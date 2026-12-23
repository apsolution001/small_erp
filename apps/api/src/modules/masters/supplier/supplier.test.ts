/**
 * Supplier master (copies uom.test.ts): CRUD, duplicate code (any case), GSTIN ↔ state rule,
 * payment term reference (active, same company, embedded name), active / inactive, list paging /
 * search / sort / status, options, Excel export (audited), next code, cross-company isolation and
 * permission denials.
 */
import {
  apiErrorBodySchema,
  nextCodeResponseSchema,
  optionsResponseSchema,
  supplierListResponseSchema,
  supplierSchema,
  type Supplier,
  type SupplierInput,
} from '@erp/shared';
import { and, eq } from 'drizzle-orm';
import type { FastifyInstance, LightMyRequestResponse } from 'fastify';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { auditLog, paymentTerms, suppliers } from '../../../db/schema/index.js';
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

const BASE = '/api/masters/suppliers';

function errorOf(response: LightMyRequestResponse) {
  return apiErrorBodySchema.parse(response.json()).error;
}

/** A valid GSTIN registered in `stateCode` (format only; checksum is not validated). */
function gstinFor(stateCode: string, pan = 'ABCDE1234F'): string {
  return `${stateCode}${pan}1Z5`;
}

function body(code: string, overrides: Partial<SupplierInput> = {}): SupplierInput {
  return {
    code,
    name: `Supplier ${code}`,
    address: { address: '12 Industrial Estate', city: 'Pune', stateCode: '27', pincode: '411001' },
    ...overrides,
  };
}

describe.skipIf(testDatabaseUrl() === null)('Supplier master (needs the test database)', () => {
  let tdb: TestDatabase;
  let app: FastifyInstance;
  let admin: SignedInUser;
  let net30: string;
  let oldTerm: string;

  /** Payment terms are seeded straight into the table (their API is another module). */
  async function seedTerm(owner: SignedInUser, name: string, isActive = true): Promise<string> {
    const [row] = await tdb.db
      .insert(paymentTerms)
      .values({
        companyId: owner.session.company.id,
        name,
        days: 30,
        isActive,
        createdBy: owner.session.user.id,
        updatedBy: owner.session.user.id,
      })
      .returning({ id: paymentTerms.id });
    if (!row) throw new Error('payment term seed failed');
    return row.id;
  }

  beforeAll(async () => {
    tdb = await acquireTestDatabase();
    app = await buildTestApp({ deps: { db: tdb.handle } });
    admin = await signUpAdmin(app, 'Suppliers Co');
    net30 = await seedTerm(admin, 'Net 30');
    oldTerm = await seedTerm(admin, 'Old terms', false);
  }, DB_HOOK_TIMEOUT_MS);

  afterAll(async () => {
    await app.close();
    await tdb.release();
  });

  async function create(as: SignedInUser, input: SupplierInput): Promise<Supplier> {
    const response = await as.browser.post(BASE, input);
    expect(response.statusCode, response.body).toBe(201);
    return supplierSchema.parse(response.json());
  }

  function patch(as: SignedInUser, id: string, input: SupplierInput) {
    return as.browser.request({ method: 'PATCH', url: `${BASE}/${id}`, payload: input });
  }

  describe('create, read, update', () => {
    it('creates with the code upper-cased, the payment term embedded, audited', async () => {
      const created = await create(
        admin,
        body(' supp-a1 ', {
          name: 'Acme Metals',
          contactPersons: [{ name: 'Ravi', isPrimary: true }],
          mobile: '+91 98765 43210',
          email: 'Sales@Acme.example',
          gstin: gstinFor('27').toLowerCase(),
          paymentTermId: net30,
        }),
      );
      expect(created).toMatchObject({
        code: 'SUPP-A1',
        name: 'Acme Metals',
        primaryContact: 'Ravi',
        mobile: '9876543210',
        email: 'sales@acme.example',
        gstin: gstinFor('27'),
        address: {
          address: '12 Industrial Estate',
          city: 'Pune',
          stateCode: '27',
          pincode: '411001',
        },
        paymentTerm: { id: net30, name: 'Net 30' },
        isActive: true,
      });
      // `created` is the supplier's own fields; the answer also carries its contact persons.
      expect((await admin.browser.get(`${BASE}/${created.id}`)).json()).toMatchObject(created);

      const [audit] = await tdb.db
        .select()
        .from(auditLog)
        .where(
          and(eq(auditLog.action, 'masters.supplier.create'), eq(auditLog.entityId, created.id)),
        );
      expect(audit).toMatchObject({
        userId: admin.session.user.id,
        companyId: admin.session.company.id,
        outcome: 'success',
        changes: {
          code: { to: 'SUPP-A1' },
          gstin: { to: gstinFor('27') },
          stateCode: { to: '27' },
          paymentTermId: { to: net30 },
        },
      });
      const [row] = await tdb.db.select().from(suppliers).where(eq(suppliers.id, created.id));
      expect(row?.createdBy).toBe(admin.session.user.id);
    });

    it('optional fields left out are stored as null; no payment term embeds null', async () => {
      const bare = await create(admin, {
        code: 'BARE',
        name: 'Bare Supplier',
        address: { stateCode: '07' },
      });
      expect(bare).toMatchObject({
        primaryContact: null,
        mobile: null,
        email: null,
        gstin: null,
        paymentTerm: null,
        address: { address: null, city: null, stateCode: '07', pincode: null },
      });
    });

    it('a duplicate code in any case is a field error on code; other companies may reuse it', async () => {
      await create(admin, body('DUP-1'));
      const response = await admin.browser.post(BASE, body('dup-1'));
      expect(response.statusCode).toBe(400);
      const error = errorOf(response);
      expect(error.code).toBe('validation_failed');
      expect(error.details?.fields).toEqual([
        {
          path: 'code',
          code: 'duplicate',
          message: 'Code DUP-1 is already used by another supplier. Use a different code.',
        },
      ]);
      const other = await signUpAdmin(app, 'Other Suppliers Co');
      await create(other, body('DUP-1'));
    });

    it('validates input on the server with per-field errors', async () => {
      const response = await admin.browser.post(BASE, {
        code: 'bad code!',
        name: '',
        mobile: '123',
        email: 'nope',
        gstin: 'XYZ',
        paymentTermId: 'not-a-uuid',
        address: { stateCode: '99', pincode: '0123' },
      });
      expect(response.statusCode).toBe(400);
      const paths = (errorOf(response).details?.fields as { path: string }[]).map((f) => f.path);
      expect(paths.sort()).toEqual([
        'address.pincode',
        'address.stateCode',
        'code',
        'email',
        'gstin',
        'mobile',
        'name',
        'paymentTermId',
      ]);
    });

    it('updates the full record, audits only the changed fields, refuses a clashing code', async () => {
      const one = await create(admin, body('UPD-1'));
      await create(admin, body('UPD-2'));
      const changed = body('UPD-1', {
        address: {
          address: '12 Industrial Estate',
          city: 'Nashik',
          stateCode: '27',
          pincode: '422001',
        },
        paymentTermId: net30,
      });
      const response = await patch(admin, one.id, changed);
      expect(response.statusCode, response.body).toBe(200);
      const updated = supplierSchema.parse(response.json());
      expect(updated.address.city).toBe('Nashik');
      expect(updated.paymentTerm).toEqual({ id: net30, name: 'Net 30' });
      const [audit] = await tdb.db
        .select()
        .from(auditLog)
        .where(and(eq(auditLog.action, 'masters.supplier.update'), eq(auditLog.entityId, one.id)));
      expect(audit?.changes).toEqual({
        city: { from: 'Pune', to: 'Nashik' },
        pincode: { from: '411001', to: '422001' },
        paymentTermId: { from: null, to: net30 },
      });

      // Same body again: no change, no second audit row.
      expect((await patch(admin, one.id, changed)).statusCode).toBe(200);
      const audits = await tdb.db
        .select()
        .from(auditLog)
        .where(and(eq(auditLog.action, 'masters.supplier.update'), eq(auditLog.entityId, one.id)));
      expect(audits).toHaveLength(1);

      const clash = await patch(admin, one.id, body('upd-2'));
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

  describe('GSTIN and state', () => {
    it('a GSTIN of another state is a field error on gstin naming that state', async () => {
      const response = await admin.browser.post(
        BASE,
        body('GST-1', { gstin: gstinFor('24') }), // Gujarat GSTIN, Maharashtra address
      );
      expect(response.statusCode).toBe(400);
      expect(errorOf(response).details?.fields).toEqual([
        {
          path: 'gstin',
          code: 'gstin_state_mismatch',
          message: 'This GSTIN belongs to Gujarat. Check the GSTIN or the state.',
        },
      ]);
      const [row] = await tdb.db.select().from(suppliers).where(eq(suppliers.code, 'GST-1'));
      expect(row).toBeUndefined();
    });

    it('a GSTIN whose first two digits are no state code is refused', async () => {
      const response = await admin.browser.post(BASE, body('GST-2', { gstin: gstinFor('99') }));
      expect(response.statusCode).toBe(400);
      expect(errorOf(response).details?.fields).toEqual([
        expect.objectContaining({ path: 'gstin', code: 'gstin_state_mismatch' }),
      ]);
    });

    it('the rule also applies on update (state changed, GSTIN kept)', async () => {
      const ok = await create(admin, body('GST-3', { gstin: gstinFor('27', 'PQRST6789K') }));
      const moved = await patch(
        admin,
        ok.id,
        body('GST-3', {
          gstin: gstinFor('27', 'PQRST6789K'),
          address: { stateCode: '29', city: 'Bengaluru' },
        }),
      );
      expect(moved.statusCode).toBe(400);
      expect(errorOf(moved).details?.fields).toEqual([
        {
          path: 'gstin',
          code: 'gstin_state_mismatch',
          message: 'This GSTIN belongs to Maharashtra. Check the GSTIN or the state.',
        },
      ]);
      const cleared = await patch(
        admin,
        ok.id,
        body('GST-3', { gstin: '', address: { stateCode: '29', city: 'Bengaluru' } }),
      );
      expect(cleared.statusCode, cleared.body).toBe(200);
      expect(supplierSchema.parse(cleared.json()).gstin).toBeNull();
    });
  });

  describe('payment term', () => {
    it('an inactive payment term is refused when newly selected', async () => {
      const response = await admin.browser.post(BASE, body('PT-1', { paymentTermId: oldTerm }));
      expect(response.statusCode).toBe(400);
      expect(errorOf(response).details?.fields).toEqual([
        {
          path: 'paymentTermId',
          code: 'reference_inactive',
          message: 'Payment term Old terms is inactive. Choose an active one.',
        },
      ]);
    });

    it('another company’s or an unknown payment term is "not found" (never revealed)', async () => {
      const other = await signUpAdmin(app, 'Term Owner Co');
      const foreign = await seedTerm(other, 'Their Net 45');
      for (const id of [foreign, '00000000-0000-4000-8000-000000000000']) {
        const response = await admin.browser.post(BASE, body('PT-2', { paymentTermId: id }));
        expect(response.statusCode).toBe(400);
        expect(errorOf(response).details?.fields).toEqual([
          {
            path: 'paymentTermId',
            code: 'reference_not_found',
            message: 'Payment term not found. Choose one from the list.',
          },
        ]);
      }
    });

    it('keeping a saved term that became inactive is allowed; it still shows by name', async () => {
      const temp = await seedTerm(admin, 'Net 15');
      const saved = await create(admin, body('PT-3', { paymentTermId: temp }));
      await tdb.db.update(paymentTerms).set({ isActive: false }).where(eq(paymentTerms.id, temp));

      const kept = await patch(
        admin,
        saved.id,
        body('PT-3', { name: 'Renamed', paymentTermId: temp }),
      );
      expect(kept.statusCode, kept.body).toBe(200);
      expect(supplierSchema.parse(kept.json()).paymentTerm).toEqual({ id: temp, name: 'Net 15' });

      const removed = await patch(admin, saved.id, body('PT-3', { name: 'Renamed' }));
      expect(supplierSchema.parse(removed.json()).paymentTerm).toBeNull();
      // Once removed, picking the inactive term again is a NEW selection: refused.
      const again = await patch(admin, saved.id, body('PT-3', { paymentTermId: temp }));
      expect(again.statusCode).toBe(400);
      expect(errorOf(again).details?.fields).toEqual([
        expect.objectContaining({ path: 'paymentTermId', code: 'reference_inactive' }),
      ]);
    });
  });

  describe('active / inactive', () => {
    it('deactivate hides it from options (unless included) and from the default list', async () => {
      const off = await create(admin, body('OFF-1', { name: 'Dormant Traders' }));
      const response = await admin.browser.post(`${BASE}/${off.id}/deactivate`);
      expect(supplierSchema.parse(response.json()).isActive).toBe(false);
      await admin.browser.post(`${BASE}/${off.id}/deactivate`);
      const audits = await tdb.db
        .select()
        .from(auditLog)
        .where(
          and(eq(auditLog.action, 'masters.supplier.deactivate'), eq(auditLog.entityId, off.id)),
        );
      expect(audits).toHaveLength(1);

      const list = supplierListResponseSchema.parse(
        (await admin.browser.get(`${BASE}?q=Dormant`)).json(),
      );
      expect(list.items).toEqual([]);
      const inactive = supplierListResponseSchema.parse(
        (await admin.browser.get(`${BASE}?q=Dormant&status=inactive`)).json(),
      );
      expect(inactive.items.map((s) => s.id)).toEqual([off.id]);

      const options = optionsResponseSchema.parse(
        (await admin.browser.get(`${BASE}/options?q=Dormant`)).json(),
      );
      expect(options.items).toEqual([]);
      const withSaved = optionsResponseSchema.parse(
        (await admin.browser.get(`${BASE}/options?q=Dormant&include=${off.id}`)).json(),
      );
      expect(withSaved.items).toEqual([
        { id: off.id, code: 'OFF-1', name: 'Dormant Traders', isActive: false },
      ]);

      const on = await admin.browser.post(`${BASE}/${off.id}/activate`);
      expect(supplierSchema.parse(on.json()).isActive).toBe(true);
      const [activated] = await tdb.db
        .select()
        .from(auditLog)
        .where(
          and(eq(auditLog.action, 'masters.supplier.activate'), eq(auditLog.entityId, off.id)),
        );
      expect(activated?.changes).toEqual({ isActive: { from: false, to: true } });
    });
  });

  describe('list, options and export', () => {
    let lister: SignedInUser;
    let term: string;
    const CITIES = ['Surat', 'ahmedabad', 'Vadodara', 'Rajkot', 'Bhavnagar'];

    beforeAll(async () => {
      lister = await signUpAdmin(app, 'Supplier List Co');
      term = await seedTerm(lister, 'Net 60');
      for (let i = 1; i <= 25; i += 1) {
        const n = String(i).padStart(2, '0');
        await create(lister, {
          code: `L${n}`,
          name: `Lister ${n}`,
          mobile: `98000000${n}`,
          address: { city: CITIES[i % CITIES.length] ?? '', stateCode: '24' },
          paymentTermId: i % 2 === 0 ? term : null,
        });
      }
      await create(lister, {
        code: 'GSTX',
        name: 'Gujarat Steel',
        gstin: gstinFor('24', 'GJSTL1234Q'),
        address: { address: 'Plot 4, "GIDC"', city: 'Surat', stateCode: '24' },
        paymentTermId: term,
      });
    }, DB_HOOK_TIMEOUT_MS);

    it('pages with a stable order and a full total; the payment term is joined per row', async () => {
      const first = supplierListResponseSchema.parse(
        (await lister.browser.get(`${BASE}?pageSize=10&sort=city`)).json(),
      );
      expect(first).toMatchObject({ total: 26, page: 1, pageSize: 10 });
      const seen = new Set<string>();
      for (let page = 1; page <= 3; page += 1) {
        const next = supplierListResponseSchema.parse(
          (await lister.browser.get(`${BASE}?pageSize=10&page=${String(page)}&sort=city`)).json(),
        );
        for (const item of next.items) {
          seen.add(item.id);
          const even = Number(item.code.slice(1)) % 2 === 0 || item.code === 'GSTX';
          expect(item.paymentTerm).toEqual(even ? { id: term, name: 'Net 60' } : null);
        }
      }
      expect(seen.size).toBe(26);
    });

    it('rejects a page size over 200 and an unknown sort column', async () => {
      expect((await lister.browser.get(`${BASE}?pageSize=201`)).statusCode).toBe(400);
      expect((await lister.browser.get(`${BASE}?sort=gstin`)).statusCode).toBe(400);
    });

    it('searches code, name, city, GSTIN and mobile (case-insensitive, wildcards literal)', async () => {
      const search = async (q: string) =>
        supplierListResponseSchema
          .parse((await lister.browser.get(`${BASE}?q=${encodeURIComponent(q)}`)).json())
          .items.map((s) => s.code);
      expect(await search('gstx')).toEqual(['GSTX']);
      expect(await search('gujarat steel')).toEqual(['GSTX']);
      expect(await search('gjstl')).toEqual(['GSTX']);
      expect(await search('9800000017')).toEqual(['L17']);
      expect(await search('RAJKOT')).toEqual(['L03', 'L08', 'L13', 'L18', 'L23']);
      expect(await search('%')).toEqual([]);
    });

    it('sorts by city (case-insensitive) and by name descending', async () => {
      const byCity = supplierListResponseSchema.parse(
        (await lister.browser.get(`${BASE}?pageSize=200&sort=city`)).json(),
      );
      const cities = byCity.items.map((s) => (s.address.city ?? '').toLowerCase());
      expect(cities).toEqual([...cities].sort());
      expect(cities[0]).toBe('ahmedabad');
      const byName = supplierListResponseSchema.parse(
        (await lister.browser.get(`${BASE}?pageSize=200&sort=name&dir=desc`)).json(),
      );
      const names = byName.items.map((s) => s.name.toLowerCase());
      expect(names).toEqual([...names].sort().reverse());
    });

    it('options: active suppliers searched on the server', async () => {
      const narrow = optionsResponseSchema.parse(
        (await lister.browser.get(`${BASE}/options?q=steel`)).json(),
      );
      const gstx = narrow.items[0];
      expect(narrow).toEqual({
        items: [{ id: gstx?.id, code: 'GSTX', name: 'Gujarat Steel', isActive: true }],
        truncated: false,
      });
      const all = optionsResponseSchema.parse((await lister.browser.get(`${BASE}/options`)).json());
      expect(all.items).toHaveLength(26);
      expect(all.truncated).toBe(false);
    });

    it('exports every page of the current filters as Excel with the state name, audited', async () => {
      const response = await lister.browser.get(`${BASE}/export?q=Surat&sort=code`);
      expect(response.statusCode).toBe(200);
      expect(response.headers['content-type']).toMatch(/spreadsheetml\.sheet/);
      expect(response.headers['content-disposition']).toMatch(
        /attachment; filename="suppliers-\d{4}-\d{2}-\d{2}\.xlsx"/,
      );
      const rows = await readXlsxRows(response.rawPayload);
      expect(rows[0]).toEqual([
        'Code',
        'Name',
        'Primary contact',
        'Mobile',
        'Email',
        'GSTIN',
        'Address',
        'City',
        'State',
        'State code',
        'Pincode',
        'Payment term',
        'Status',
      ]);
      expect(rows).toHaveLength(1 + 6);
      // The state code stays text ('24', never the number 24 shown without its zero padding).
      expect(rows[1]).toEqual([
        'GSTX',
        'Gujarat Steel',
        '',
        '',
        '',
        gstinFor('24', 'GJSTL1234Q'),
        'Plot 4, "GIDC"',
        'Surat',
        'Gujarat',
        '24',
        '',
        'Net 60',
        'Active',
      ]);
      const [audit] = await tdb.db
        .select()
        .from(auditLog)
        .where(
          and(
            eq(auditLog.action, 'masters.supplier.export'),
            eq(auditLog.companyId, lister.session.company.id),
          ),
        );
      expect(audit?.changes).toMatchObject({ rows: 6, filters: { q: 'Surat', sort: 'code' } });
    });
  });

  describe('next code', () => {
    it('suggests SUPP-0001, then the highest numeric SUPP- suffix + 1', async () => {
      const owner = await signUpAdmin(app, 'Supplier Codes Co');
      const next = async () =>
        nextCodeResponseSchema.parse((await owner.browser.get(`${BASE}/next-code`)).json()).code;
      expect(await next()).toBe('SUPP-0001');
      await create(owner, body('SUPP-0007'));
      await create(owner, body('SUPP-12A'));
      await create(owner, body('CUST-0099'));
      expect(await next()).toBe('SUPP-0008');
      // The suggestion is only a suggestion: the code stays editable and unique.
      await create(owner, body(await next()));
      expect(await next()).toBe('SUPP-0009');
    });
  });

  describe('isolation and permissions', () => {
    it('company B cannot see, change or deactivate company A’s supplier', async () => {
      const a = await create(admin, body('ISO-1', { paymentTermId: net30 }));
      const b = await signUpAdmin(app, 'Supplier Intruder Co');
      expect((await b.browser.get(`${BASE}/${a.id}`)).statusCode).toBe(404);
      expect((await patch(b, a.id, body('ISO-1', { name: 'Mine' }))).statusCode).toBe(404);
      expect((await b.browser.post(`${BASE}/${a.id}/deactivate`)).statusCode).toBe(404);
      expect((await b.browser.post(`${BASE}/${a.id}/activate`)).statusCode).toBe(404);
      const options = optionsResponseSchema.parse(
        (await b.browser.get(`${BASE}/options?include=${a.id}`)).json(),
      );
      expect(options.items.map((o) => o.id)).not.toContain(a.id);
      const list = supplierListResponseSchema.parse(
        (await b.browser.get(`${BASE}?status=all`)).json(),
      );
      expect(list.total).toBe(0);
      const exported = await b.browser.get(`${BASE}/export?status=all`);
      expect(await readXlsxRows(exported.rawPayload)).toHaveLength(1);
      expect(
        nextCodeResponseSchema.parse((await b.browser.get(`${BASE}/next-code`)).json()).code,
      ).toBe('SUPP-0001');
    });

    it('a company_id in the body is ignored', async () => {
      const b = await signUpAdmin(app, 'Supplier Sneaky Co');
      const response = await b.browser.post(BASE, {
        ...body('SNEAK'),
        companyId: admin.session.company.id,
        company_id: admin.session.company.id,
      });
      expect(response.statusCode).toBe(201);
      const [row] = await tdb.db
        .select()
        .from(suppliers)
        .where(eq(suppliers.id, response.json<Supplier>().id));
      expect(row?.companyId).toBe(b.session.company.id);
    });

    it('Staff may view, create and get the next code, but not edit, deactivate or export', async () => {
      const staff = await signInWithRole(app, admin, 'Staff');
      const created = await create(staff, body('STAFF-1'));
      expect((await staff.browser.get(BASE)).statusCode).toBe(200);
      expect((await staff.browser.get(`${BASE}/next-code`)).statusCode).toBe(200);
      expect((await patch(staff, created.id, body('STAFF-1', { name: 'x' }))).statusCode).toBe(403);
      expect((await staff.browser.post(`${BASE}/${created.id}/deactivate`)).statusCode).toBe(403);
      expect((await staff.browser.post(`${BASE}/${created.id}/activate`)).statusCode).toBe(403);
      expect((await staff.browser.get(`${BASE}/export`)).statusCode).toBe(403);
      const anonymous = new Browser(app);
      expect((await anonymous.get(BASE)).statusCode).toBe(401);
      expect((await anonymous.get(`${BASE}/next-code`)).statusCode).toBe(401);
      expect((await anonymous.get(`${BASE}/options`)).statusCode).toBe(401);
    });

    it('the dropdown works for any signed-in user; next-code and the list need permissions', async () => {
      const role = await admin.browser.post('/api/settings/roles', {
        name: 'Supplier Viewer',
        permissions: ['masters.item.view'],
      });
      expect(role.statusCode).toBe(201);
      const clerk = await signInWithRole(app, admin, 'Supplier Viewer');
      expect((await clerk.browser.get(BASE)).statusCode).toBe(403);
      expect((await clerk.browser.get(`${BASE}/next-code`)).statusCode).toBe(403);
      expect((await clerk.browser.post(BASE, body('CLERK-1'))).statusCode).toBe(403);
      const options = await clerk.browser.get(`${BASE}/options`);
      expect(options.statusCode).toBe(200);
      expect(optionsResponseSchema.parse(options.json()).items.length).toBeGreaterThan(0);
    });
  });
});
