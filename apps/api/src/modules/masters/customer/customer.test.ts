/**
 * Customer master: CRUD, shipping "same as billing" rules, GSTIN vs billing state, the payment
 * term reference (inactive / other company refused, kept when unchanged), duplicate code, list
 * paging / search / sort / status, options, Excel export, next-code, isolation and permissions.
 */
import {
  apiErrorBodySchema,
  customerListResponseSchema,
  customerDetailSchema,
  customerSchema,
  nextCodeResponseSchema,
  optionsResponseSchema,
  type AddressInput,
  type Customer,
  type CustomerDetail,
  type CustomerInput,
} from '@erp/shared';
import { and, eq } from 'drizzle-orm';
import type { FastifyInstance, LightMyRequestResponse } from 'fastify';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { auditLog, customers, paymentTerms } from '../../../db/schema/index.js';
import {
  acquireTestDatabase,
  DB_HOOK_TIMEOUT_MS,
  testDatabaseUrl,
  type TestDatabase,
} from '../../../db/testing/test-database.js';
import { Browser } from '../../../core/auth/test-support.js';
import { readXlsxRows } from '../../../core/export/test-support.js';
import { withTenant } from '../../../core/tenant/with-tenant.js';
import { buildTestApp } from '../../../core/testing.js';
import {
  signInWithRole,
  signUpAdmin,
  type SignedInUser,
} from '../../settings/users/test-support.js';

const BASE = '/api/masters/customers';
/** Valid GSTINs: Maharashtra (27) and Gujarat (24). */
const GSTIN_MH = '27AAPFU0939F1ZV';
const GSTIN_GJ = '24AAACC1206D1ZM';

function errorOf(response: LightMyRequestResponse) {
  return apiErrorBodySchema.parse(response.json()).error;
}

function fieldsOf(response: LightMyRequestResponse) {
  return errorOf(response).details?.fields as { path: string; code?: string; message: string }[];
}

function input(code: string, overrides: Partial<CustomerInput> = {}): CustomerInput {
  return {
    code,
    name: `Customer ${code}`,
    billing: { address: '1 Main Road', city: 'Pune', stateCode: '27', pincode: '411001' },
    ...overrides,
  };
}

