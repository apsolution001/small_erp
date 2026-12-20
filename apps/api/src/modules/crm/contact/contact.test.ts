/**
 * CRM contacts: CRUD, the customer reference (inactive / other company / unknown refused, kept
 * when unchanged), the one-primary-per-customer rule (clearing, moving, deactivating), list
 * search / sort / status / customer filter, options, CSV export, isolation and permissions.
 */
import {
  apiErrorBodySchema,
  contactListResponseSchema,
  contactSchema,
  customerSchema,
  optionsResponseSchema,
  type Contact,
  type ContactInput,
} from '@erp/shared';
import { and, eq } from 'drizzle-orm';
import type { FastifyInstance, LightMyRequestResponse } from 'fastify';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { auditLog, contacts } from '../../../db/schema/index.js';
import {
  acquireTestDatabase,
  DB_HOOK_TIMEOUT_MS,
  testDatabaseUrl,
  type TestDatabase,
} from '../../../db/testing/test-database.js';
import { Browser } from '../../../core/auth/test-support.js';
import { buildTestApp } from '../../../core/testing.js';
import {
  signInWithRole,
  signUpAdmin,
  type SignedInUser,
} from '../../settings/users/test-support.js';

const BASE = '/api/crm/contacts';
const CUSTOMERS = '/api/masters/customers';
const UNKNOWN_ID = '00000000-0000-4000-8000-000000000000';

function errorOf(response: LightMyRequestResponse) {
  return apiErrorBodySchema.parse(response.json()).error;
}

function fieldsOf(response: LightMyRequestResponse) {
  return errorOf(response).details?.fields as { path: string; code?: string; message: string }[];
}

