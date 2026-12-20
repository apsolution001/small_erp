/**
 * Contact persons typed ONCE, inside their owner's own form (owner decision 2026-12-20): the
 * customer, supplier and lead APIs save the FULL list in the owner's transaction
 * (`contact-persons.ts`). Covers add / edit / drop (deactivated, never deleted), primary first and
 * the one-primary rule (a switch in one save), unknown / other-owner / other-company ids refused
 * with nothing saved, people-only saves, no-change saves, the audit rows, a lead's people (never
 * primary) and "Convert to customer" MOVING the lead's people in one transaction.
 */
import {
  contactListResponseSchema,
  contactSchema,
  convertLeadResponseSchema,
  customerDetailSchema,
  customerListResponseSchema,
  leadDetailSchema,
  supplierDetailSchema,
  supplierListResponseSchema,
  type ContactPerson,
  type CustomerDetail,
  type CustomerInput,
  type LeadDetail,
  type LeadInput,
  type SupplierDetail,
  type SupplierInput,
} from '@erp/shared';
import { and, eq } from 'drizzle-orm';
import type { FastifyInstance, LightMyRequestResponse } from 'fastify';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { auditLog, contacts, customers, leads } from '../../../db/schema/index.js';
import {
  acquireTestDatabase,
  DB_HOOK_TIMEOUT_MS,
  testDatabaseUrl,
  type TestDatabase,
} from '../../../db/testing/test-database.js';
import { buildTestApp } from '../../../core/testing.js';
import { signUpAdmin, type SignedInUser } from '../../settings/users/test-support.js';
import { customerInput, fieldsOf } from '../lead/test-support.js';
import { leadInput, supplierInput } from './test-support.js';

const CUSTOMERS = '/api/masters/customers';
const SUPPLIERS = '/api/masters/suppliers';
const LEADS = '/api/crm/leads';
const CONTACTS = '/api/crm/contacts';
const UNKNOWN_ID = '00000000-0000-4000-8000-000000000000';
const PERSON_NOT_FOUND = 'This person was not found. Reload the page.';

/**
 * A saved person as a form line again (id kept → the same person is updated). Empty optional
 * fields travel as `''`, as the forms send them (the contract reads `''` as none).
 */
function line(person: ContactPerson, overrides: Partial<ContactPerson> = {}) {
  const { id, name, designation, mobile, email, isPrimary } = { ...person, ...overrides };
  return {
    id,
    name,
    designation: designation ?? '',
    mobile: mobile ?? '',
    email: email ?? '',
    isPrimary,
  };
}

function byName(people: readonly ContactPerson[], name: string): ContactPerson {
  const person = people.find((p) => p.name === name);
  if (person === undefined) throw new Error(`No person named ${name}`);
  return person;
}