describe.skipIf(testDatabaseUrl() === null)('Customer master (needs the test database)', () => {
  let tdb: TestDatabase;
  let app: FastifyInstance;
  let admin: SignedInUser;

  beforeAll(async () => {
    tdb = await acquireTestDatabase();
    app = await buildTestApp({ deps: { db: tdb.handle } });
    admin = await signUpAdmin(app, 'Customers Co');
  }, DB_HOOK_TIMEOUT_MS);

  afterAll(async () => {
    await app.close();
    await tdb.release();
  });

  /** Payment terms are seeded straight into the company (the Payment term API is its own module). */
  async function paymentTerm(owner: SignedInUser, name: string, isActive = true): Promise<string> {
    const companyId = owner.session.company.id;
    const userId = owner.session.user.id;
    const [row] = await withTenant(tdb.db, companyId, (t) =>
      t.tx
        .insert(paymentTerms)
        .values({ companyId, name, days: 30, isActive, createdBy: userId, updatedBy: userId })
        .returning({ id: paymentTerms.id }),
    );
    if (!row) throw new Error('payment term insert returned no row');
    return row.id;
  }

  async function create(as: SignedInUser, body: CustomerInput): Promise<CustomerDetail> {
    const response = await as.browser.post(BASE, body);
    expect(response.statusCode, response.body).toBe(201);
    return customerDetailSchema.parse(response.json());
  }

  function patch(as: SignedInUser, id: string, body: CustomerInput) {
    return as.browser.request({ method: 'PATCH', url: `${BASE}/${id}`, payload: body });
  }

  describe('create, read, update', () => {
    it('creates with normalised fields and the payment term embedded, audited', async () => {
      const net30 = await paymentTerm(admin, 'Net 30');
      const created = await create(
        admin,
        input(' cust-a1 ', {
          name: ' Acme Traders ',
          contactPersons: [{ name: ' Ravi ', isPrimary: true }],
          mobile: '+91 98765-43210',
          email: ' Sales@Acme.IN ',
          gstin: GSTIN_MH.toLowerCase(),
          paymentTermId: net30,
        }),
      );
      expect(created).toMatchObject({
        code: 'CUST-A1',
        name: 'Acme Traders',
        primaryContact: 'Ravi',
        mobile: '9876543210',
        email: 'sales@acme.in',
        gstin: GSTIN_MH,
        paymentTerm: { id: net30, name: 'Net 30' },
        billing: { address: '1 Main Road', city: 'Pune', stateCode: '27', pincode: '411001' },
        shippingSameAsBilling: true,
        shipping: null,
        isActive: true,
      });
      expect((await admin.browser.get(`${BASE}/${created.id}`)).json()).toEqual(created);

      const [audit] = await tdb.db
        .select()
        .from(auditLog)
        .where(
          and(eq(auditLog.action, 'masters.customer.create'), eq(auditLog.entityId, created.id)),
        );
      expect(audit).toMatchObject({
        userId: admin.session.user.id,
        companyId: admin.session.company.id,
        outcome: 'success',
        changes: {
          code: { to: 'CUST-A1' },
          gstin: { to: GSTIN_MH },
          billingStateCode: { to: '27' },
          paymentTermId: { to: net30 },
        },
      });
      const [row] = await tdb.db.select().from(customers).where(eq(customers.id, created.id));
      expect(row?.createdBy).toBe(admin.session.user.id);
    });

    it('optional fields may be left out (stored as null)', async () => {
      const created = await create(admin, {
        code: 'MIN1',
        name: 'Minimal',
        billing: { stateCode: '07' },
      });
      expect(created).toMatchObject({
        primaryContact: null,
        mobile: null,
        email: null,
        gstin: null,
        paymentTerm: null,
        billing: { address: null, city: null, stateCode: '07', pincode: null },
        shipping: null,
      });
    });

    it('a duplicate code in any case is a field error on code; other companies may reuse it', async () => {
      await create(admin, input('DUP-1'));
      const response = await admin.browser.post(BASE, input('dup-1'));
      expect(response.statusCode).toBe(400);
      expect(errorOf(response).code).toBe('validation_failed');
      expect(fieldsOf(response)).toEqual([
        {
          path: 'code',
          code: 'duplicate',
          message: 'Code DUP-1 is already used by another customer. Use a different code.',
        },
      ]);
      const other = await signUpAdmin(app, 'Other Customers Co');
      await create(other, input('DUP-1'));
    });

    it('validates input on the server with per-field errors', async () => {
      const response = await admin.browser.post(BASE, {
        code: 'bad code!',
        name: '',
        mobile: '12345',
        email: 'nope',
        gstin: 'XYZ',
        billing: { stateCode: '99', pincode: '0123' },
      });
      expect(response.statusCode).toBe(400);
      const paths = fieldsOf(response).map((f) => f.path);
      expect(paths.sort()).toEqual(
        ['billing.pincode', 'billing.stateCode', 'code', 'email', 'gstin', 'mobile', 'name'].sort(),
      );
    });

    it('updates with the full input, audits only changed fields, refuses a clashing code', async () => {
      const first = await create(admin, input('UPD-1'));
      await create(admin, input('UPD-2'));
      const response = await patch(
        admin,
        first.id,
        input('UPD-1', { billing: { city: 'Mumbai', stateCode: '27', address: '1 Main Road' } }),
      );
      expect(response.statusCode, response.body).toBe(200);
      expect(customerSchema.parse(response.json()).billing).toEqual({
        address: '1 Main Road',
        city: 'Mumbai',
        stateCode: '27',
        pincode: null,
      });
      const [audit] = await tdb.db
        .select()
        .from(auditLog)
        .where(
          and(eq(auditLog.action, 'masters.customer.update'), eq(auditLog.entityId, first.id)),
        );
      expect(audit?.changes).toEqual({
        billingCity: { from: 'Pune', to: 'Mumbai' },
        billingPincode: { from: '411001', to: null },
      });

      // Same values again: no change, no second audit row.
      await patch(
        admin,
        first.id,
        input('UPD-1', { billing: { city: 'Mumbai', stateCode: '27', address: '1 Main Road' } }),
      );
      const audits = await tdb.db
        .select()
        .from(auditLog)
        .where(
          and(eq(auditLog.action, 'masters.customer.update'), eq(auditLog.entityId, first.id)),
        );
      expect(audits).toHaveLength(1);

      const clash = await patch(admin, first.id, input('upd-2'));
      expect(clash.statusCode).toBe(400);
      expect(fieldsOf(clash)).toEqual([expect.objectContaining({ path: 'code' })]);
    });

    it('an unknown or malformed id is 404', async () => {
      expect((await admin.browser.get(`${BASE}/not-a-uuid`)).statusCode).toBe(404);
      expect(
        (await admin.browser.get(`${BASE}/00000000-0000-4000-8000-000000000000`)).statusCode,
      ).toBe(404);
      const missing = await patch(admin, '00000000-0000-4000-8000-000000000000', input('GONE'));
      expect(missing.statusCode).toBe(404);
    });
  });

  describe('shipping address', () => {
    const shipping: AddressInput = {
      address: 'Plot 9 MIDC',
      city: 'Nashik',
      stateCode: '27',
      pincode: '422010',
    };

    it('same as billing stores the shipping columns as NULL, ignoring any shipping sent', async () => {
      const created = await create(
        admin,
        input('SHIP-1', { shippingSameAsBilling: true, shipping }),
      );
      expect(created.shipping).toBeNull();
      const [row] = await tdb.db.select().from(customers).where(eq(customers.id, created.id));
      expect(row).toMatchObject({
        shippingSameAsBilling: true,
        shippingAddress: null,
        shippingCity: null,
        shippingStateCode: null,
        shippingPincode: null,
      });
    });

    it('a separate shipping address is stored and returned', async () => {
      const created = await create(
        admin,
        input('SHIP-2', { shippingSameAsBilling: false, shipping }),
      );
      expect(created).toMatchObject({ shippingSameAsBilling: false, shipping });
    });

    it('not same as billing without a shipping address is a field error on shipping', async () => {
      const response = await admin.browser.post(
        BASE,
        input('SHIP-3', { shippingSameAsBilling: false }),
      );
      expect(response.statusCode).toBe(400);
      expect(fieldsOf(response)).toEqual([
        {
          path: 'shipping',
          code: 'required',
          message: 'Enter the shipping address, or tick Same as billing.',
        },
      ]);
    });

    it('a shipping address without a state is a field error on shipping.stateCode', async () => {
      const response = await admin.browser.post(BASE, {
        ...input('SHIP-4', { shippingSameAsBilling: false }),
        shipping: { address: 'Somewhere', city: 'Nashik' },
      });
      expect(response.statusCode).toBe(400);
      expect(fieldsOf(response).map((f) => f.path)).toEqual(['shipping.stateCode']);
    });

    it('switching back to same as billing clears the stored shipping columns', async () => {
      const created = await create(
        admin,
        input('SHIP-5', { shippingSameAsBilling: false, shipping }),
      );
      const response = await patch(
        admin,
        created.id,
        input('SHIP-5', { shippingSameAsBilling: true, shipping }),
      );
      expect(customerSchema.parse(response.json()).shipping).toBeNull();
      const [row] = await tdb.db.select().from(customers).where(eq(customers.id, created.id));
      expect(row?.shippingStateCode).toBeNull();
    });
  });

  describe('GSTIN and billing state', () => {
    it('a GSTIN of another state than the billing state is a field error on gstin', async () => {
      const response = await admin.browser.post(BASE, input('GST-1', { gstin: GSTIN_GJ }));
      expect(response.statusCode).toBe(400);
      expect(fieldsOf(response)).toEqual([
        {
          path: 'gstin',
          code: 'gstin_state_mismatch',
          message: 'This GSTIN belongs to Gujarat. Check the GSTIN or the billing state.',
        },
      ]);
    });

    it('accepts a GSTIN matching the billing state, and checks it again on update', async () => {
      const created = await create(
        admin,
        input('GST-2', { gstin: GSTIN_GJ, billing: { stateCode: '24' } }),
      );
      expect(created.gstin).toBe(GSTIN_GJ);
      const moved = await patch(admin, created.id, input('GST-2', { gstin: GSTIN_GJ }));
      expect(moved.statusCode).toBe(400);
      expect(fieldsOf(moved).map((f) => f.path)).toEqual(['gstin']);
    });

    it('reports the shipping and GSTIN errors together', async () => {
      const response = await admin.browser.post(
        BASE,
        input('GST-3', { gstin: GSTIN_GJ, shippingSameAsBilling: false }),
      );
      expect(fieldsOf(response).map((f) => f.path)).toEqual(['shipping', 'gstin']);
    });
  });

  describe('payment term', () => {
    it('refuses an inactive term, and another company’s term as not found', async () => {
      const old = await paymentTerm(admin, 'Old 45', false);
      const inactive = await admin.browser.post(BASE, input('PT-1', { paymentTermId: old }));
      expect(inactive.statusCode).toBe(400);
      expect(fieldsOf(inactive)).toEqual([
        {
          path: 'paymentTermId',
          code: 'reference_inactive',
          message: 'Payment term Old 45 is inactive. Choose an active one.',
        },
      ]);

      const stranger = await signUpAdmin(app, 'Term Stranger Co');
      const theirs = await paymentTerm(stranger, 'Net 60');
      const foreign = await admin.browser.post(BASE, input('PT-2', { paymentTermId: theirs }));
      expect(foreign.statusCode).toBe(400);
      expect(fieldsOf(foreign)).toEqual([
        {
          path: 'paymentTermId',
          code: 'reference_not_found',
          message: 'Payment term not found. Choose one from the list.',
        },
      ]);
    });

    it('keeps a saved term that became inactive; refuses switching to another inactive one', async () => {
      const net15 = await paymentTerm(admin, 'Net 15');
      const created = await create(admin, input('PT-3', { paymentTermId: net15 }));
      await withTenant(tdb.db, admin.session.company.id, (t) =>
        t.tx.update(paymentTerms).set({ isActive: false }).where(eq(paymentTerms.id, net15)),
      );
      const kept = await patch(
        admin,
        created.id,
        input('PT-3', { name: 'Renamed', paymentTermId: net15 }),
      );
      expect(kept.statusCode, kept.body).toBe(200);
      expect(customerSchema.parse(kept.json()).paymentTerm).toEqual({ id: net15, name: 'Net 15' });

      const other = await paymentTerm(admin, 'Net 90', false);
      const switched = await patch(admin, created.id, input('PT-3', { paymentTermId: other }));
      expect(switched.statusCode).toBe(400);
      expect(fieldsOf(switched).map((f) => f.path)).toEqual(['paymentTermId']);

      const cleared = await patch(admin, created.id, input('PT-3', { paymentTermId: null }));
      expect(customerSchema.parse(cleared.json()).paymentTerm).toBeNull();
    });
  });

  describe('active / inactive', () => {
    it('deactivate hides it from options (unless included) and from the default list', async () => {
      const gone = await create(admin, input('ZZOFF', { name: 'Closed Account' }));
      const off = await admin.browser.post(`${BASE}/${gone.id}/deactivate`);
      expect(customerSchema.parse(off.json()).isActive).toBe(false);
      await admin.browser.post(`${BASE}/${gone.id}/deactivate`);
      const audits = await tdb.db
        .select()
        .from(auditLog)
        .where(
          and(eq(auditLog.action, 'masters.customer.deactivate'), eq(auditLog.entityId, gone.id)),
        );
      expect(audits).toHaveLength(1);

      const list = customerListResponseSchema.parse(
        (await admin.browser.get(`${BASE}?q=ZZOFF`)).json(),
      );
      expect(list.items).toEqual([]);
      const inactive = customerListResponseSchema.parse(
        (await admin.browser.get(`${BASE}?q=ZZOFF&status=inactive`)).json(),
      );
      expect(inactive.items.map((c) => c.id)).toEqual([gone.id]);

      const options = optionsResponseSchema.parse(
        (await admin.browser.get(`${BASE}/options?q=ZZOFF`)).json(),
      );
      expect(options.items).toEqual([]);
      const withSaved = optionsResponseSchema.parse(
        (await admin.browser.get(`${BASE}/options?q=ZZOFF&include=${gone.id}`)).json(),
      );
      expect(withSaved.items).toEqual([
        { id: gone.id, code: 'ZZOFF', name: 'Closed Account', isActive: false },
      ]);

      const on = await admin.browser.post(`${BASE}/${gone.id}/activate`);
      expect(customerSchema.parse(on.json()).isActive).toBe(true);
    });
  });

  describe('list, options and export', () => {
    let lister: SignedInUser;
    let net7: string;

    beforeAll(async () => {
      lister = await signUpAdmin(app, 'Customer List Co');
      net7 = await paymentTerm(lister, 'Net 7');
      for (let i = 1; i <= 25; i += 1) {
        await create(
          lister,
          input(`L${String(i).padStart(3, '0')}`, { name: `Bulk ${String(i)}` }),
        );
      }
      await create(
        lister,
        input('ALPHA', {
          name: 'alpha stores',
          mobile: '9123456780',
          gstin: GSTIN_MH,
          billing: { city: 'Aurangabad', stateCode: '27' },
          paymentTermId: net7,
        }),
      );
      await create(
        lister,
        input('ZETA', {
          name: 'Zeta, "Quoted" Ltd',
          billing: { city: 'Surat', stateCode: '24' },
          shippingSameAsBilling: false,
          shipping: { city: 'Vapi', stateCode: '24' },
        }),
      );
    }, DB_HOOK_TIMEOUT_MS);

    it('pages with a stable order and a full total', async () => {
      const first = customerListResponseSchema.parse(
        (await lister.browser.get(`${BASE}?pageSize=10&sort=code`)).json(),
      );
      expect(first).toMatchObject({ total: 27, page: 1, pageSize: 10 });
      const seen = new Set<string>();
      for (let page = 1; page <= 3; page += 1) {
        const next = customerListResponseSchema.parse(
          (await lister.browser.get(`${BASE}?pageSize=10&page=${String(page)}&sort=code`)).json(),
        );
        for (const item of next.items) seen.add(item.id);
      }
      expect(seen.size).toBe(27);
      expect(first.items[0]?.code).toBe('ALPHA');
    });

    it('rejects a page size over 200 and an unknown sort column', async () => {
      expect((await lister.browser.get(`${BASE}?pageSize=201`)).statusCode).toBe(400);
      expect((await lister.browser.get(`${BASE}?sort=gstin`)).statusCode).toBe(400);
    });

    it('searches code, name, billing city, GSTIN and mobile; wildcards are literal', async () => {
      const codes = async (q: string) =>
        customerListResponseSchema
          .parse((await lister.browser.get(`${BASE}?q=${encodeURIComponent(q)}`)).json())
          .items.map((c) => c.code);
      expect(await codes('alph')).toEqual(['ALPHA']);
      expect(await codes('ALPHA STORES')).toEqual(['ALPHA']);
      expect(await codes('aurang')).toEqual(['ALPHA']);
      expect(await codes('aapfu0939')).toEqual(['ALPHA']);
      expect(await codes('91234')).toEqual(['ALPHA']);
      expect(await codes('surat')).toEqual(['ZETA']);
      expect(await codes('%')).toEqual([]);
    });

    it('sorts by name and by billing city (case-insensitive)', async () => {
      const byName = customerListResponseSchema.parse(
        (await lister.browser.get(`${BASE}?sort=name&dir=desc&pageSize=200`)).json(),
      );
      const names = byName.items.map((c) => c.name.toLowerCase());
      expect(names).toEqual([...names].sort().reverse());

      const byCity = customerListResponseSchema.parse(
        (await lister.browser.get(`${BASE}?sort=city&pageSize=200`)).json(),
      );
      // Pune for the bulk rows, then Surat; Aurangabad first.
      const cities = byCity.items.map((c) => c.billing.city);
      expect(cities[0]).toBe('Aurangabad');
      expect(cities.at(-1)).toBe('Surat');
      expect(byCity.items.find((c) => c.code === 'ALPHA')?.paymentTerm).toEqual({
        id: net7,
        name: 'Net 7',
      });
    });

    it('options search the company’s active customers', async () => {
      const options = optionsResponseSchema.parse(
        (await lister.browser.get(`${BASE}/options?q=alpha`)).json(),
      );
      expect(options).toEqual({
        items: [expect.objectContaining({ code: 'ALPHA', name: 'alpha stores', isActive: true })],
        truncated: false,
      });
    });

    it('exports every page of the current filters as Excel with state names, audited', async () => {
      const response = await lister.browser.get(`${BASE}/export?sort=code&status=all`);
      expect(response.statusCode).toBe(200);
      expect(response.headers['content-type']).toMatch(/spreadsheetml\.sheet/);
      expect(response.headers['content-disposition']).toMatch(
        /attachment; filename="customers-\d{4}-\d{2}-\d{2}\.xlsx"/,
      );
      const rows = await readXlsxRows(response.rawPayload);
      expect(rows[0]).toEqual([
        'Code',
        'Name',
        'Primary contact',
        'Mobile',
        'Email',
        'GSTIN',
        'Billing address',
        'Billing city',
        'Billing state',
        'Billing pincode',
        'Shipping same as billing',
        'Shipping address',
        'Shipping city',
        'Shipping state',
        'Shipping pincode',
        'Payment term',
        'Status',
      ]);
      expect(rows).toHaveLength(1 + 27);
      // Mobile and GSTIN stay text (no number conversion, leading digits kept).
      expect(rows[1]).toEqual([
        'ALPHA',
        'alpha stores',
        '',
        '9123456780',
        '',
        GSTIN_MH,
        '',
        'Aurangabad',
        'Maharashtra',
        '',
        'Yes',
        '',
        '',
        '',
        '',
        'Net 7',
        'Active',
      ]);
      expect(rows.at(-1)).toEqual([
        'ZETA',
        'Zeta, "Quoted" Ltd',
        '',
        '',
        '',
        '',
        '',
        'Surat',
        'Gujarat',
        '',
        'No',
        '',
        'Vapi',
        'Gujarat',
        '',
        '',
        'Active',
      ]);
      const [audit] = await tdb.db
        .select()
        .from(auditLog)
        .where(
          and(
            eq(auditLog.action, 'masters.customer.export'),
            eq(auditLog.companyId, lister.session.company.id),
          ),
        );
      expect(audit?.changes).toMatchObject({ rows: 27, filters: { status: 'all' } });
    });
  });

  describe('next code', () => {
    it('suggests CUST-0001, then the highest numeric suffix + 1', async () => {
      const owner = await signUpAdmin(app, 'Customer Codes Co');
      const suggest = async (as: SignedInUser = owner) => {
        const response = await as.browser.get(`${BASE}/next-code`);
        expect(response.statusCode, response.body).toBe(200);
        return nextCodeResponseSchema.parse(response.json()).code;
      };
      expect(await suggest()).toBe('CUST-0001');
      await create(owner, input('CUST-0007'));
      await create(owner, input('CUST-12A'));
      expect(await suggest()).toBe('CUST-0008');
      // Another company's codes never count.
      expect(await suggest(admin)).not.toBe('CUST-0008');
    });
  });

  describe('isolation and permissions', () => {
    it('company B cannot see, change or deactivate company A’s customer', async () => {
      const a = await create(admin, input('SECRET'));
      const b = await signUpAdmin(app, 'Intruder Customers Co');
      expect((await b.browser.get(`${BASE}/${a.id}`)).statusCode).toBe(404);
      expect((await patch(b, a.id, input('SECRET', { name: 'Mine' }))).statusCode).toBe(404);
      expect((await b.browser.post(`${BASE}/${a.id}/deactivate`)).statusCode).toBe(404);
      expect((await b.browser.post(`${BASE}/${a.id}/activate`)).statusCode).toBe(404);
      const options = optionsResponseSchema.parse(
        (await b.browser.get(`${BASE}/options?include=${a.id}`)).json(),
      );
      expect(options.items.map((o) => o.id)).not.toContain(a.id);
      const list = customerListResponseSchema.parse(
        (await b.browser.get(`${BASE}?status=all`)).json(),
      );
      expect(list.total).toBe(0);
      const exported = await b.browser.get(`${BASE}/export?status=all`);
      const exportedRows = await readXlsxRows(exported.rawPayload);
      expect(exportedRows).toHaveLength(1);
      expect(exportedRows.flat()).not.toContain('SECRET');
    });

    it('a company_id in the body is ignored', async () => {
      const b = await signUpAdmin(app, 'Sneaky Customers Co');
      const response = await b.browser.post(BASE, {
        ...input('SNEAK'),
        companyId: admin.session.company.id,
        company_id: admin.session.company.id,
      });
      expect(response.statusCode).toBe(201);
      const [row] = await tdb.db
        .select()
        .from(customers)
        .where(eq(customers.id, response.json<Customer>().id));
      expect(row?.companyId).toBe(b.session.company.id);
    });

    it('Staff may view, create and get a code but not edit, deactivate or export', async () => {
      const staff = await signInWithRole(app, admin, 'Staff');
      const created = await create(staff, input('STAFF-1'));
      expect((await staff.browser.get(BASE)).statusCode).toBe(200);
      expect((await staff.browser.get(`${BASE}/next-code`)).statusCode).toBe(200);
      expect((await patch(staff, created.id, input('STAFF-1', { name: 'X' }))).statusCode).toBe(
        403,
      );
      expect((await staff.browser.post(`${BASE}/${created.id}/deactivate`)).statusCode).toBe(403);
      expect((await staff.browser.get(`${BASE}/export`)).statusCode).toBe(403);
      expect((await new Browser(app).get(BASE)).statusCode).toBe(401);
      expect((await new Browser(app).get(`${BASE}/next-code`)).statusCode).toBe(401);
    });

    it('the dropdown works for any signed-in user, even without masters.customer.view', async () => {
      const role = await admin.browser.post('/api/settings/roles', {
        name: 'Item Only Clerk',
        permissions: ['masters.item.view'],
      });
      expect(role.statusCode).toBe(201);
      const clerk = await signInWithRole(app, admin, 'Item Only Clerk');
      expect((await clerk.browser.get(BASE)).statusCode).toBe(403);
      expect((await clerk.browser.get(`${BASE}/next-code`)).statusCode).toBe(403);
      const options = await clerk.browser.get(`${BASE}/options`);
      expect(options.statusCode).toBe(200);
      expect(optionsResponseSchema.parse(options.json()).items.length).toBeGreaterThan(0);
      expect((await new Browser(app).get(`${BASE}/options`)).statusCode).toBe(401);
    });
  });
});