describe.skipIf(testDatabaseUrl() === null)('CRM contacts (needs the test database)', () => {
  let tdb: TestDatabase;
  let app: FastifyInstance;
  let admin: SignedInUser;
  let acme: string;

  beforeAll(async () => {
    tdb = await acquireTestDatabase();
    app = await buildTestApp({ deps: { db: tdb.handle } });
    admin = await signUpAdmin(app, 'Contacts Co');
    acme = await customer(admin, 'ACME', 'Acme Traders');
  }, DB_HOOK_TIMEOUT_MS);

  afterAll(async () => {
    await app.close();
    await tdb.release();
  });

  /** Creates a customer through the Customer API; returns its id. */
  async function customer(as: SignedInUser, code: string, name: string): Promise<string> {
    const response = await as.browser.post(CUSTOMERS, { code, name, billing: { stateCode: '27' } });
    expect(response.statusCode, response.body).toBe(201);
    return customerSchema.parse(response.json()).id;
  }

  async function create(as: SignedInUser, body: ContactInput): Promise<Contact> {
    const response = await as.browser.post(BASE, body);
    expect(response.statusCode, response.body).toBe(201);
    return contactSchema.parse(response.json());
  }

  function patch(as: SignedInUser, id: string, body: ContactInput) {
    return as.browser.request({ method: 'PATCH', url: `${BASE}/${id}`, payload: body });
  }

  async function get(as: SignedInUser, id: string): Promise<Contact> {
    const response = await as.browser.get(`${BASE}/${id}`);
    expect(response.statusCode, response.body).toBe(200);
    return contactSchema.parse(response.json());
  }

  function auditsOf(action: string, entityId: string) {
    return tdb.db
      .select()
      .from(auditLog)
      .where(and(eq(auditLog.action, action), eq(auditLog.entityId, entityId)));
  }

  describe('create, read, update', () => {
    it('creates with normalised fields and the customer embedded, audited', async () => {
      const created = await create(admin, {
        ownerType: 'CUSTOMER',
        ownerId: acme,
        name: ' Ravi Kumar ',
        designation: ' Purchase Head ',
        mobile: '+91 98765-43210',
        email: ' Ravi@Acme.IN ',
      });
      expect(created).toMatchObject({
        customer: { id: acme, code: 'ACME', name: 'Acme Traders' },
        name: 'Ravi Kumar',
        designation: 'Purchase Head',
        mobile: '9876543210',
        email: 'ravi@acme.in',
        isPrimary: false,
        isActive: true,
      });
      expect(await get(admin, created.id)).toEqual(created);

      const [audit] = await auditsOf('crm.contact.create', created.id);
      expect(audit).toMatchObject({
        userId: admin.session.user.id,
        companyId: admin.session.company.id,
        changes: { customerId: { to: acme }, name: { to: 'Ravi Kumar' }, isPrimary: { to: false } },
      });
      const [row] = await tdb.db.select().from(contacts).where(eq(contacts.id, created.id));
      expect(row?.createdBy).toBe(admin.session.user.id);
    });

    it('validates input on the server with per-field errors', async () => {
      const response = await admin.browser.post(BASE, {
        customerId: 'nope',
        name: '',
        mobile: '12345',
        email: 'bad',
      });
      expect(response.statusCode).toBe(400);
      expect(
        fieldsOf(response)
          .map((f) => f.path)
          .sort(),
      ).toEqual(['customerId', 'email', 'mobile', 'name']);
    });

    it('updates with the full input and audits only changed fields', async () => {
      const created = await create(admin, {
        ownerType: 'CUSTOMER',
        ownerId: acme,
        name: 'Upd One',
      });
      const response = await patch(admin, created.id, {
        ownerType: 'CUSTOMER',
        ownerId: acme,
        name: 'Upd One',
        designation: 'Accounts',
      });
      expect(response.statusCode, response.body).toBe(200);
      expect(contactSchema.parse(response.json()).designation).toBe('Accounts');
      // Same values again: no second audit row.
      await patch(admin, created.id, {
        ownerType: 'CUSTOMER',
        ownerId: acme,
        name: 'Upd One',
        designation: 'Accounts',
      });
      const audits = await auditsOf('crm.contact.update', created.id);
      expect(audits).toHaveLength(1);
      expect(audits[0]?.changes).toEqual({ designation: { from: null, to: 'Accounts' } });
    });

    it('an unknown or malformed id is 404', async () => {
      expect((await admin.browser.get(`${BASE}/not-a-uuid`)).statusCode).toBe(404);
      expect((await admin.browser.get(`${BASE}/${UNKNOWN_ID}`)).statusCode).toBe(404);
      expect(
        (await patch(admin, UNKNOWN_ID, { ownerType: 'CUSTOMER', ownerId: acme, name: 'X' }))
          .statusCode,
      ).toBe(404);
      expect((await admin.browser.post(`${BASE}/${UNKNOWN_ID}/deactivate`)).statusCode).toBe(404);
    });
  });

  describe('customer reference', () => {
    it('refuses an unknown, another company’s or an inactive customer', async () => {
      const unknown = await admin.browser.post(BASE, { customerId: UNKNOWN_ID, name: 'A' });
      expect(unknown.statusCode).toBe(400);
      expect(fieldsOf(unknown)).toEqual([
        {
          path: 'customerId',
          code: 'reference_not_found',
          message: 'Customer not found. Choose one from the list.',
        },
      ]);

      const stranger = await signUpAdmin(app, 'Contact Stranger Co');
      const theirs = await customer(stranger, 'THEIRS', 'Their Customer');
      const foreign = await admin.browser.post(BASE, { customerId: theirs, name: 'A' });
      expect(fieldsOf(foreign)).toEqual([
        expect.objectContaining({ path: 'customerId', code: 'reference_not_found' }),
      ]);

      const closed = await customer(admin, 'CLOSED1', 'Closed One');
      await admin.browser.post(`${CUSTOMERS}/${closed}/deactivate`);
      const inactive = await admin.browser.post(BASE, { customerId: closed, name: 'A' });
      expect(fieldsOf(inactive)).toEqual([
        {
          path: 'customerId',
          code: 'reference_inactive',
          message: 'Customer CLOSED1 is inactive. Choose an active one.',
        },
      ]);
    });

    it('keeps a saved customer that became inactive; refuses moving to an inactive one', async () => {
      const later = await customer(admin, 'LATER', 'Later Closed');
      const created = await create(admin, {
        ownerType: 'CUSTOMER',
        ownerId: later,
        name: 'Keeps Customer',
      });
      await admin.browser.post(`${CUSTOMERS}/${later}/deactivate`);
      const kept = await patch(admin, created.id, {
        ownerType: 'CUSTOMER',
        ownerId: later,
        name: 'Renamed',
      });
      expect(kept.statusCode, kept.body).toBe(200);

      const other = await customer(admin, 'OTHERX', 'Other Closed');
      await admin.browser.post(`${CUSTOMERS}/${other}/deactivate`);
      const moved = await patch(admin, created.id, {
        ownerType: 'CUSTOMER',
        ownerId: other,
        name: 'Renamed',
      });
      expect(moved.statusCode).toBe(400);
      expect(fieldsOf(moved).map((f) => f.path)).toEqual(['customerId']);
    });
  });

  describe('primary contact', () => {
    it('a new primary clears the customer’s previous primary, audited on both', async () => {
      const owner = await customer(admin, 'PRIM1', 'Primary One');
      const first = await create(admin, {
        ownerType: 'CUSTOMER',
        ownerId: owner,
        name: 'First',
        isPrimary: true,
      });
      const second = await create(admin, {
        ownerType: 'CUSTOMER',
        ownerId: owner,
        name: 'Second',
        isPrimary: true,
      });
      expect(second.isPrimary).toBe(true);
      expect((await get(admin, first.id)).isPrimary).toBe(false);
      const [cleared] = await auditsOf('crm.contact.update', first.id);
      expect(cleared?.changes).toEqual({ isPrimary: { from: true, to: false } });

      // Editing the first back to primary clears the second.
      const back = await patch(admin, first.id, {
        ownerType: 'CUSTOMER',
        ownerId: owner,
        name: 'First',
        isPrimary: true,
      });
      expect(contactSchema.parse(back.json()).isPrimary).toBe(true);
      expect((await get(admin, second.id)).isPrimary).toBe(false);

      // A non-primary contact never touches the existing primary.
      await create(admin, { ownerType: 'CUSTOMER', ownerId: owner, name: 'Third' });
      expect((await get(admin, first.id)).isPrimary).toBe(true);
    });

    it('each customer keeps its own primary', async () => {
      const a = await customer(admin, 'PRIMA', 'Primary A');
      const b = await customer(admin, 'PRIMB', 'Primary B');
      const ofA = await create(admin, {
        ownerType: 'CUSTOMER',
        ownerId: a,
        name: 'Of A',
        isPrimary: true,
      });
      const ofB = await create(admin, {
        ownerType: 'CUSTOMER',
        ownerId: b,
        name: 'Of B',
        isPrimary: true,
      });
      expect((await get(admin, ofA.id)).isPrimary).toBe(true);
      expect(ofB.isPrimary).toBe(true);

      // Moving A's primary to customer B as primary: B's old primary is cleared, A has none.
      const moved = await patch(admin, ofA.id, {
        ownerType: 'CUSTOMER',
        ownerId: b,
        name: 'Of A',
        isPrimary: true,
      });
      expect(moved.statusCode, moved.body).toBe(200);
      expect((await get(admin, ofB.id)).isPrimary).toBe(false);
      const list = contactListResponseSchema.parse(
        (await admin.browser.get(`${BASE}?customerId=${a}&status=all`)).json(),
      );
      expect(list.items.filter((c) => c.isPrimary)).toEqual([]);
    });

    it('deactivating a primary clears the flag; an inactive contact cannot be made primary', async () => {
      const owner = await customer(admin, 'PRIMD', 'Primary D');
      const created = await create(admin, {
        ownerType: 'CUSTOMER',
        ownerId: owner,
        name: 'Leaving',
        isPrimary: true,
      });
      const off = await admin.browser.post(`${BASE}/${created.id}/deactivate`);
      expect(contactSchema.parse(off.json())).toMatchObject({ isActive: false, isPrimary: false });
      const [audit] = await auditsOf('crm.contact.deactivate', created.id);
      expect(audit?.changes).toEqual({
        isActive: { from: true, to: false },
        isPrimary: { from: true, to: false },
      });

      const refused = await patch(admin, created.id, {
        ownerType: 'CUSTOMER',
        ownerId: owner,
        name: 'Leaving',
        isPrimary: true,
      });
      expect(refused.statusCode).toBe(400);
      expect(fieldsOf(refused)).toEqual([
        {
          path: 'isPrimary',
          code: 'inactive_primary',
          message: 'An inactive contact cannot be the primary contact. Activate it first.',
        },
      ]);

      // Activating does not restore the primary flag; another contact may now be primary.
      const on = await admin.browser.post(`${BASE}/${created.id}/activate`);
      expect(contactSchema.parse(on.json())).toMatchObject({ isActive: true, isPrimary: false });
      await create(admin, {
        ownerType: 'CUSTOMER',
        ownerId: owner,
        name: 'New Primary',
        isPrimary: true,
      });
    });

    it('concurrent primary saves for one customer leave exactly one primary', async () => {
      const owner = await customer(admin, 'PRIMC', 'Primary C');
      const responses = await Promise.all(
        [1, 2, 3, 4].map((n) =>
          admin.browser.post(BASE, {
            customerId: owner,
            name: `Racer ${String(n)}`,
            isPrimary: true,
          }),
        ),
      );
      for (const response of responses) expect(response.statusCode, response.body).toBe(201);
      const rows = await tdb.db
        .select()
        .from(contacts)
        .where(and(eq(contacts.customerId, owner), eq(contacts.isPrimary, true)));
      expect(rows).toHaveLength(1);
    });
  });

  describe('active / inactive', () => {
    it('deactivate hides it from options (unless included) and the default list; once audited', async () => {
      const gone = await create(admin, {
        ownerType: 'CUSTOMER',
        ownerId: acme,
        name: 'Zzgone Person',
      });
      await admin.browser.post(`${BASE}/${gone.id}/deactivate`);
      await admin.browser.post(`${BASE}/${gone.id}/deactivate`);
      expect(await auditsOf('crm.contact.deactivate', gone.id)).toHaveLength(1);

      const list = contactListResponseSchema.parse(
        (await admin.browser.get(`${BASE}?q=zzgone`)).json(),
      );
      expect(list.items).toEqual([]);
      const inactive = contactListResponseSchema.parse(
        (await admin.browser.get(`${BASE}?q=zzgone&status=inactive`)).json(),
      );
      expect(inactive.items.map((c) => c.id)).toEqual([gone.id]);

      const options = optionsResponseSchema.parse(
        (await admin.browser.get(`${BASE}/options?q=zzgone`)).json(),
      );
      expect(options.items).toEqual([]);
      const withSaved = optionsResponseSchema.parse(
        (await admin.browser.get(`${BASE}/options?q=zzgone&include=${gone.id}`)).json(),
      );
      expect(withSaved.items).toEqual([
        { id: gone.id, code: null, name: 'Zzgone Person', isActive: false },
      ]);
    });
  });

  describe('list, options and export', () => {
    let lister: SignedInUser;
    let north: string;
    let south: string;

    beforeAll(async () => {
      lister = await signUpAdmin(app, 'Contact List Co');
      north = await customer(lister, 'NORTH', 'Northern Mills');
      south = await customer(lister, 'SOUTH', 'Southern Steel');
      for (let i = 1; i <= 12; i += 1) {
        await create(lister, {
          ownerType: 'CUSTOMER',
          ownerId: north,
          name: `Bulk ${String(i).padStart(2, '0')}`,
        });
      }
      await create(lister, {
        ownerType: 'CUSTOMER',
        ownerId: south,
        name: 'Anita Shah',
        designation: '=Boss',
        mobile: '9123456780',
        email: 'anita@south.in',
        isPrimary: true,
      });
    }, DB_HOOK_TIMEOUT_MS);

    it('pages with a stable order and a full total; filters by customer', async () => {
      const first = contactListResponseSchema.parse(
        (await lister.browser.get(`${BASE}?pageSize=5`)).json(),
      );
      expect(first).toMatchObject({ total: 13, page: 1, pageSize: 5 });
      expect(first.items[0]?.name).toBe('Anita Shah');
      const seen = new Set<string>();
      for (let page = 1; page <= 3; page += 1) {
        const next = contactListResponseSchema.parse(
          (await lister.browser.get(`${BASE}?pageSize=5&page=${String(page)}`)).json(),
        );
        for (const item of next.items) seen.add(item.id);
      }
      expect(seen.size).toBe(13);

      const ofSouth = contactListResponseSchema.parse(
        (await lister.browser.get(`${BASE}?customerId=${south}`)).json(),
      );
      expect(ofSouth.total).toBe(1);
      expect(ofSouth.items[0]?.owner).toEqual({
        id: south,
        code: 'SOUTH',
        name: 'Southern Steel',
      });
      expect((await lister.browser.get(`${BASE}?customerId=bad`)).statusCode).toBe(400);
      expect((await lister.browser.get(`${BASE}?sort=email`)).statusCode).toBe(400);
    });

    it('searches name, mobile, email and customer name; totals match; wildcards are literal', async () => {
      const search = async (q: string) =>
        contactListResponseSchema.parse(
          (await lister.browser.get(`${BASE}?q=${encodeURIComponent(q)}`)).json(),
        );
      expect((await search('anita')).items.map((c) => c.name)).toEqual(['Anita Shah']);
      expect((await search('91234')).items.map((c) => c.name)).toEqual(['Anita Shah']);
      expect((await search('south.in')).items.map((c) => c.name)).toEqual(['Anita Shah']);
      const byCustomer = await search('northern');
      expect(byCustomer.total).toBe(12);
      expect(byCustomer.items).toHaveLength(12);
      expect((await search('%')).total).toBe(0);
    });

    it('sorts by customer name (then id), both directions', async () => {
      const asc = contactListResponseSchema.parse(
        (await lister.browser.get(`${BASE}?sort=customer&pageSize=200`)).json(),
      );
      expect(asc.items[0]?.owner.code).toBe('NORTH');
      expect(asc.items.at(-1)?.owner.code).toBe('SOUTH');
      const desc = contactListResponseSchema.parse(
        (await lister.browser.get(`${BASE}?sort=customer&dir=desc&pageSize=200`)).json(),
      );
      expect(desc.items[0]?.owner.code).toBe('SOUTH');
    });

    it('options search active contacts, also by customer name', async () => {
      const options = optionsResponseSchema.parse(
        (await lister.browser.get(`${BASE}/options?q=southern`)).json(),
      );
      expect(options).toEqual({
        items: [expect.objectContaining({ name: 'Anita Shah', code: null, isActive: true })],
        truncated: false,
      });
    });

    it('exports every page of the filters as CSV (formula cells escaped), audited', async () => {
      const response = await lister.browser.get(`${BASE}/export?sort=customer&dir=desc`);
      expect(response.statusCode).toBe(200);
      expect(response.headers['content-type']).toMatch(/text\/csv/);
      expect(response.headers['content-disposition']).toMatch(/attachment; filename="contacts-/);
      const lines = response.body
        .replace(/^\uFEFF/, '')
        .trim()
        .split('\r\n');
      expect(lines[0]).toBe('Name,Designation,Customer code,Customer,Mobile,Email,Primary,Status');
      expect(lines).toHaveLength(1 + 13);
      expect(lines[1]).toBe(
        "Anita Shah,'=Boss,SOUTH,Southern Steel,9123456780,anita@south.in,Yes,Active",
      );
      const filtered = await lister.browser.get(`${BASE}/export?customerId=${south}`);
      expect(filtered.body.trim().split('\r\n')).toHaveLength(2);

      const audits = await tdb.db
        .select()
        .from(auditLog)
        .where(
          and(
            eq(auditLog.action, 'crm.contact.export'),
            eq(auditLog.companyId, lister.session.company.id),
          ),
        );
      const exported = audits.map((audit) => audit.changes);
      expect(exported).toHaveLength(2);
      expect(exported).toContainEqual({
        rows: 13,
        filters: { q: null, status: 'active', customerId: null, sort: 'customer', dir: 'desc' },
      });
      expect(exported).toContainEqual({
        rows: 1,
        filters: { q: null, status: 'active', customerId: south, sort: null, dir: 'asc' },
      });
    });
  });

  describe('isolation and permissions', () => {
    it('company B cannot see, change or deactivate company A’s contact', async () => {
      const a = await create(admin, {
        ownerType: 'CUSTOMER',
        ownerId: acme,
        name: 'Secret Person',
      });
      const b = await signUpAdmin(app, 'Intruder Contacts Co');
      const bCustomer = await customer(b, 'BCUST', 'B Customer');
      expect((await b.browser.get(`${BASE}/${a.id}`)).statusCode).toBe(404);
      expect(
        (await patch(b, a.id, { ownerType: 'CUSTOMER', ownerId: bCustomer, name: 'Mine' }))
          .statusCode,
      ).toBe(404);
      expect((await b.browser.post(`${BASE}/${a.id}/deactivate`)).statusCode).toBe(404);
      expect((await b.browser.post(`${BASE}/${a.id}/activate`)).statusCode).toBe(404);
      const options = optionsResponseSchema.parse(
        (await b.browser.get(`${BASE}/options?include=${a.id}`)).json(),
      );
      expect(options.items.map((o) => o.id)).not.toContain(a.id);
      const list = contactListResponseSchema.parse(
        (await b.browser.get(`${BASE}?status=all&customerId=${acme}`)).json(),
      );
      expect(list.total).toBe(0);
      const csv = await b.browser.get(`${BASE}/export?status=all`);
      expect(csv.body).not.toContain('Secret Person');
    });

    it('a company_id in the body is ignored', async () => {
      const b = await signUpAdmin(app, 'Sneaky Contacts Co');
      const bCustomer = await customer(b, 'SNEAKC', 'Sneak Customer');
      const created = await create(b, {
        ownerType: 'CUSTOMER',
        ownerId: bCustomer,
        name: 'Sneak',
        ...{ companyId: admin.session.company.id, company_id: admin.session.company.id },
      });
      const [row] = await tdb.db.select().from(contacts).where(eq(contacts.id, created.id));
      expect(row?.companyId).toBe(b.session.company.id);
    });

    it('Staff (no CRM permissions) is refused everywhere except the dropdown', async () => {
      const staff = await signInWithRole(app, admin, 'Staff');
      const target = await create(admin, {
        ownerType: 'CUSTOMER',
        ownerId: acme,
        name: 'Staff Target',
      });
      expect((await staff.browser.get(BASE)).statusCode).toBe(403);
      expect((await staff.browser.get(`${BASE}/${target.id}`)).statusCode).toBe(403);
      expect((await staff.browser.post(BASE, { customerId: acme, name: 'X' })).statusCode).toBe(
        403,
      );
      expect(
        (await patch(staff, target.id, { ownerType: 'CUSTOMER', ownerId: acme, name: 'X' }))
          .statusCode,
      ).toBe(403);
      expect((await staff.browser.post(`${BASE}/${target.id}/deactivate`)).statusCode).toBe(403);
      expect((await staff.browser.get(`${BASE}/export`)).statusCode).toBe(403);
      expect((await staff.browser.get(`${BASE}/options`)).statusCode).toBe(200);
      expect((await new Browser(app).get(BASE)).statusCode).toBe(401);
      expect((await new Browser(app).get(`${BASE}/options`)).statusCode).toBe(401);
    });

    it('a view + create role may not edit, deactivate or export; Manager may do all', async () => {
      const role = await admin.browser.post('/api/settings/roles', {
        name: 'Contact Clerk',
        permissions: ['crm.contact.view', 'crm.contact.create'],
      });
      expect(role.statusCode, role.body).toBe(201);
      const clerk = await signInWithRole(app, admin, 'Contact Clerk');
      const created = await create(clerk, {
        ownerType: 'CUSTOMER',
        ownerId: acme,
        name: 'Clerk Made',
      });
      expect((await clerk.browser.get(`${BASE}/${created.id}`)).statusCode).toBe(200);
      expect(
        (await patch(clerk, created.id, { ownerType: 'CUSTOMER', ownerId: acme, name: 'X' }))
          .statusCode,
      ).toBe(403);
      expect((await clerk.browser.post(`${BASE}/${created.id}/deactivate`)).statusCode).toBe(403);
      expect((await clerk.browser.get(`${BASE}/export`)).statusCode).toBe(403);

      const manager = await signInWithRole(app, admin, 'Manager');
      expect(
        (await patch(manager, created.id, { ownerType: 'CUSTOMER', ownerId: acme, name: 'Y' }))
          .statusCode,
      ).toBe(200);
      expect((await manager.browser.post(`${BASE}/${created.id}/deactivate`)).statusCode).toBe(200);
      expect((await manager.browser.get(`${BASE}/export`)).statusCode).toBe(200);
    });
  });
});