describe.skipIf(testDatabaseUrl() === null)(
  'Contact persons in their owner’s form (needs the test database)',
  () => {
    let tdb: TestDatabase;
    let app: FastifyInstance;
    let admin: SignedInUser;

    beforeAll(async () => {
      tdb = await acquireTestDatabase();
      app = await buildTestApp({ deps: { db: tdb.handle } });
      admin = await signUpAdmin(app, 'People Co');
    }, DB_HOOK_TIMEOUT_MS);

    afterAll(async () => {
      await app.close();
      await tdb.release();
    });

    // ---------- helpers ----------

    async function createCustomer(
      as: SignedInUser,
      code: string,
      overrides: Partial<CustomerInput> = {},
    ): Promise<CustomerDetail> {
      const response = await as.browser.post(CUSTOMERS, customerInput(code, overrides));
      expect(response.statusCode, response.body).toBe(201);
      return customerDetailSchema.parse(response.json());
    }

    function patchCustomer(as: SignedInUser, id: string, body: CustomerInput) {
      return as.browser.request({ method: 'PATCH', url: `${CUSTOMERS}/${id}`, payload: body });
    }

    async function updateCustomer(
      as: SignedInUser,
      id: string,
      body: CustomerInput,
    ): Promise<CustomerDetail> {
      const response = await patchCustomer(as, id, body);
      expect(response.statusCode, response.body).toBe(200);
      return customerDetailSchema.parse(response.json());
    }

    async function getCustomer(as: SignedInUser, id: string): Promise<CustomerDetail> {
      const response = await as.browser.get(`${CUSTOMERS}/${id}`);
      expect(response.statusCode, response.body).toBe(200);
      return customerDetailSchema.parse(response.json());
    }

    async function createSupplier(
      as: SignedInUser,
      code: string,
      overrides: Partial<SupplierInput> = {},
    ): Promise<SupplierDetail> {
      const response = await as.browser.post(SUPPLIERS, supplierInput(code, overrides));
      expect(response.statusCode, response.body).toBe(201);
      return supplierDetailSchema.parse(response.json());
    }

    function patchSupplier(as: SignedInUser, id: string, body: SupplierInput) {
      return as.browser.request({ method: 'PATCH', url: `${SUPPLIERS}/${id}`, payload: body });
    }

    async function getSupplier(as: SignedInUser, id: string): Promise<SupplierDetail> {
      const response = await as.browser.get(`${SUPPLIERS}/${id}`);
      expect(response.statusCode, response.body).toBe(200);
      return supplierDetailSchema.parse(response.json());
    }

    async function createLead(
      as: SignedInUser,
      personName: string,
      overrides: Partial<LeadInput> = {},
    ): Promise<LeadDetail> {
      const response = await as.browser.post(LEADS, leadInput(personName, overrides));
      expect(response.statusCode, response.body).toBe(201);
      return leadDetailSchema.parse(response.json());
    }

    function patchLead(as: SignedInUser, id: string, body: LeadInput) {
      return as.browser.request({ method: 'PATCH', url: `${LEADS}/${id}`, payload: body });
    }

    async function getLead(as: SignedInUser, id: string): Promise<LeadDetail> {
      const response = await as.browser.get(`${LEADS}/${id}`);
      expect(response.statusCode, response.body).toBe(200);
      return leadDetailSchema.parse(response.json());
    }

    function convert(as: SignedInUser, leadId: string, body: CustomerInput) {
      return as.browser.post(`${LEADS}/${leadId}/convert`, body);
    }

    async function contactRow(id: string) {
      const [row] = await tdb.db.select().from(contacts).where(eq(contacts.id, id));
      if (!row) throw new Error(`Contact ${id} missing`);
      return row;
    }

    function auditsOf(action: string, entityId: string) {
      return tdb.db
        .select()
        .from(auditLog)
        .where(and(eq(auditLog.action, action), eq(auditLog.entityId, entityId)));
    }

    /** Every `crm.contact.*` audit row of the company (to prove a save wrote none). */
    async function contactAuditCount(as: SignedInUser): Promise<number> {
      const rows = await tdb.db
        .select({ id: auditLog.id })
        .from(auditLog)
        .where(
          and(eq(auditLog.companyId, as.session.company.id), eq(auditLog.entityType, 'contact')),
        );
      return rows.length;
    }

    function expectPersonFieldError(
      response: LightMyRequestResponse,
      path: string,
      code = 'reference_not_found',
    ): void {
      expect(response.statusCode, response.body).toBe(400);
      expect(fieldsOf(response)).toEqual([expect.objectContaining({ path, code })]);
    }

    // ---------- customer ----------

    describe('customer', () => {
      it('creates with two people: primary first, primaryContact on the list row, audited', async () => {
        const created = await createCustomer(admin, 'CP-1', {
          name: 'People One',
          contactPersons: [
            { name: ' Bina Rao ', designation: 'Accounts', mobile: '+91 98765 43210' },
            { name: 'Zara Khan', email: ' Zara@One.IN ', isPrimary: true },
          ],
        });
        expect(created.primaryContact).toBe('Zara Khan');
        expect(created.contactPersons.map((p) => [p.name, p.isPrimary])).toEqual([
          ['Zara Khan', true],
          ['Bina Rao', false],
        ]);
        expect(byName(created.contactPersons, 'Bina Rao')).toMatchObject({
          designation: 'Accounts',
          mobile: '9876543210',
          email: null,
        });
        expect(byName(created.contactPersons, 'Zara Khan').email).toBe('zara@one.in');
        expect(await getCustomer(admin, created.id)).toEqual(created);

        const listed = customerListResponseSchema.parse(
          (await admin.browser.get(`${CUSTOMERS}?q=CP-1`)).json(),
        );
        expect(listed.items.map((c) => [c.code, c.primaryContact])).toEqual([
          ['CP-1', 'Zara Khan'],
        ]);

        for (const person of created.contactPersons) {
          const row = await contactRow(person.id);
          expect(row).toMatchObject({
            companyId: admin.session.company.id,
            customerId: created.id,
            supplierId: null,
            leadId: null,
            isActive: true,
            createdBy: admin.session.user.id,
          });
          const [audit] = await auditsOf('crm.contact.create', person.id);
          expect(audit).toMatchObject({
            userId: admin.session.user.id,
            companyId: admin.session.company.id,
            entityType: 'contact',
            changes: { customerId: { to: created.id }, name: { to: person.name } },
          });
        }
        expect(await auditsOf('masters.customer.create', created.id)).toHaveLength(1);
      });

      it('the people appear on CRM → Contact persons, filtered by their customer', async () => {
        const created = await createCustomer(admin, 'CP-LIST', {
          contactPersons: [{ name: 'Listed Person', isPrimary: true }],
        });
        const response = await admin.browser.get(
          `${CONTACTS}?ownerType=CUSTOMER&ownerId=${created.id}`,
        );
        expect(response.statusCode, response.body).toBe(200);
        const body = contactListResponseSchema.parse(response.json());
        expect(body.items.map((item) => item.name)).toEqual(['Listed Person']);
      });

      it('update: edits one, adds one and drops one (deactivated, not deleted), audited', async () => {
        const created = await createCustomer(admin, 'CP-2', {
          contactPersons: [{ name: 'Keep Me', isPrimary: true }, { name: 'Drop Me' }],
        });
        const keep = byName(created.contactPersons, 'Keep Me');
        const drop = byName(created.contactPersons, 'Drop Me');

        const updated = await updateCustomer(
          admin,
          created.id,
          customerInput('CP-2', {
            contactPersons: [
              line(keep, { designation: 'Owner' }),
              { name: 'New Person', mobile: '9123456780' },
            ],
          }),
        );
        expect(updated.contactPersons.map((p) => p.name)).toEqual(['Keep Me', 'New Person']);
        expect(byName(updated.contactPersons, 'Keep Me')).toMatchObject({
          id: keep.id,
          designation: 'Owner',
          isPrimary: true,
        });
        const added = byName(updated.contactPersons, 'New Person');

        // Dropped: still in the table, inactive, and listed on CRM → Contact persons as inactive.
        expect(await contactRow(drop.id)).toMatchObject({ isActive: false, isPrimary: false });
        const dropped = contactSchema.parse(
          (await admin.browser.get(`${CONTACTS}/${drop.id}`)).json(),
        );
        expect(dropped.isActive).toBe(false);

        const [edited] = await auditsOf('crm.contact.update', keep.id);
        expect(edited?.changes).toEqual({ designation: { from: null, to: 'Owner' } });
        expect(await auditsOf('crm.contact.create', added.id)).toHaveLength(1);
        const [deactivated] = await auditsOf('crm.contact.deactivate', drop.id);
        expect(deactivated?.changes).toEqual({ isActive: { from: true, to: false } });
        // Only the people changed: the customer row itself was not written.
        expect(await auditsOf('masters.customer.update', created.id)).toEqual([]);
      });

      it('dropping the primary person clears primaryContact', async () => {
        const created = await createCustomer(admin, 'CP-3', {
          contactPersons: [{ name: 'Only Primary', isPrimary: true }],
        });
        const [only] = created.contactPersons;
        if (!only) throw new Error('no person');
        const updated = await updateCustomer(
          admin,
          created.id,
          customerInput('CP-3', { contactPersons: [] }),
        );
        expect(updated.contactPersons).toEqual([]);
        expect(updated.primaryContact).toBeNull();
        expect(await contactRow(only.id)).toMatchObject({ isActive: false, isPrimary: false });
        const [audit] = await auditsOf('crm.contact.deactivate', only.id);
        expect(audit?.changes).toEqual({
          isActive: { from: true, to: false },
          isPrimary: { from: true, to: false },
        });
      });

      it('switches the primary between two people in one save (no unique-index clash)', async () => {
        const created = await createCustomer(admin, 'CP-4', {
          contactPersons: [{ name: 'Was Primary', isPrimary: true }, { name: 'Becomes Primary' }],
        });
        const was = byName(created.contactPersons, 'Was Primary');
        const becomes = byName(created.contactPersons, 'Becomes Primary');

        // The new primary is listed FIRST, so the save must still clear the old one before it.
        const updated = await updateCustomer(
          admin,
          created.id,
          customerInput('CP-4', {
            contactPersons: [line(becomes, { isPrimary: true }), line(was, { isPrimary: false })],
          }),
        );
        expect(updated.primaryContact).toBe('Becomes Primary');
        expect(updated.contactPersons.map((p) => [p.name, p.isPrimary])).toEqual([
          ['Becomes Primary', true],
          ['Was Primary', false],
        ]);
        const [cleared] = await auditsOf('crm.contact.update', was.id);
        expect(cleared?.changes).toEqual({ isPrimary: { from: true, to: false } });
        const [made] = await auditsOf('crm.contact.update', becomes.id);
        expect(made?.changes).toEqual({ isPrimary: { from: false, to: true } });

        const primaries = await tdb.db
          .select()
          .from(contacts)
          .where(and(eq(contacts.customerId, created.id), eq(contacts.isPrimary, true)));
        expect(primaries.map((row) => row.id)).toEqual([becomes.id]);
      });

      it('two primaries are refused on the second one, and nothing is saved', async () => {
        const response = await admin.browser.post(
          CUSTOMERS,
          customerInput('CP-5', {
            contactPersons: [
              { name: 'First', isPrimary: true },
              { name: 'Second', isPrimary: true },
            ],
          }),
        );
        expect(response.statusCode).toBe(400);
        expect(fieldsOf(response)).toEqual([
          expect.objectContaining({
            path: 'contactPersons.1.isPrimary',
            message: 'Only one primary contact person. Turn this one off.',
          }),
        ]);
        const saved = await tdb.db
          .select()
          .from(customers)
          .where(
            and(eq(customers.companyId, admin.session.company.id), eq(customers.code, 'CP-5')),
          );
        expect(saved).toEqual([]);
      });

      it('the same id twice is refused on the second line', async () => {
        const created = await createCustomer(admin, 'CP-6', {
          contactPersons: [{ name: 'Twice' }],
        });
        const [twice] = created.contactPersons;
        if (!twice) throw new Error('no person');
        const response = await patchCustomer(
          admin,
          created.id,
          customerInput('CP-6', { contactPersons: [line(twice), line(twice)] }),
        );
        expect(response.statusCode).toBe(400);
        expect(fieldsOf(response).map((f) => f.path)).toEqual(['contactPersons.1.name']);
      });

      it('an unknown id, another customer’s person or a lead’s person is refused on that line; the whole save rolls back', async () => {
        const created = await createCustomer(admin, 'CP-7', {
          name: 'Before Name',
          contactPersons: [{ name: 'Mine' }],
        });
        const [mine] = created.contactPersons;
        if (!mine) throw new Error('no person');
        const other = await createCustomer(admin, 'CP-7B', {
          contactPersons: [{ name: 'Not Yours' }],
        });
        const [notYours] = other.contactPersons;
        if (!notYours) throw new Error('no person');
        const leadOwner = await createLead(admin, 'Lead Owner', {
          contactPersons: [{ name: 'Lead Person' }],
        });
        const [leadPerson] = leadOwner.contactPersons;
        if (!leadPerson) throw new Error('no person');

        const before = await contactAuditCount(admin);
        for (const stranger of [UNKNOWN_ID, notYours.id, leadPerson.id]) {
          const response = await patchCustomer(
            admin,
            created.id,
            customerInput('CP-7', {
              name: 'After Name',
              contactPersons: [
                line(mine, { name: 'Mine Renamed' }),
                { ...line(mine), id: stranger },
              ],
            }),
          );
          expectPersonFieldError(response, 'contactPersons.1.name');
          expect(fieldsOf(response)[0]?.message).toBe(PERSON_NOT_FOUND);
        }

        // Nothing of the refused saves stayed: customer name, its person, the other owners' people.
        const after = await getCustomer(admin, created.id);
        expect(after.name).toBe('Before Name');
        expect(after.contactPersons.map((p) => p.name)).toEqual(['Mine']);
        expect(await contactRow(notYours.id)).toMatchObject({
          customerId: other.id,
          isActive: true,
        });
        expect(await contactRow(leadPerson.id)).toMatchObject({
          leadId: leadOwner.id,
          customerId: null,
          isActive: true,
        });
        expect(await contactAuditCount(admin)).toBe(before);
        expect(await auditsOf('masters.customer.update', created.id)).toEqual([]);
      });

      it('another company’s person id is refused and that person is never touched', async () => {
        const stranger = await signUpAdmin(app, 'People Stranger Co');
        const theirs = await createCustomer(stranger, 'THEIRS', {
          contactPersons: [{ name: 'Their Person', isPrimary: true }],
        });
        const [theirPerson] = theirs.contactPersons;
        if (!theirPerson) throw new Error('no person');

        const mine = await createCustomer(admin, 'CP-8');
        const response = await patchCustomer(
          admin,
          mine.id,
          customerInput('CP-8', {
            contactPersons: [{ ...line(theirPerson), name: 'Stolen' }],
          }),
        );
        expectPersonFieldError(response, 'contactPersons.0.name');
        expect(response.body).not.toContain('Their Person');
        expect(await contactRow(theirPerson.id)).toMatchObject({
          companyId: stranger.session.company.id,
          customerId: theirs.id,
          name: 'Their Person',
          isPrimary: true,
          isActive: true,
        });
        // Their customer still lists them; ours has nobody.
        expect((await getCustomer(stranger, theirs.id)).contactPersons).toHaveLength(1);
        expect((await getCustomer(admin, mine.id)).contactPersons).toEqual([]);
        // And on create too.
        const onCreate = await admin.browser.post(
          CUSTOMERS,
          customerInput('CP-8B', { contactPersons: [line(theirPerson)] }),
        );
        expectPersonFieldError(onCreate, 'contactPersons.0.name');
      });

      it('a save with only people changes still saves them; a save with no change writes nothing', async () => {
        const created = await createCustomer(admin, 'CP-9', {
          contactPersons: [{ name: 'Steady', isPrimary: true }],
        });
        const [steady] = created.contactPersons;
        if (!steady) throw new Error('no person');

        const peopleOnly = await updateCustomer(
          admin,
          created.id,
          customerInput('CP-9', { contactPersons: [line(steady), { name: 'Joined' }] }),
        );
        expect(peopleOnly.contactPersons.map((p) => p.name)).toEqual(['Steady', 'Joined']);
        expect(await auditsOf('masters.customer.update', created.id)).toEqual([]);

        const before = await contactAuditCount(admin);
        const same = customerInput('CP-9', {
          contactPersons: peopleOnly.contactPersons.map((p) => line(p)),
        });
        const unchanged = await updateCustomer(admin, created.id, same);
        expect(unchanged.contactPersons).toEqual(peopleOnly.contactPersons);
        expect(await contactAuditCount(admin)).toBe(before);
        expect(await auditsOf('masters.customer.update', created.id)).toEqual([]);
      });

      it('a person deactivated on CRM → Contact persons leaves the customer’s list', async () => {
        const created = await createCustomer(admin, 'CP-10', {
          contactPersons: [{ name: 'Leaves', isPrimary: true }, { name: 'Remains' }],
        });
        const leaves = byName(created.contactPersons, 'Leaves');
        expect((await admin.browser.post(`${CONTACTS}/${leaves.id}/deactivate`)).statusCode).toBe(
          200,
        );
        const after = await getCustomer(admin, created.id);
        expect(after.contactPersons.map((p) => p.name)).toEqual(['Remains']);
        expect(after.primaryContact).toBeNull();
      });

      it('another company cannot read a customer’s people', async () => {
        const created = await createCustomer(admin, 'CP-11', {
          contactPersons: [{ name: 'Private Person' }],
        });
        const b = await signUpAdmin(app, 'People Intruder Co');
        const response = await b.browser.get(`${CUSTOMERS}/${created.id}`);
        expect(response.statusCode).toBe(404);
        expect(response.body).not.toContain('Private Person');
      });
    });

    // ---------- supplier ----------

    describe('supplier', () => {
      it('creates with people (primary first) and shows primaryContact on the list row', async () => {
        const created = await createSupplier(admin, 'SP-1', {
          name: 'People Supplier',
          contactPersons: [{ name: 'Anil' }, { name: 'Mohan', isPrimary: true }],
        });
        expect(created.primaryContact).toBe('Mohan');
        expect(created.contactPersons.map((p) => [p.name, p.isPrimary])).toEqual([
          ['Mohan', true],
          ['Anil', false],
        ]);
        expect(await getSupplier(admin, created.id)).toEqual(created);
        for (const person of created.contactPersons) {
          expect(await contactRow(person.id)).toMatchObject({
            supplierId: created.id,
            customerId: null,
            leadId: null,
          });
          expect(await auditsOf('crm.contact.create', person.id)).toHaveLength(1);
        }
        const listed = supplierListResponseSchema.parse(
          (await admin.browser.get(`${SUPPLIERS}?q=SP-1`)).json(),
        );
        expect(listed.items.map((s) => s.primaryContact)).toEqual(['Mohan']);
      });

      it('update: switch primary, add one, drop one (deactivated); people-only, so no supplier update', async () => {
        const created = await createSupplier(admin, 'SP-2', {
          contactPersons: [{ name: 'Old Primary', isPrimary: true }, { name: 'Goes' }],
        });
        const oldPrimary = byName(created.contactPersons, 'Old Primary');
        const goes = byName(created.contactPersons, 'Goes');

        const response = await patchSupplier(
          admin,
          created.id,
          supplierInput('SP-2', {
            contactPersons: [
              { name: 'New Primary', isPrimary: true },
              line(oldPrimary, { isPrimary: false }),
            ],
          }),
        );
        expect(response.statusCode, response.body).toBe(200);
        const updated = supplierDetailSchema.parse(response.json());
        expect(updated.primaryContact).toBe('New Primary');
        expect(updated.contactPersons.map((p) => [p.name, p.isPrimary])).toEqual([
          ['New Primary', true],
          ['Old Primary', false],
        ]);
        expect(await contactRow(goes.id)).toMatchObject({ isActive: false });
        expect(await auditsOf('crm.contact.deactivate', goes.id)).toHaveLength(1);
        const [cleared] = await auditsOf('crm.contact.update', oldPrimary.id);
        expect(cleared?.changes).toEqual({ isPrimary: { from: true, to: false } });
        expect(await auditsOf('masters.supplier.update', created.id)).toEqual([]);
      });

      it('two primaries are a field error on the second line', async () => {
        const response = await admin.browser.post(
          SUPPLIERS,
          supplierInput('SP-3', {
            contactPersons: [
              { name: 'One', isPrimary: true },
              { name: 'Two' },
              { name: 'Three', isPrimary: true },
            ],
          }),
        );
        expect(response.statusCode).toBe(400);
        expect(fieldsOf(response).map((f) => f.path)).toEqual(['contactPersons.2.isPrimary']);
      });

      it('a customer’s or another company’s person id is refused; nothing changes', async () => {
        const supplier = await createSupplier(admin, 'SP-4', { name: 'Supplier Before' });
        const customer = await createCustomer(admin, 'SP-4C', {
          contactPersons: [{ name: 'Customer Side' }],
        });
        const [customerPerson] = customer.contactPersons;
        if (!customerPerson) throw new Error('no person');
        const stranger = await signUpAdmin(app, 'Supplier Stranger Co');
        const theirs = await createSupplier(stranger, 'THEIRS', {
          contactPersons: [{ name: 'Their Supplier Person' }],
        });
        const [theirPerson] = theirs.contactPersons;
        if (!theirPerson) throw new Error('no person');

        for (const foreign of [customerPerson, theirPerson]) {
          const response = await patchSupplier(
            admin,
            supplier.id,
            supplierInput('SP-4', { name: 'Supplier After', contactPersons: [line(foreign)] }),
          );
          expectPersonFieldError(response, 'contactPersons.0.name');
        }
        const after = await getSupplier(admin, supplier.id);
        expect(after.name).toBe('Supplier Before');
        expect(after.contactPersons).toEqual([]);
        expect(await contactRow(customerPerson.id)).toMatchObject({ customerId: customer.id });
        expect(await contactRow(theirPerson.id)).toMatchObject({ supplierId: theirs.id });
      });

      it('no change writes no contact audit row', async () => {
        const created = await createSupplier(admin, 'SP-5', {
          contactPersons: [{ name: 'Same', isPrimary: true }],
        });
        const before = await contactAuditCount(admin);
        const response = await patchSupplier(
          admin,
          created.id,
          supplierInput('SP-5', { contactPersons: created.contactPersons.map((p) => line(p)) }),
        );
        expect(response.statusCode, response.body).toBe(200);
        expect(await contactAuditCount(admin)).toBe(before);
      });
    });

    // ---------- lead ----------

    describe('lead', () => {
      it('creates with other contact persons, never primary even when sent', async () => {
        const created = await createLead(admin, 'Lead Main', {
          contactPersons: [
            { name: 'Lead Other A', designation: 'Buyer' },
            // `isPrimary` is not part of a lead's line: stripped by the contract.
            { name: 'Lead Other B', ...{ isPrimary: true } },
          ],
        });
        expect(created.contactPersons.map((p) => [p.name, p.isPrimary])).toEqual([
          ['Lead Other A', false],
          ['Lead Other B', false],
        ]);
        expect(await getLead(admin, created.id)).toEqual(created);
        for (const person of created.contactPersons) {
          expect(await contactRow(person.id)).toMatchObject({
            leadId: created.id,
            customerId: null,
            supplierId: null,
            isPrimary: false,
          });
          expect(await auditsOf('crm.contact.create', person.id)).toHaveLength(1);
        }
      });

      it('update: edits, adds and drops people; people-only saves; another lead’s person refused', async () => {
        const created = await createLead(admin, 'Lead Two', {
          contactPersons: [{ name: 'Stay' }, { name: 'Leave' }],
        });
        const stay = byName(created.contactPersons, 'Stay');
        const leave = byName(created.contactPersons, 'Leave');

        const response = await patchLead(
          admin,
          created.id,
          leadInput('Lead Two', {
            contactPersons: [
              { id: stay.id, name: 'Stay', mobile: '9876500000' },
              { name: 'Arrive', ...{ isPrimary: true } },
            ],
          }),
        );
        expect(response.statusCode, response.body).toBe(200);
        const updated = leadDetailSchema.parse(response.json());
        expect(updated.contactPersons.map((p) => [p.name, p.isPrimary])).toEqual([
          ['Arrive', false],
          ['Stay', false],
        ]);
        expect(byName(updated.contactPersons, 'Stay').mobile).toBe('9876500000');
        expect(await contactRow(leave.id)).toMatchObject({ isActive: false, leadId: created.id });
        expect(await auditsOf('crm.contact.deactivate', leave.id)).toHaveLength(1);
        expect(await auditsOf('crm.lead.update', created.id)).toEqual([]);

        const other = await createLead(admin, 'Lead Other', {
          contactPersons: [{ name: 'Belongs Elsewhere' }],
        });
        const [elsewhere] = other.contactPersons;
        if (!elsewhere) throw new Error('no person');
        const refused = await patchLead(
          admin,
          created.id,
          leadInput('Lead Two Renamed', {
            contactPersons: [{ id: elsewhere.id, name: 'Belongs Elsewhere' }],
          }),
        );
        expectPersonFieldError(refused, 'contactPersons.0.name');
        expect((await getLead(admin, created.id)).personName).toBe('Lead Two');
        expect(await contactRow(elsewhere.id)).toMatchObject({ leadId: other.id });
      });

      it('no change writes no contact audit row', async () => {
        const created = await createLead(admin, 'Lead Same', {
          contactPersons: [{ name: 'Unchanged' }],
        });
        const before = await contactAuditCount(admin);
        const response = await patchLead(
          admin,
          created.id,
          leadInput('Lead Same', {
            contactPersons: created.contactPersons.map(({ id, name }) => ({ id, name })),
          }),
        );
        expect(response.statusCode, response.body).toBe(200);
        expect(await contactAuditCount(admin)).toBe(before);
      });
    });

    // ---------- convert to customer ----------

    describe('convert to customer', () => {
      it('the lead’s own person becomes the new primary; listed people MOVE, unlisted stay', async () => {
        const lead = await createLead(admin, 'Rohan Mehta', {
          companyName: 'Mehta Steels',
          mobile: '9811111111',
          email: 'rohan@mehta.in',
          contactPersons: [{ name: 'Moves Along', designation: 'Buyer' }, { name: 'Stays Behind' }],
        });
        const moves = byName(lead.contactPersons, 'Moves Along');
        const stays = byName(lead.contactPersons, 'Stays Behind');

        const response = await convert(
          admin,
          lead.id,
          customerInput('CV-1', {
            name: 'Mehta Steels',
            contactPersons: [
              {
                name: 'Rohan Mehta',
                mobile: '9811111111',
                email: 'rohan@mehta.in',
                isPrimary: true,
              },
              { ...line(moves), designation: 'Head Buyer', isPrimary: false },
            ],
          }),
        );
        expect(response.statusCode, response.body).toBe(200);
        const { lead: convertedLead, customer } = convertLeadResponseSchema.parse(response.json());
        expect(convertedLead.status).toBe('CONVERTED');
        expect(customer.primaryContact).toBe('Rohan Mehta');
        expect(customer.contactPersons.map((p) => [p.name, p.isPrimary])).toEqual([
          ['Rohan Mehta', true],
          ['Moves Along', false],
        ]);
        // Moved, not copied: the same row (same id) now belongs to the customer, with the edit.
        expect(byName(customer.contactPersons, 'Moves Along')).toMatchObject({
          id: moves.id,
          designation: 'Head Buyer',
        });
        expect(await contactRow(moves.id)).toMatchObject({
          customerId: customer.id,
          leadId: null,
          supplierId: null,
          isActive: true,
        });
        const [moveAudit] = await auditsOf('crm.contact.update', moves.id);
        expect(moveAudit?.changes).toMatchObject({
          customerId: { from: null, to: customer.id },
          leadId: { from: lead.id, to: null },
          designation: { from: 'Buyer', to: 'Head Buyer' },
        });

        // The one left out stays on the (read-only) lead, still active.
        const leadAfter = await getLead(admin, lead.id);
        expect(leadAfter.contactPersons.map((p) => p.id)).toEqual([stays.id]);
        expect(await contactRow(stays.id)).toMatchObject({ leadId: lead.id, isActive: true });
        expect((await getCustomer(admin, customer.id)).contactPersons).toEqual(
          customer.contactPersons,
        );
      });

      it('a refused customer code leaves the lead and its people exactly as they were', async () => {
        await createCustomer(admin, 'CV-TAKEN');
        const lead = await createLead(admin, 'Refused Lead', {
          contactPersons: [{ name: 'Would Move' }],
        });
        const [wouldMove] = lead.contactPersons;
        if (!wouldMove) throw new Error('no person');
        const auditsBefore = await contactAuditCount(admin);

        const response = await convert(
          admin,
          lead.id,
          customerInput('cv-taken', {
            contactPersons: [
              { name: 'Refused Lead', isPrimary: true },
              { ...line(wouldMove), isPrimary: false },
            ],
          }),
        );
        expect(response.statusCode).toBe(400);
        expect(fieldsOf(response).map((f) => f.path)).toEqual(['code']);

        const leadAfter = await getLead(admin, lead.id);
        expect(leadAfter.status).toBe(lead.status);
        expect(leadAfter.convertedCustomer).toBeNull();
        expect(leadAfter.contactPersons.map((p) => p.id)).toEqual([wouldMove.id]);
        expect(await contactRow(wouldMove.id)).toMatchObject({
          leadId: lead.id,
          customerId: null,
          isActive: true,
        });
        // No person row was written for the refused customer's new primary either.
        const orphan = await tdb.db
          .select()
          .from(contacts)
          .where(
            and(
              eq(contacts.companyId, admin.session.company.id),
              eq(contacts.name, 'Refused Lead'),
            ),
          );
        expect(orphan).toEqual([]);
        expect(await contactAuditCount(admin)).toBe(auditsBefore);
      });

      it('another lead’s person cannot be taken along; nothing is converted', async () => {
        const lead = await createLead(admin, 'Taker Lead');
        const other = await createLead(admin, 'Owner Lead', {
          contactPersons: [{ name: 'Not Taken' }],
        });
        const [notTaken] = other.contactPersons;
        if (!notTaken) throw new Error('no person');

        const response = await convert(
          admin,
          lead.id,
          customerInput('CV-2', {
            contactPersons: [
              { name: 'Taker Lead', isPrimary: true },
              { ...line(notTaken), isPrimary: false },
            ],
          }),
        );
        expectPersonFieldError(response, 'contactPersons.1.name');
        const [leadRow] = await tdb.db.select().from(leads).where(eq(leads.id, lead.id));
        expect(leadRow?.status).not.toBe('CONVERTED');
        expect(await contactRow(notTaken.id)).toMatchObject({ leadId: other.id, customerId: null });
        const created = await tdb.db
          .select()
          .from(customers)
          .where(
            and(eq(customers.companyId, admin.session.company.id), eq(customers.code, 'CV-2')),
          );
        expect(created).toEqual([]);
      });

      it('a moved person cannot be primary twice: the contract refuses two primaries', async () => {
        const lead = await createLead(admin, 'Double Primary', {
          contactPersons: [{ name: 'Second Main' }],
        });
        const [second] = lead.contactPersons;
        if (!second) throw new Error('no person');
        const response = await convert(
          admin,
          lead.id,
          customerInput('CV-3', {
            contactPersons: [
              { name: 'Double Primary', isPrimary: true },
              { ...line(second), isPrimary: true },
            ],
          }),
        );
        expect(response.statusCode).toBe(400);
        expect(fieldsOf(response).map((f) => f.path)).toEqual(['contactPersons.1.isPrimary']);
        expect(await contactRow(second.id)).toMatchObject({ leadId: lead.id });
      });

      it('a moved person may become the primary', async () => {
        const lead = await createLead(admin, 'Primary Mover', {
          contactPersons: [{ name: 'Promoted' }],
        });
        const [promoted] = lead.contactPersons;
        if (!promoted) throw new Error('no person');
        const response = await convert(
          admin,
          lead.id,
          customerInput('CV-4', { contactPersons: [{ ...line(promoted), isPrimary: true }] }),
        );
        expect(response.statusCode, response.body).toBe(200);
        const { customer } = convertLeadResponseSchema.parse(response.json());
        expect(customer.contactPersons).toEqual([{ ...promoted, isPrimary: true }]);
        expect(customer.primaryContact).toBe('Promoted');
        expect(await contactRow(promoted.id)).toMatchObject({
          customerId: customer.id,
          leadId: null,
          isPrimary: true,
        });
      });
    });
  },
);
