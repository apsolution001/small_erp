/**
 * CRM Leads: CRUD with normalised fields, the assignee reference (other company / inactive /
 * unknown), the hand-set status rule, convert to customer (success, twice, rollback when the
 * customer is refused, both permissions), the converted lead's read-only rule, list filters /
 * search / sort, options, Excel export, isolation and permissions.
 */
import {
  convertLeadResponseSchema,
  customerDetailSchema,
  leadListResponseSchema,
  leadSchema,
  optionsResponseSchema,
  type Lead,
  type LeadInput,
} from '@erp/shared';
import { and, eq } from 'drizzle-orm';
import type { FastifyInstance } from 'fastify';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { auditLog, customers, leads } from '../../../db/schema/index.js';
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
import {
  addCompanyUser,
  addCustomer,
  addLead,
  addRole,
  customerInput,
  errorOf,
  fieldsOf,
} from './test-support.js';

const BASE = '/api/crm/leads';
const GSTIN_MH = '27AAPFU0939F1ZV';
const GSTIN_GJ = '24AAACC1206D1ZM';

function lead(personName: string, overrides: Partial<LeadInput> = {}): LeadInput {
  return { personName, source: 'PHONE', ...overrides };
}

describe.skipIf(testDatabaseUrl() === null)('CRM leads (needs the test database)', () => {
  let tdb: TestDatabase;
  let app: FastifyInstance;
  let admin: SignedInUser;

  beforeAll(async () => {
    tdb = await acquireTestDatabase();
    app = await buildTestApp({ deps: { db: tdb.handle } });
    admin = await signUpAdmin(app, 'Leads Co');
  }, DB_HOOK_TIMEOUT_MS);

  afterAll(async () => {
    await app.close();
    await tdb.release();
  });

  function patch(as: SignedInUser, id: string, body: LeadInput) {
    return as.browser.request({ method: 'PATCH', url: `${BASE}/${id}`, payload: body });
  }

  function convert(as: SignedInUser, id: string, body: object) {
    return as.browser.post(`${BASE}/${id}/convert`, body);
  }

  async function audits(action: string, entityId: string) {
    return tdb.db
      .select()
      .from(auditLog)
      .where(and(eq(auditLog.action, action), eq(auditLog.entityId, entityId)));
  }

  async function storedLead(id: string) {
    const [row] = await tdb.db.select().from(leads).where(eq(leads.id, id));
    return row;
  }

  describe('create, read, update', () => {
    it('creates with normalised fields and the assignee embedded, audited', async () => {
      const ravi = await addCompanyUser(admin, 'Ravi Sales');
      const created = await addLead(admin, {
        personName: ' Meena Shah ',
        companyName: ' Shah Traders ',
        mobile: '+91 98765-43210',
        email: ' Meena@Shah.IN ',
        source: 'REFERRAL',
        status: 'CONTACTED',
        assignedToId: ravi,
        notes: ' Wants a quote ',
      });
      expect(created).toMatchObject({
        personName: 'Meena Shah',
        companyName: 'Shah Traders',
        mobile: '9876543210',
        email: 'meena@shah.in',
        source: 'REFERRAL',
        status: 'CONTACTED',
        assignedTo: { id: ravi, name: 'Ravi Sales' },
        notes: 'Wants a quote',
        convertedCustomer: null,
      });
      expect((await admin.browser.get(`${BASE}/${created.id}`)).json()).toEqual(created);
      const [audit] = await audits('crm.lead.create', created.id);
      expect(audit).toMatchObject({
        userId: admin.session.user.id,
        companyId: admin.session.company.id,
        outcome: 'success',
        changes: { personName: { to: 'Meena Shah' }, assignedTo: { to: ravi } },
      });
    });

    it('defaults: status NEW, nobody assigned, optional fields null', async () => {
      const created = await addLead(admin, lead('Plain Lead'));
      expect(created).toMatchObject({
        status: 'NEW',
        assignedTo: null,
        companyName: null,
        mobile: null,
        email: null,
        notes: null,
      });
    });

    it('validates input on the server: name, source, status CONVERTED by hand', async () => {
      const bad = await admin.browser.post(BASE, { personName: ' ', source: 'TV' });
      expect(bad.statusCode).toBe(400);
      expect(fieldsOf(bad).map((f) => f.path)).toEqual(
        expect.arrayContaining(['personName', 'source']),
      );
      const converted = await admin.browser.post(BASE, { ...lead('X'), status: 'CONVERTED' });
      expect(fieldsOf(converted).map((f) => f.path)).toEqual(['status']);

      const created = await addLead(admin, lead('Status Lead'));
      const byHand = await patch(admin, created.id, {
        ...lead('Status Lead'),
        status: 'CONVERTED' as LeadInput['status'],
      });
      expect(byHand.statusCode).toBe(400);
      expect(fieldsOf(byHand).map((f) => f.path)).toEqual(['status']);
    });

    it('updates with the full input, audits only changed fields; no change, no audit', async () => {
      const created = await addLead(admin, lead('Edit Me', { companyName: 'Old Co' }));
      const response = await patch(admin, created.id, lead('Edit Me', { status: 'QUALIFIED' }));
      expect(response.statusCode, response.body).toBe(200);
      expect(leadSchema.parse(response.json())).toMatchObject({
        status: 'QUALIFIED',
        companyName: null,
      });
      const [audit] = await audits('crm.lead.update', created.id);
      expect(audit?.changes).toEqual({
        status: { from: 'NEW', to: 'QUALIFIED' },
        companyName: { from: 'Old Co', to: null },
      });
      await patch(admin, created.id, lead('Edit Me', { status: 'QUALIFIED' }));
      expect(await audits('crm.lead.update', created.id)).toHaveLength(1);
    });

    it('an unknown or malformed id is 404', async () => {
      const unknown = '00000000-0000-4000-8000-000000000000';
      expect((await admin.browser.get(`${BASE}/${unknown}`)).statusCode).toBe(404);
      expect((await patch(admin, unknown, lead('X'))).statusCode).toBe(404);
      expect((await convert(admin, unknown, customerInput('NOPE'))).statusCode).toBe(404);
      expect((await admin.browser.get(`${BASE}/not-a-uuid`)).statusCode).toBe(404);
    });
  });

  describe('assignee', () => {
    it('refuses another company’s user and an unknown id as not found, an inactive one as inactive', async () => {
      const other = await signUpAdmin(app, 'Other Leads Co');
      const foreign = await admin.browser.post(
        BASE,
        lead('Foreign', { assignedToId: other.session.user.id }),
      );
      expect(foreign.statusCode).toBe(400);
      expect(fieldsOf(foreign)).toEqual([
        expect.objectContaining({ path: 'assignedToId', code: 'reference_not_found' }),
      ]);
      const unknown = await admin.browser.post(
        BASE,
        lead('Unknown', { assignedToId: '00000000-0000-4000-8000-000000000000' }),
      );
      expect(fieldsOf(unknown)[0]?.code).toBe('reference_not_found');

      const inactive = await addCompanyUser(admin, 'Gone User', false);
      const refused = await admin.browser.post(BASE, lead('Inactive', { assignedToId: inactive }));
      expect(fieldsOf(refused)).toEqual([
        expect.objectContaining({ path: 'assignedToId', code: 'reference_inactive' }),
      ]);
    });

    it('keeps a saved assignee who became inactive; refuses switching to an inactive one', async () => {
      const leaving = await addCompanyUser(admin, 'Leaving User');
      const created = await addLead(admin, lead('Kept', { assignedToId: leaving }));
      await admin.browser.post(`/api/settings/users/${leaving}/deactivate`);
      const kept = await patch(
        admin,
        created.id,
        lead('Kept', { assignedToId: leaving, notes: 'x' }),
      );
      expect(kept.statusCode, kept.body).toBe(200);

      const other = await addCompanyUser(admin, 'Other Gone', false);
      const switched = await patch(admin, created.id, lead('Kept', { assignedToId: other }));
      expect(fieldsOf(switched)[0]?.code).toBe('reference_inactive');
    });
  });

  describe('convert to customer', () => {
    it('creates the customer and marks the lead CONVERTED in one go, audited twice', async () => {
      const created = await addLead(admin, lead('Convert Me', { companyName: 'Convert Co' }));
      const response = await convert(
        admin,
        created.id,
        customerInput(' cv-1 ', {
          name: 'Convert Co',
          contactPersons: [{ name: 'Convert Me', isPrimary: true }],
          gstin: GSTIN_MH,
        }),
      );
      expect(response.statusCode, response.body).toBe(200);
      const result = convertLeadResponseSchema.parse(response.json());
      expect(result.customer).toMatchObject({ code: 'CV-1', name: 'Convert Co', gstin: GSTIN_MH });
      expect(result.lead).toMatchObject({
        id: created.id,
        status: 'CONVERTED',
        convertedCustomer: { id: result.customer.id, code: 'CV-1', name: 'Convert Co' },
      });
      const customer = await admin.browser.get(`/api/masters/customers/${result.customer.id}`);
      expect(customerDetailSchema.parse(customer.json())).toEqual(result.customer);
      expect(leadSchema.parse((await admin.browser.get(`${BASE}/${created.id}`)).json())).toEqual(
        result.lead,
      );

      expect(await audits('masters.customer.create', result.customer.id)).toHaveLength(1);
      const [audit] = await audits('crm.lead.convert', created.id);
      expect(audit?.changes).toEqual({
        status: { from: 'NEW', to: 'CONVERTED' },
        convertedCustomerId: { from: null, to: result.customer.id },
      });
    });

    it('a lead converts only once; a converted lead cannot be edited (409 not_allowed)', async () => {
      const created = await addLead(admin, lead('Once Only'));
      expect((await convert(admin, created.id, customerInput('ONCE-1'))).statusCode).toBe(200);

      const again = await convert(admin, created.id, customerInput('ONCE-2'));
      expect(again.statusCode).toBe(409);
      expect(errorOf(again)).toMatchObject({ code: 'not_allowed' });
      expect(errorOf(again).message).toContain('ONCE-1');

      const edit = await patch(admin, created.id, lead('Once Only', { notes: 'late note' }));
      expect(edit.statusCode).toBe(409);
      expect(errorOf(edit).code).toBe('not_allowed');
      expect((await storedLead(created.id))?.notes).toBeNull();

      const [extra] = await tdb.db.select().from(customers).where(eq(customers.code, 'ONCE-2'));
      expect(extra).toBeUndefined();
    });

    it('a refused customer (rules) leaves the lead untouched', async () => {
      const created = await addLead(admin, lead('Bad GSTIN'));
      const refused = await convert(admin, created.id, customerInput('BAD-1', { gstin: GSTIN_GJ }));
      expect(refused.statusCode).toBe(400);
      expect(fieldsOf(refused)).toEqual([expect.objectContaining({ path: 'gstin' })]);
      expect(await storedLead(created.id)).toMatchObject({
        status: 'NEW',
        convertedCustomerId: null,
      });
    });

    it('a duplicate customer code rolls the whole conversion back (field error on code)', async () => {
      await addCustomer(admin, 'TAKEN-1');
      const created = await addLead(admin, lead('Duplicate Code'));
      const refused = await convert(admin, created.id, customerInput('taken-1'));
      expect(refused.statusCode).toBe(400);
      expect(fieldsOf(refused)).toEqual([
        expect.objectContaining({ path: 'code', code: 'duplicate' }),
      ]);
      expect(await storedLead(created.id)).toMatchObject({
        status: 'NEW',
        convertedCustomerId: null,
      });
      expect(await audits('crm.lead.convert', created.id)).toHaveLength(0);
    });

    it('needs both crm.lead.edit and masters.customer.create', async () => {
      await addRole(admin, 'Lead Editor', ['crm.lead.view', 'crm.lead.create', 'crm.lead.edit']);
      await addRole(admin, 'Customer Creator', ['crm.lead.view', 'masters.customer.create']);
      const editor = await signInWithRole(app, admin, 'Lead Editor');
      const creator = await signInWithRole(app, admin, 'Customer Creator');
      const created = await addLead(editor, lead('Permission Lead'));

      const noCustomer = await convert(editor, created.id, customerInput('PERM-1'));
      expect(noCustomer.statusCode).toBe(403);
      expect(errorOf(noCustomer).code).toBe('forbidden');
      const denied = await tdb.db
        .select()
        .from(auditLog)
        .where(
          and(
            eq(auditLog.action, 'masters.customer.create'),
            eq(auditLog.userId, editor.id),
            eq(auditLog.outcome, 'denied'),
          ),
        );
      expect(denied).toHaveLength(1);

      const noEdit = await convert(creator, created.id, customerInput('PERM-1'));
      expect(noEdit.statusCode).toBe(403);

      // The permission check runs before the body is read: an invalid body is still 403.
      expect((await convert(editor, created.id, {})).statusCode).toBe(403);
      expect((await storedLead(created.id))?.status).toBe('NEW');

      // Manager has both by default.
      const manager = await signInWithRole(app, admin, 'Manager');
      expect((await convert(manager, created.id, customerInput('PERM-1'))).statusCode).toBe(200);
    });
  });

  describe('list, options and export', () => {
    let owner: SignedInUser;
    let ravi: string;
    let seeded: Lead[];

    beforeAll(async () => {
      owner = await signUpAdmin(app, 'Lead List Co');
      ravi = await addCompanyUser(owner, 'Ravi List');
      seeded = [
        await addLead(
          owner,
          lead('Anil Kumar', { companyName: 'Zenith Steel', source: 'WALK_IN' }),
        ),
        await addLead(
          owner,
          lead('bina Shah', {
            companyName: 'Alpha Pipes',
            status: 'QUALIFIED',
            assignedToId: ravi,
            mobile: '9822012345',
          }),
        ),
        await addLead(owner, lead('Chetan Rao', { status: 'LOST', email: 'chetan@rao.in' })),
        await addLead(owner, lead('Deepa Iyer', { source: 'WEBSITE', assignedToId: ravi })),
      ];
      const converted = seeded[3];
      if (!converted) throw new Error('seed missing');
      expect((await convert(owner, converted.id, customerInput('DEEPA'))).statusCode).toBe(200);
    }, DB_HOOK_TIMEOUT_MS);

    async function list(query: string) {
      const response = await owner.browser.get(`${BASE}${query}`);
      expect(response.statusCode, response.body).toBe(200);
      return leadListResponseSchema.parse(response.json());
    }

    const names = (page: { items: Lead[] }) => page.items.map((item) => item.personName);

    it('pages with a full total and sorts by person name (case-insensitive)', async () => {
      const first = await list('?sort=personName&pageSize=2');
      expect(first.total).toBe(4);
      expect(names(first)).toEqual(['Anil Kumar', 'bina Shah']);
      const second = await list('?sort=personName&pageSize=2&page=2');
      expect(names(second)).toEqual(['Chetan Rao', 'Deepa Iyer']);
      expect(names(await list('?sort=companyName&dir=asc&pageSize=2'))).toEqual([
        'bina Shah',
        'Anil Kumar',
      ]);
    });

    it('filters by status, source and assignee', async () => {
      expect(names(await list('?status=QUALIFIED'))).toEqual(['bina Shah']);
      expect(names(await list('?status=CONVERTED'))).toEqual(['Deepa Iyer']);
      expect(names(await list('?source=WALK_IN'))).toEqual(['Anil Kumar']);
      expect(names(await list(`?assignedToId=${ravi}&sort=personName`))).toEqual([
        'bina Shah',
        'Deepa Iyer',
      ]);
      expect((await owner.browser.get(`${BASE}?status=WON`)).statusCode).toBe(400);
    });

    it('searches person name, company name, mobile and email; wildcards are literal', async () => {
      expect(names(await list('?q=zenith'))).toEqual(['Anil Kumar']);
      expect(names(await list('?q=98220'))).toEqual(['bina Shah']);
      expect(names(await list('?q=chetan%40'))).toEqual(['Chetan Rao']);
      expect(names(await list('?q=shah%20alpha'))).toEqual(['bina Shah']);
      expect((await list('?q=%25')).total).toBe(0);
    });

    it('options offer leads not converted (code = company name); include shows a converted one', async () => {
      const response = await owner.browser.get(`${BASE}/options`);
      const options = optionsResponseSchema.parse(response.json());
      expect(options.items.map((item) => item.name)).toEqual([
        'Anil Kumar',
        'bina Shah',
        'Chetan Rao',
      ]);
      expect(options.items[0]).toMatchObject({ code: 'Zenith Steel', isActive: true });
      expect(options.items[2]?.code).toBeNull();
      const converted = seeded[3];
      const included = optionsResponseSchema.parse(
        (await owner.browser.get(`${BASE}/options?q=anil&include=${converted?.id ?? ''}`)).json(),
      );
      expect(included.items[0]).toMatchObject({ name: 'Deepa Iyer', isActive: false });
    });

    it('exports every row of the current filters as Excel, audited', async () => {
      const response = await owner.browser.get(
        `${BASE}/export?assignedToId=${ravi}&sort=personName`,
      );
      expect(response.statusCode).toBe(200);
      expect(response.headers['content-type']).toMatch(/spreadsheetml\.sheet/);
      expect(response.headers['content-disposition']).toMatch(
        /attachment; filename="leads-\d{4}-\d{2}-\d{2}\.xlsx"/,
      );
      const rows = await readXlsxRows(response.rawPayload);
      expect(rows[0]).toEqual([
        'Person name',
        'Company name',
        'Mobile',
        'Email',
        'Source',
        'Status',
        'Assigned to',
        'Notes',
        'Converted customer',
        'Created at',
      ]);
      expect(rows).toHaveLength(3);
      expect(rows[1]?.[0]).toMatch(/bina Shah$/);
      expect(rows[1]?.slice(1, 7)).toEqual([
        'Alpha Pipes',
        '9822012345',
        '',
        'Phone',
        'Qualified',
        'Ravi List',
      ]);
      expect(rows[2]?.slice(0, 9)).toEqual([
        'Deepa Iyer',
        '',
        '',
        '',
        'Website',
        'Converted',
        'Ravi List',
        '',
        'DEEPA',
      ]);
      const [audit] = await tdb.db
        .select()
        .from(auditLog)
        .where(
          and(eq(auditLog.action, 'crm.lead.export'), eq(auditLog.userId, owner.session.user.id)),
        );
      expect(audit?.changes).toMatchObject({ rows: 2, filters: { assignedToId: ravi } });
    });
  });

  describe('isolation and permissions', () => {
    it('company B cannot see, change or convert company A’s lead', async () => {
      const a = await addLead(admin, lead('Secret Lead', { companyName: 'SecretCo' }));
      const b = await signUpAdmin(app, 'Intruder Leads Co');
      expect((await b.browser.get(`${BASE}/${a.id}`)).statusCode).toBe(404);
      expect((await patch(b, a.id, lead('Mine'))).statusCode).toBe(404);
      expect((await convert(b, a.id, customerInput('STEAL'))).statusCode).toBe(404);
      expect((await b.browser.get(BASE)).json()).toMatchObject({ total: 0 });
      const options = optionsResponseSchema.parse(
        (await b.browser.get(`${BASE}/options?include=${a.id}`)).json(),
      );
      expect(options.items).toEqual([]);
      const exported = await readXlsxRows((await b.browser.get(`${BASE}/export`)).rawPayload);
      expect(exported).toHaveLength(1);
      expect(exported.flat()).not.toContain('SecretCo');
      expect((await storedLead(a.id))?.personName).toBe('Secret Lead');
    });

    it('a company_id in the body is ignored', async () => {
      const b = await signUpAdmin(app, 'Sneaky Leads Co');
      const response = await b.browser.post(BASE, {
        ...lead('Sneak'),
        companyId: admin.session.company.id,
        company_id: admin.session.company.id,
      });
      expect(response.statusCode).toBe(201);
      const row = await storedLead(leadSchema.parse(response.json()).id);
      expect(row?.companyId).toBe(b.session.company.id);
    });

    it('Staff has no CRM rights; options work for any signed-in user; anonymous is 401', async () => {
      const staff = await signInWithRole(app, admin, 'Staff');
      expect((await staff.browser.get(BASE)).statusCode).toBe(403);
      expect((await staff.browser.post(BASE, lead('No'))).statusCode).toBe(403);
      expect((await staff.browser.get(`${BASE}/export`)).statusCode).toBe(403);
      expect((await staff.browser.get(`${BASE}/options`)).statusCode).toBe(200);
      expect((await new Browser(app).get(BASE)).statusCode).toBe(401);
      expect((await new Browser(app).get(`${BASE}/options`)).statusCode).toBe(401);
    });

    it('view without export or edit: list yes, export and edit no', async () => {
      await addRole(admin, 'Lead Viewer', ['crm.lead.view']);
      const viewer = await signInWithRole(app, admin, 'Lead Viewer');
      const created = await addLead(admin, lead('Viewed'));
      expect((await viewer.browser.get(`${BASE}/${created.id}`)).statusCode).toBe(200);
      expect((await viewer.browser.get(`${BASE}/export`)).statusCode).toBe(403);
      expect((await patch(viewer, created.id, lead('Viewed', { notes: 'x' }))).statusCode).toBe(
        403,
      );
    });
  });
});
