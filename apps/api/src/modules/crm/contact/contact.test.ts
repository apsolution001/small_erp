/**
 * CRM → Contact persons: CRUD, the owner (customer, supplier or lead; inactive / converted / other
 * company / unknown refused when newly chosen, kept when unchanged), the one-primary-per-owner rule
 * (clearing, moving, deactivating; never for a lead), list search / sort / status / owner filters,
 * options, Excel export, isolation and permissions.
 */
import {
  contactListResponseSchema,
  contactSchema,
  customerSchema,
  leadSchema,
  optionsResponseSchema,
  type Contact,
  type ContactInput,
} from '@erp/shared';
import { and, eq } from 'drizzle-orm';
import type { FastifyInstance } from 'fastify';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { auditLog, contacts } from '../../../db/schema/index.js';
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
import { customerInput, fieldsOf } from '../lead/test-support.js';
import { addSupplier, leadInput } from './test-support.js';

const BASE = '/api/crm/contacts';
const CUSTOMERS = '/api/masters/customers';
const LEADS = '/api/crm/leads';
const UNKNOWN_ID = '00000000-0000-4000-8000-000000000000';

describe.skipIf(testDatabaseUrl() === null)('CRM contact persons (needs the test database)', () => {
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

  /** Creates a supplier through the Supplier API; returns its id. */
  async function supplier(as: SignedInUser, code: string, name: string): Promise<string> {
    return (await addSupplier(as, code, { name })).id;
  }

  /** Creates a lead through the Lead API; returns its id. */
  async function lead(as: SignedInUser, personName: string): Promise<string> {
    const response = await as.browser.post(LEADS, leadInput(personName));
    expect(response.statusCode, response.body).toBe(201);
    return leadSchema.parse(response.json()).id;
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

  async function list(as: SignedInUser, query: string) {
    const response = await as.browser.get(`${BASE}?${query}`);
    expect(response.statusCode, response.body).toBe(200);
    return contactListResponseSchema.parse(response.json());
  }

  function auditsOf(action: string, entityId: string) {
    return tdb.db
      .select()
      .from(auditLog)
      .where(and(eq(auditLog.action, action), eq(auditLog.entityId, entityId)));
  }

  describe('create, read, update', () => {
    it('creates with normalised fields and the owner embedded, audited', async () => {
      const created = await create(admin, {
        ownerType: 'CUSTOMER',
        ownerId: acme,
        name: ' Ravi Kumar ',
        designation: ' Purchase Head ',
        mobile: '+91 98765-43210',
        email: ' Ravi@Acme.IN ',
      });
      expect(created).toMatchObject({
        owner: { type: 'CUSTOMER', id: acme, code: 'ACME', name: 'Acme Traders' },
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
        changes: {
          customerId: { to: acme },
          supplierId: { to: null },
          leadId: { to: null },
          name: { to: 'Ravi Kumar' },
          isPrimary: { to: false },
        },
      });
      const [row] = await tdb.db.select().from(contacts).where(eq(contacts.id, created.id));
      expect(row?.createdBy).toBe(admin.session.user.id);
    });

    it('creates a supplier’s person (may be primary) and a lead’s person (code null)', async () => {
      const metal = await supplier(admin, 'SUPC1', 'Metal Mart');
      const ofSupplier = await create(admin, {
        ownerType: 'SUPPLIER',
        ownerId: metal,
        name: 'Suresh',
        isPrimary: true,
      });
      expect(ofSupplier).toMatchObject({
        owner: { type: 'SUPPLIER', id: metal, code: 'SUPC1', name: 'Metal Mart' },
        isPrimary: true,
      });
      const [row] = await tdb.db.select().from(contacts).where(eq(contacts.id, ofSupplier.id));
      expect(row).toMatchObject({ customerId: null, supplierId: metal, leadId: null });

      const zoya = await lead(admin, 'Zoya Khan');
      const ofLead = await create(admin, { ownerType: 'LEAD', ownerId: zoya, name: 'Imran' });
      expect(ofLead).toMatchObject({
        owner: { type: 'LEAD', id: zoya, code: null, name: 'Zoya Khan' },
        isPrimary: false,
      });
      expect(await get(admin, ofLead.id)).toEqual(ofLead);
    });

    it('validates input on the server with per-field errors', async () => {
      const response = await admin.browser.post(BASE, {
        ownerType: 'PARTNER',
        ownerId: 'nope',
        name: '',
        mobile: '12345',
        email: 'bad',
      });
      expect(response.statusCode).toBe(400);
      expect(
        fieldsOf(response)
          .map((f) => f.path)
          .sort(),
      ).toEqual(['email', 'mobile', 'name', 'ownerId', 'ownerType']);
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

    it('moves a person to another owner type: the old owner column is cleared, audited', async () => {
      const created = await create(admin, {
        ownerType: 'CUSTOMER',
        ownerId: acme,
        name: 'Mover',
      });
      const target = await supplier(admin, 'SUPMV', 'Move Target');
      const moved = await patch(admin, created.id, {
        ownerType: 'SUPPLIER',
        ownerId: target,
        name: 'Mover',
      });
      expect(moved.statusCode, moved.body).toBe(200);
      expect(contactSchema.parse(moved.json()).owner).toEqual({
        type: 'SUPPLIER',
        id: target,
        code: 'SUPMV',
        name: 'Move Target',
      });
      const [row] = await tdb.db.select().from(contacts).where(eq(contacts.id, created.id));
      expect(row).toMatchObject({ customerId: null, supplierId: target, leadId: null });
      const [audit] = await auditsOf('crm.contact.update', created.id);
      expect(audit?.changes).toEqual({
        customerId: { from: acme, to: null },
        supplierId: { from: null, to: target },
      });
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

  describe('owner reference', () => {
    it('refuses an unknown, another company’s or an inactive customer', async () => {
      const unknown = await admin.browser.post(BASE, {
        ownerType: 'CUSTOMER',
        ownerId: UNKNOWN_ID,
        name: 'A',
      });
      expect(unknown.statusCode).toBe(400);
      expect(fieldsOf(unknown)).toEqual([
        {
          path: 'ownerId',
          code: 'reference_not_found',
          message: 'Customer not found. Choose one from the list.',
        },
      ]);

      const stranger = await signUpAdmin(app, 'Contact Stranger Co');
      const theirs = await customer(stranger, 'THEIRS', 'Their Customer');
      const foreign = await admin.browser.post(BASE, {
        ownerType: 'CUSTOMER',
        ownerId: theirs,
        name: 'A',
      });
      expect(foreign.statusCode).toBe(400);
      expect(fieldsOf(foreign)).toEqual([
        expect.objectContaining({ path: 'ownerId', code: 'reference_not_found' }),
      ]);

      const closed = await customer(admin, 'CLOSED1', 'Closed One');
      await admin.browser.post(`${CUSTOMERS}/${closed}/deactivate`);
      const inactive = await admin.browser.post(BASE, {
        ownerType: 'CUSTOMER',
        ownerId: closed,
        name: 'A',
      });
      expect(fieldsOf(inactive)).toEqual([
        {
          path: 'ownerId',
          code: 'reference_inactive',
          message: 'Customer CLOSED1 is inactive. Choose an active one.',
        },
      ]);
    });

    it('refuses a newly chosen inactive supplier', async () => {
      const closed = (await addSupplier(admin, 'SCLOSED', { name: 'Closed Supplier' }, false)).id;
      const refused = await admin.browser.post(BASE, {
        ownerType: 'SUPPLIER',
        ownerId: closed,
        name: 'A',
      });
      expect(refused.statusCode).toBe(400);
      expect(fieldsOf(refused)).toEqual([
        {
          path: 'ownerId',
          code: 'reference_inactive',
          message: 'Supplier SCLOSED is inactive. Choose an active one.',
        },
      ]);
    });

    it('a type and an id that do not match (a customer id as a supplier) is not found', async () => {
      const refused = await admin.browser.post(BASE, {
        ownerType: 'SUPPLIER',
        ownerId: acme,
        name: 'A',
      });
      expect(refused.statusCode).toBe(400);
      expect(fieldsOf(refused)).toEqual([
        expect.objectContaining({ path: 'ownerId', code: 'reference_not_found' }),
      ]);
    });

    it('refuses a converted lead as a NEW owner, keeps an existing person of it editable', async () => {
      const leadId = await lead(admin, 'Convert Later');
      const person = await create(admin, { ownerType: 'LEAD', ownerId: leadId, name: 'Stays' });
      const converted = await admin.browser.post(
        `${LEADS}/${leadId}/convert`,
        customerInput('CVLATER', { contactPersons: [] }),
      );
      expect(converted.statusCode, converted.body).toBe(200);

      const refused = await admin.browser.post(BASE, {
        ownerType: 'LEAD',
        ownerId: leadId,
        name: 'Too late',
      });
      expect(refused.statusCode).toBe(400);
      expect(fieldsOf(refused)).toEqual([
        {
          path: 'ownerId',
          code: 'reference_inactive',
          message:
            'Lead Convert Later is for a customer (converted or chosen on the lead). Choose the customer instead.',
        },
      ]);

      // The person was not listed on conversion, so it stayed on the lead and can still be edited.
      const kept = await patch(admin, person.id, {
        ownerType: 'LEAD',
        ownerId: leadId,
        name: 'Stays Renamed',
      });
      expect(kept.statusCode, kept.body).toBe(200);
    });

    it('refuses an unknown lead (field error)', async () => {
      const unknown = await admin.browser.post(BASE, {
        ownerType: 'LEAD',
        ownerId: UNKNOWN_ID,
        name: 'A',
      });
      expect(unknown.statusCode).toBe(400);
      expect(fieldsOf(unknown)).toEqual([
        {
          path: 'ownerId',
          code: 'reference_not_found',
          message: 'Lead not found. Choose one from the list.',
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
      expect(fieldsOf(moved).map((f) => f.path)).toEqual(['ownerId']);
    });
  });

  describe('primary contact person', () => {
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

    it('one primary per supplier: a new primary clears the old one', async () => {
      const owner = await supplier(admin, 'SPRIM', 'Supplier Primary');
      const first = await create(admin, {
        ownerType: 'SUPPLIER',
        ownerId: owner,
        name: 'S First',
        isPrimary: true,
      });
      const second = await create(admin, {
        ownerType: 'SUPPLIER',
        ownerId: owner,
        name: 'S Second',
        isPrimary: true,
      });
      expect(second.isPrimary).toBe(true);
      expect((await get(admin, first.id)).isPrimary).toBe(false);
      const rows = await tdb.db
        .select()
        .from(contacts)
        .where(and(eq(contacts.supplierId, owner), eq(contacts.isPrimary, true)));
      expect(rows.map((row) => row.id)).toEqual([second.id]);
    });

    it('a customer and a supplier each keep their own primary', async () => {
      const c = await customer(admin, 'PRIMCS', 'Primary Cust');
      const s = await supplier(admin, 'PRIMSS', 'Primary Supp');
      const ofC = await create(admin, {
        ownerType: 'CUSTOMER',
        ownerId: c,
        name: 'Of C',
        isPrimary: true,
      });
      const ofS = await create(admin, {
        ownerType: 'SUPPLIER',
        ownerId: s,
        name: 'Of S',
        isPrimary: true,
      });
      expect((await get(admin, ofC.id)).isPrimary).toBe(true);
      expect((await get(admin, ofS.id)).isPrimary).toBe(true);
    });

    it('a lead’s person can never be primary (create and update)', async () => {
      const leadId = await lead(admin, 'Primary Lead');
      const refused = await admin.browser.post(BASE, {
        ownerType: 'LEAD',
        ownerId: leadId,
        name: 'Wants Primary',
        isPrimary: true,
      });
      expect(refused.statusCode).toBe(400);
      expect(fieldsOf(refused)).toEqual([
        {
          path: 'isPrimary',
          code: 'lead_primary',
          message:
            'A lead’s contact person can’t be primary: the lead’s own person is its main one.',
        },
      ]);

      const person = await create(admin, { ownerType: 'LEAD', ownerId: leadId, name: 'Plain' });
      const edit = await patch(admin, person.id, {
        ownerType: 'LEAD',
        ownerId: leadId,
        name: 'Plain',
        isPrimary: true,
      });
      expect(edit.statusCode).toBe(400);
      expect(fieldsOf(edit).map((f) => [f.path, f.code])).toEqual([['isPrimary', 'lead_primary']]);

      // A customer's primary moved to a lead must drop the flag first.
      const owner = await customer(admin, 'PRIML', 'Primary To Lead');
      const primary = await create(admin, {
        ownerType: 'CUSTOMER',
        ownerId: owner,
        name: 'Was Primary',
        isPrimary: true,
      });
      const toLead = await patch(admin, primary.id, {
        ownerType: 'LEAD',
        ownerId: leadId,
        name: 'Was Primary',
        isPrimary: true,
      });
      expect(fieldsOf(toLead).map((f) => f.path)).toEqual(['isPrimary']);
      expect((await get(admin, primary.id)).owner.type).toBe('CUSTOMER');
    });

    it('moving a customer’s primary to another customer as primary clears that one’s', async () => {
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
      const moved = await patch(admin, ofA.id, {
        ownerType: 'CUSTOMER',
        ownerId: b,
        name: 'Of A',
        isPrimary: true,
      });
      expect(moved.statusCode, moved.body).toBe(200);
      expect((await get(admin, ofB.id)).isPrimary).toBe(false);
      const ofAList = await list(admin, `ownerType=CUSTOMER&ownerId=${a}&status=all`);
      expect(ofAList.items.filter((c) => c.isPrimary)).toEqual([]);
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
            ownerType: 'CUSTOMER',
            ownerId: owner,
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

    it('concurrent primary saves for one supplier leave exactly one primary', async () => {
      const owner = await supplier(admin, 'SPRIMC', 'Supplier Racers');
      const responses = await Promise.all(
        [1, 2, 3, 4].map((n) =>
          admin.browser.post(BASE, {
            ownerType: 'SUPPLIER',
            ownerId: owner,
            name: `S Racer ${String(n)}`,
            isPrimary: true,
          }),
        ),
      );
      for (const response of responses) expect(response.statusCode, response.body).toBe(201);
      const rows = await tdb.db
        .select()
        .from(contacts)
        .where(and(eq(contacts.supplierId, owner), eq(contacts.isPrimary, true)));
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

      expect((await list(admin, 'q=zzgone')).items).toEqual([]);
      const inactive = await list(admin, 'q=zzgone&status=inactive');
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

  describe('list, options and export (customers)', () => {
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

    it('pages with a stable order and a full total; filters by owner', async () => {
      const first = await list(lister, 'pageSize=5');
      expect(first).toMatchObject({ total: 13, page: 1, pageSize: 5 });
      expect(first.items[0]?.name).toBe('Anita Shah');
      const seen = new Set<string>();
      for (let page = 1; page <= 3; page += 1) {
        const next = await list(lister, `pageSize=5&page=${String(page)}`);
        for (const item of next.items) seen.add(item.id);
      }
      expect(seen.size).toBe(13);

      const ofSouth = await list(lister, `ownerType=CUSTOMER&ownerId=${south}`);
      expect(ofSouth.total).toBe(1);
      expect(ofSouth.items[0]?.owner).toEqual({
        type: 'CUSTOMER',
        id: south,
        code: 'SOUTH',
        name: 'Southern Steel',
      });
      expect((await lister.browser.get(`${BASE}?ownerId=bad`)).statusCode).toBe(400);
      expect((await lister.browser.get(`${BASE}?ownerType=PARTNER`)).statusCode).toBe(400);
      expect((await lister.browser.get(`${BASE}?sort=email`)).statusCode).toBe(400);
      // The former names are gone from the contract.
      expect((await lister.browser.get(`${BASE}?sort=customer`)).statusCode).toBe(400);
    });

    it('searches name, mobile, email and owner name; totals match; wildcards are literal', async () => {
      const search = (q: string) => list(lister, `q=${encodeURIComponent(q)}`);
      expect((await search('anita')).items.map((c) => c.name)).toEqual(['Anita Shah']);
      expect((await search('91234')).items.map((c) => c.name)).toEqual(['Anita Shah']);
      expect((await search('south.in')).items.map((c) => c.name)).toEqual(['Anita Shah']);
      const byOwner = await search('northern');
      expect(byOwner.total).toBe(12);
      expect(byOwner.items).toHaveLength(12);
      expect((await search('%')).total).toBe(0);
    });

    it('sorts by owner name (then id), both directions', async () => {
      const asc = await list(lister, 'sort=owner&pageSize=200');
      expect(asc.items[0]?.owner.code).toBe('NORTH');
      expect(asc.items.at(-1)?.owner.code).toBe('SOUTH');
      const desc = await list(lister, 'sort=owner&dir=desc&pageSize=200');
      expect(desc.items[0]?.owner.code).toBe('SOUTH');
    });

    it('options search active contacts, also by owner name', async () => {
      const options = optionsResponseSchema.parse(
        (await lister.browser.get(`${BASE}/options?q=southern`)).json(),
      );
      expect(options).toEqual({
        items: [expect.objectContaining({ name: 'Anita Shah', code: null, isActive: true })],
        truncated: false,
      });
    });

    it('exports every page of the filters as Excel (formula-looking text kept as text), audited', async () => {
      const response = await lister.browser.get(`${BASE}/export?sort=owner&dir=desc`);
      expect(response.statusCode).toBe(200);
      expect(response.headers['content-type']).toMatch(/spreadsheetml\.sheet/);
      expect(response.headers['content-disposition']).toMatch(
        /attachment; filename="contacts-\d{4}-\d{2}-\d{2}\.xlsx"/,
      );
      const rows = await readXlsxRows(response.rawPayload);
      expect(rows[0]).toEqual([
        'Name',
        'Designation',
        'Belongs to',
        'Owner code',
        'Owner',
        'Mobile',
        'Email',
        'Primary',
        'Status',
      ]);
      expect(rows).toHaveLength(1 + 13);
      // '=Boss' is stored as a plain text cell, never a formula, so no `'` prefix is needed.
      expect(rows[1]).toEqual([
        'Anita Shah',
        '=Boss',
        'Customer',
        'SOUTH',
        'Southern Steel',
        '9123456780',
        'anita@south.in',
        'Yes',
        'Active',
      ]);
      const filtered = await lister.browser.get(
        `${BASE}/export?ownerType=CUSTOMER&ownerId=${south}`,
      );
      expect(await readXlsxRows(filtered.rawPayload)).toHaveLength(2);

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
        filters: {
          q: null,
          status: 'active',
          ownerType: null,
          ownerId: null,
          sort: 'owner',
          dir: 'desc',
        },
      });
      expect(exported).toContainEqual({
        rows: 1,
        filters: {
          q: null,
          status: 'active',
          ownerType: 'CUSTOMER',
          ownerId: south,
          sort: null,
          dir: 'asc',
        },
      });
    });
  });

  describe('list and export across owner types', () => {
    let mixed: SignedInUser;
    let banyan: string;
    let metal: string;
    let zoya: string;
    let ofBanyan: Contact;
    let ofMetal: Contact;
    let ofZoya: Contact;

    beforeAll(async () => {
      mixed = await signUpAdmin(app, 'Contact Owners Co');
      banyan = await customer(mixed, 'BANYAN', 'Banyan Foods');
      metal = await supplier(mixed, 'METAL', 'Metal Mart');
      zoya = await lead(mixed, 'Zoya Khan');
      ofBanyan = await create(mixed, { ownerType: 'CUSTOMER', ownerId: banyan, name: 'Cust P' });
      ofMetal = await create(mixed, {
        ownerType: 'SUPPLIER',
        ownerId: metal,
        name: 'Supp P',
        isPrimary: true,
      });
      ofZoya = await create(mixed, {
        ownerType: 'LEAD',
        ownerId: zoya,
        name: 'Lead P',
        mobile: '9000000001',
      });
    }, DB_HOOK_TIMEOUT_MS);

    it('filters by owner type, by type + id, and by an id alone', async () => {
      const ids = async (query: string) => (await list(mixed, query)).items.map((c) => c.id);
      expect(await ids('ownerType=SUPPLIER')).toEqual([ofMetal.id]);
      expect(await ids('ownerType=LEAD')).toEqual([ofZoya.id]);
      expect(await ids('ownerType=CUSTOMER')).toEqual([ofBanyan.id]);
      expect(await ids(`ownerType=LEAD&ownerId=${zoya}`)).toEqual([ofZoya.id]);
      expect(await ids(`ownerId=${metal}`)).toEqual([ofMetal.id]);
      // The id of a supplier under the Customer type matches nothing.
      expect(await ids(`ownerType=CUSTOMER&ownerId=${metal}`)).toEqual([]);
    });

    it('searches by a supplier’s name and by a lead’s person name', async () => {
      const search = async (q: string) =>
        (await list(mixed, `q=${encodeURIComponent(q)}`)).items.map((c) => c.name);
      expect(await search('metal')).toEqual(['Supp P']);
      expect(await search('zoya')).toEqual(['Lead P']);
      expect(await search('banyan')).toEqual(['Cust P']);
    });

    it('sorts by the owner’s name across the three types', async () => {
      const asc = await list(mixed, 'sort=owner');
      expect(asc.items.map((c) => c.owner.name)).toEqual([
        'Banyan Foods',
        'Metal Mart',
        'Zoya Khan',
      ]);
      const desc = await list(mixed, 'sort=owner&dir=desc');
      expect(desc.items.map((c) => c.owner.type)).toEqual(['LEAD', 'SUPPLIER', 'CUSTOMER']);
    });

    it('exports “Belongs to” per type, a lead with no owner code', async () => {
      const response = await mixed.browser.get(`${BASE}/export?sort=owner`);
      expect(response.statusCode).toBe(200);
      const rows = await readXlsxRows(response.rawPayload);
      expect(rows.map((row) => row.join(','))).toEqual([
        'Name,Designation,Belongs to,Owner code,Owner,Mobile,Email,Primary,Status',
        'Cust P,,Customer,BANYAN,Banyan Foods,,,No,Active',
        'Supp P,,Supplier,METAL,Metal Mart,,,Yes,Active',
        'Lead P,,Lead,,Zoya Khan,9000000001,,No,Active',
      ]);
      const ofLead = await mixed.browser.get(`${BASE}/export?ownerType=LEAD`);
      expect(await readXlsxRows(ofLead.rawPayload)).toHaveLength(2);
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
      const filtered = await list(b, `status=all&ownerType=CUSTOMER&ownerId=${acme}`);
      expect(filtered.total).toBe(0);
      const byId = await list(b, `status=all&ownerId=${acme}`);
      expect(byId.total).toBe(0);
      const everyone = await list(b, 'status=all&pageSize=200');
      expect(everyone.items.map((c) => c.name)).not.toContain('Secret Person');
      const exported = await b.browser.get(`${BASE}/export?status=all`);
      expect((await readXlsxRows(exported.rawPayload)).flat()).not.toContain('Secret Person');
      // Unchanged in A.
      expect((await get(admin, a.id)).name).toBe('Secret Person');
    });

    it('another company’s customer, supplier or lead can never be chosen as the owner', async () => {
      const a = admin;
      const aSupplier = await supplier(a, 'ASUPX', 'A Supplier X');
      const aLead = await lead(a, 'A Lead X');
      const b = await signUpAdmin(app, 'Owner Thief Co');
      const bCustomer = await customer(b, 'BOWN', 'B Own');

      for (const [ownerType, ownerId] of [
        ['CUSTOMER', acme],
        ['SUPPLIER', aSupplier],
        ['LEAD', aLead],
      ] as const) {
        const refused = await b.browser.post(BASE, { ownerType, ownerId, name: 'Hijack' });
        expect(refused.statusCode, `${ownerType} ${refused.body}`).toBe(400);
        expect(fieldsOf(refused)).toEqual([
          expect.objectContaining({ path: 'ownerId', code: 'reference_not_found' }),
        ]);
        expect(refused.body).not.toContain('Acme Traders');
      }

      // Moving B's own person to A's customer is refused the same way.
      const own = await create(b, { ownerType: 'CUSTOMER', ownerId: bCustomer, name: 'Own' });
      const moved = await patch(b, own.id, { ownerType: 'CUSTOMER', ownerId: acme, name: 'Own' });
      expect(moved.statusCode).toBe(400);
      expect(fieldsOf(moved).map((f) => f.path)).toEqual(['ownerId']);

      const rows = await tdb.db.select().from(contacts).where(eq(contacts.name, 'Hijack'));
      expect(rows).toEqual([]);
    });

    it('the same person name may exist in both companies', async () => {
      const b = await signUpAdmin(app, 'Twin Contacts Co');
      const bCustomer = await customer(b, 'ACME', 'Acme Traders');
      const inA = await create(admin, { ownerType: 'CUSTOMER', ownerId: acme, name: 'Twin' });
      const inB = await create(b, { ownerType: 'CUSTOMER', ownerId: bCustomer, name: 'Twin' });
      expect(inA.id).not.toBe(inB.id);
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
      expect(
        (await staff.browser.post(BASE, { ownerType: 'CUSTOMER', ownerId: acme, name: 'X' }))
          .statusCode,
      ).toBe(403);
      expect(
        (await patch(staff, target.id, { ownerType: 'CUSTOMER', ownerId: acme, name: 'X' }))
          .statusCode,
      ).toBe(403);
      expect((await staff.browser.post(`${BASE}/${target.id}/deactivate`)).statusCode).toBe(403);
      expect((await staff.browser.post(`${BASE}/${target.id}/activate`)).statusCode).toBe(403);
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
