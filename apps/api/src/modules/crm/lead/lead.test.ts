/**
 * CRM Leads (owner 2026-12-23: a lead is ONE deal, Odoo style): CRUD with normalised fields, the
 * stage rules (first active OPEN stage by default, a newly chosen stage must be active and of the
 * same company, the saved one is always kept), the existing-customer rule (active, same company,
 * fixed once set), the assignee reference, the board move `PATCH /:id/stage` (audit, closed_at),
 * convert to customer (only without a customer, stage unchanged, lead stays editable, rollback,
 * both permissions), isolation and permissions. List, options and export: `lead-list.test.ts`.
 */
import {
  convertLeadResponseSchema,
  customerDetailSchema,
  leadDetailSchema,
  leadSchema,
  leadStageListResponseSchema,
  type LeadDetail,
  type LeadInput,
  type LeadStage,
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
const UNKNOWN_ID = '00000000-0000-4000-8000-000000000000';

function lead(personName: string, overrides: Partial<LeadInput> = {}): LeadInput {
  return { personName, source: 'PHONE', ...overrides };
}

/** The full PATCH body of a saved lead (no other contact persons), with `overrides`. */
function bodyOf(saved: LeadDetail, overrides: Partial<LeadInput> = {}): LeadInput {
  return {
    title: saved.title ?? '',
    personName: saved.personName,
    companyName: saved.companyName ?? '',
    mobile: saved.mobile ?? '',
    email: saved.email ?? '',
    source: saved.source,
    stageId: saved.stage.id,
    customerId: saved.customer?.id ?? null,
    expectedValue: saved.expectedValue,
    expectedCloseDate: saved.expectedCloseDate ?? '',
    assignedToId: saved.assignedTo?.id ?? null,
    notes: saved.notes ?? '',
    ...overrides,
  };
}

describe.skipIf(testDatabaseUrl() === null)('CRM leads (needs the test database)', () => {
  let tdb: TestDatabase;
  let app: FastifyInstance;
  let admin: SignedInUser;
  let stages: LeadStage[];

  beforeAll(async () => {
    tdb = await acquireTestDatabase();
    app = await buildTestApp({ deps: { db: tdb.handle } });
    admin = await signUpAdmin(app, 'Leads Co');
    stages = await stagesOf(admin);
  }, DB_HOOK_TIMEOUT_MS);

  afterAll(async () => {
    await app.close();
    await tdb.release();
  });

  async function stagesOf(as: SignedInUser): Promise<LeadStage[]> {
    const response = await as.browser.get('/api/crm/lead-stages');
    expect(response.statusCode, response.body).toBe(200);
    return leadStageListResponseSchema.parse(response.json()).items;
  }

  /** A stage of `list` (default: the shared company's) by its default name. */
  function stage(name: string, list: readonly LeadStage[] = stages): LeadStage {
    const found = list.find((row) => row.name === name);
    if (!found) throw new Error(`No stage ${name}`);
    return found;
  }

  const ref = (row: LeadStage) => ({ id: row.id, name: row.name, kind: row.kind });

  function patch(as: SignedInUser, id: string, body: LeadInput) {
    return as.browser.request({ method: 'PATCH', url: `${BASE}/${id}`, payload: body });
  }

  function move(as: SignedInUser, id: string, stageId: string) {
    return as.browser.request({
      method: 'PATCH',
      url: `${BASE}/${id}/stage`,
      payload: { stageId },
    });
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

  async function updated(as: SignedInUser, id: string, body: LeadInput): Promise<LeadDetail> {
    const response = await patch(as, id, body);
    expect(response.statusCode, response.body).toBe(200);
    return leadDetailSchema.parse(response.json());
  }

  describe('create, read, update', () => {
    it('creates with normalised fields and the deal fields, audited', async () => {
      const ravi = await addCompanyUser(admin, 'Ravi Sales');
      const created = await addLead(admin, {
        title: ' 500 kg MS rods ',
        personName: ' Meena Shah ',
        companyName: ' Shah Traders ',
        mobile: '+91 98765-43210',
        email: ' Meena@Shah.IN ',
        source: 'REFERRAL',
        expectedValue: '125000.5',
        expectedCloseDate: '2027-01-31',
        assignedToId: ravi,
        notes: ' Wants a quote ',
      });
      expect(created).toMatchObject({
        title: '500 kg MS rods',
        personName: 'Meena Shah',
        companyName: 'Shah Traders',
        mobile: '9876543210',
        email: 'meena@shah.in',
        source: 'REFERRAL',
        stage: ref(stage('New')),
        customer: null,
        expectedValue: '125000.50',
        expectedCloseDate: '2027-01-31',
        assignedTo: { id: ravi, name: 'Ravi Sales' },
        notes: 'Wants a quote',
        closedAt: null,
        contactPersons: [],
      });
      expect((await admin.browser.get(`${BASE}/${created.id}`)).json()).toEqual(created);
      const [audit] = await audits('crm.lead.create', created.id);
      expect(audit).toMatchObject({
        userId: admin.session.user.id,
        companyId: admin.session.company.id,
        outcome: 'success',
        changes: {
          personName: { to: 'Meena Shah' },
          stageId: { to: stage('New').id },
          assignedTo: { to: ravi },
          expectedValue: { to: '125000.50' },
        },
      });
    });

    it('defaults: first active open stage, value 0, no customer, nobody assigned', async () => {
      const created = await addLead(admin, lead('Plain Lead'));
      expect(created).toMatchObject({
        title: null,
        stage: ref(stage('New')),
        customer: null,
        expectedValue: '0.00',
        expectedCloseDate: null,
        assignedTo: null,
        companyName: null,
        mobile: null,
        email: null,
        notes: null,
        closedAt: null,
      });
    });

    it('validates input on the server: name, source, value, close date, stage id', async () => {
      const bad = await admin.browser.post(BASE, {
        personName: ' ',
        source: 'TV',
        expectedValue: '-5',
        expectedCloseDate: '31-01-2027',
        stageId: 'not-a-uuid',
      });
      expect(bad.statusCode).toBe(400);
      expect(fieldsOf(bad).map((f) => f.path)).toEqual(
        expect.arrayContaining([
          'personName',
          'source',
          'expectedValue',
          'expectedCloseDate',
          'stageId',
        ]),
      );
    });

    it('updates with the full input, audits only changed fields; no change, no audit', async () => {
      const created = await addLead(admin, lead('Edit Me', { companyName: 'Old Co' }));
      const saved = await updated(
        admin,
        created.id,
        bodyOf(created, { companyName: '', notes: 'Called', expectedValue: '900' }),
      );
      expect(saved).toMatchObject({ companyName: null, notes: 'Called', expectedValue: '900.00' });
      const [audit] = await audits('crm.lead.update', created.id);
      expect(audit?.changes).toEqual({
        companyName: { from: 'Old Co', to: null },
        notes: { from: null, to: 'Called' },
        expectedValue: { from: '0.00', to: '900.00' },
      });
      await patch(admin, created.id, bodyOf(saved));
      expect(await audits('crm.lead.update', created.id)).toHaveLength(1);
    });

    it('an unknown or malformed id is 404', async () => {
      expect((await admin.browser.get(`${BASE}/${UNKNOWN_ID}`)).statusCode).toBe(404);
      expect((await patch(admin, UNKNOWN_ID, lead('X'))).statusCode).toBe(404);
      expect((await move(admin, UNKNOWN_ID, stage('New').id)).statusCode).toBe(404);
      expect((await convert(admin, UNKNOWN_ID, customerInput('NOPE'))).statusCode).toBe(404);
      expect((await admin.browser.get(`${BASE}/not-a-uuid`)).statusCode).toBe(404);
    });
  });

  describe('stage on save', () => {
    it('creates in a chosen stage; a WON / LOST stage stamps closed_at', async () => {
      const open = await addLead(admin, lead('In Proposal', { stageId: stage('Proposal').id }));
      expect(open).toMatchObject({ stage: ref(stage('Proposal')), closedAt: null });
      const won = await addLead(admin, lead('Already Won', { stageId: stage('Won').id }));
      expect(won.stage).toEqual(ref(stage('Won')));
      expect(won.closedAt).not.toBeNull();
    });

    it('starts in the first ACTIVE open stage when the first one is inactive', async () => {
      const own = await signUpAdmin(app, 'Leads First Open Co');
      const ownStages = await stagesOf(own);
      const fresh = stage('New', ownStages);
      expect(
        (await own.browser.post(`/api/crm/lead-stages/${fresh.id}/deactivate`)).statusCode,
      ).toBe(200);
      const created = await addLead(own, lead('Second Stage'));
      expect(created.stage).toEqual(ref(stage('Contacted', ownStages)));
    });

    it('refuses a newly chosen inactive stage (reference_inactive) and another company’s (not found)', async () => {
      const own = await signUpAdmin(app, 'Leads Stage Refs Co');
      const ownStages = await stagesOf(own);
      const qualified = stage('Qualified', ownStages);
      await own.browser.post(`/api/crm/lead-stages/${qualified.id}/deactivate`);

      const inactive = await own.browser.post(BASE, lead('Inactive', { stageId: qualified.id }));
      expect(inactive.statusCode).toBe(400);
      expect(fieldsOf(inactive)).toEqual([
        expect.objectContaining({ path: 'stageId', code: 'reference_inactive' }),
      ]);

      const foreign = await own.browser.post(BASE, lead('Foreign', { stageId: stage('New').id }));
      expect(fieldsOf(foreign)).toEqual([
        expect.objectContaining({ path: 'stageId', code: 'reference_not_found' }),
      ]);
      const unknown = await own.browser.post(BASE, lead('Unknown', { stageId: UNKNOWN_ID }));
      expect(fieldsOf(unknown)[0]?.code).toBe('reference_not_found');

      const saved = await addLead(own, lead('Switches'));
      const switched = await patch(own, saved.id, bodyOf(saved, { stageId: qualified.id }));
      expect(fieldsOf(switched)).toEqual([
        expect.objectContaining({ path: 'stageId', code: 'reference_inactive' }),
      ]);
    });

    it('keeps a saved stage that became inactive on edit', async () => {
      const own = await signUpAdmin(app, 'Leads Kept Stage Co');
      const contacted = stage('Contacted', await stagesOf(own));
      const saved = await addLead(own, lead('Kept Stage', { stageId: contacted.id }));
      await own.browser.post(`/api/crm/lead-stages/${contacted.id}/deactivate`);
      const kept = await updated(own, saved.id, bodyOf(saved, { notes: 'Still here' }));
      expect(kept).toMatchObject({ stage: ref(contacted), notes: 'Still here' });
    });

    it('stageId null on edit keeps the saved stage (and its closed_at)', async () => {
      const won = await addLead(admin, lead('Null Stage', { stageId: stage('Won').id }));
      const kept = await updated(admin, won.id, bodyOf(won, { stageId: null, notes: 'x' }));
      expect(kept.stage).toEqual(ref(stage('Won')));
      expect(kept.closedAt).toBe(won.closedAt);
      expect((await audits('crm.lead.update', won.id))[0]?.changes).toEqual({
        notes: { from: null, to: 'x' },
      });
    });

    it('editing the stage to Lost stamps closed_at; back to an open stage clears it', async () => {
      const saved = await addLead(admin, lead('Edit Stage'));
      const lost = await updated(admin, saved.id, bodyOf(saved, { stageId: stage('Lost').id }));
      expect(lost.stage).toEqual(ref(stage('Lost')));
      expect(lost.closedAt).not.toBeNull();
      const reopened = await updated(admin, saved.id, bodyOf(lost, { stageId: stage('New').id }));
      expect(reopened.closedAt).toBeNull();
      expect((await storedLead(saved.id))?.closedAt).toBeNull();
    });
  });

  describe('existing customer', () => {
    it('links an active customer of the company; it shows code and name', async () => {
      const customer = await addCustomer(admin, 'LD-C1');
      const created = await addLead(admin, lead('Repeat', { customerId: customer.id }));
      expect(created.customer).toEqual({ id: customer.id, code: 'LD-C1', name: customer.name });
    });

    it('refuses an inactive customer, another company’s and an unknown one', async () => {
      const gone = await addCustomer(admin, 'LD-GONE', false);
      const inactive = await admin.browser.post(BASE, lead('Gone', { customerId: gone.id }));
      expect(fieldsOf(inactive)).toEqual([
        expect.objectContaining({ path: 'customerId', code: 'reference_inactive' }),
      ]);
      const other = await signUpAdmin(app, 'Leads Other Customer Co');
      const foreignCustomer = await addCustomer(other, 'LD-FOREIGN');
      const foreign = await admin.browser.post(
        BASE,
        lead('Foreign', { customerId: foreignCustomer.id }),
      );
      expect(fieldsOf(foreign)).toEqual([
        expect.objectContaining({ path: 'customerId', code: 'reference_not_found' }),
      ]);
      const unknown = await admin.browser.post(BASE, lead('Unknown', { customerId: UNKNOWN_ID }));
      expect(fieldsOf(unknown)[0]?.code).toBe('reference_not_found');
    });

    it('a new person may get a customer later; once set it is fixed (customer_fixed)', async () => {
      const first = await addCustomer(admin, 'LD-FIX1');
      const second = await addCustomer(admin, 'LD-FIX2');
      const saved = await addLead(admin, lead('Fixed Later'));
      const linked = await updated(admin, saved.id, bodyOf(saved, { customerId: first.id }));
      expect(linked.customer?.id).toBe(first.id);

      for (const customerId of [second.id, null]) {
        const refused = await patch(admin, saved.id, bodyOf(linked, { customerId }));
        expect(refused.statusCode).toBe(400);
        expect(fieldsOf(refused)).toEqual([
          expect.objectContaining({ path: 'customerId', code: 'customer_fixed' }),
        ]);
        expect(fieldsOf(refused)[0]?.message).toContain('LD-FIX1');
      }
      expect((await storedLead(saved.id))?.customerId).toBe(first.id);
    });

    it('keeps a saved customer that became inactive', async () => {
      const customer = await addCustomer(admin, 'LD-LATER-OFF');
      const saved = await addLead(admin, lead('Kept Customer', { customerId: customer.id }));
      await admin.browser.post(`/api/masters/customers/${customer.id}/deactivate`);
      const kept = await updated(admin, saved.id, bodyOf(saved, { notes: 'still ok' }));
      expect(kept.customer?.id).toBe(customer.id);
    });

    it('one save lists every bad reference at once (stage, customer, assignee)', async () => {
      const other = await signUpAdmin(app, 'Leads Many Refs Co');
      const response = await admin.browser.post(
        BASE,
        lead('Many', {
          stageId: stage('New', await stagesOf(other)).id,
          customerId: UNKNOWN_ID,
          assignedToId: other.session.user.id,
        }),
      );
      expect(
        fieldsOf(response)
          .map((field) => field.path)
          .sort(),
      ).toEqual(['assignedToId', 'customerId', 'stageId']);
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
      const unknown = await admin.browser.post(BASE, lead('Unknown', { assignedToId: UNKNOWN_ID }));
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
      expect((await patch(admin, created.id, bodyOf(created, { notes: 'x' }))).statusCode).toBe(
        200,
      );
      const other = await addCompanyUser(admin, 'Other Gone', false);
      const switched = await patch(admin, created.id, bodyOf(created, { assignedToId: other }));
      expect(fieldsOf(switched)[0]?.code).toBe('reference_inactive');
    });
  });

  describe('move stage (board)', () => {
    it('moves to an active stage, audited as crm.lead.stage; the same stage is no change', async () => {
      const saved = await addLead(admin, lead('Mover'));
      const response = await move(admin, saved.id, stage('Qualified').id);
      expect(response.statusCode, response.body).toBe(200);
      const moved = leadSchema.parse(response.json());
      expect(moved).toMatchObject({ id: saved.id, stage: ref(stage('Qualified')), closedAt: null });
      expect(moved).not.toHaveProperty('contactPersons');
      const [audit] = await audits('crm.lead.stage', saved.id);
      expect(audit).toMatchObject({
        userId: admin.session.user.id,
        outcome: 'success',
        changes: { stageId: { from: stage('New').id, to: stage('Qualified').id } },
      });
      expect((await move(admin, saved.id, stage('Qualified').id)).statusCode).toBe(200);
      expect(await audits('crm.lead.stage', saved.id)).toHaveLength(1);
    });

    it('Won stamps closed_at; Won → Lost re-stamps it; back to open clears it', async () => {
      const saved = await addLead(admin, lead('Closer'));
      const won = leadSchema.parse((await move(admin, saved.id, stage('Won').id)).json());
      expect(won.closedAt).not.toBeNull();
      const lost = leadSchema.parse((await move(admin, saved.id, stage('Lost').id)).json());
      expect(lost.stage.kind).toBe('LOST');
      expect(Date.parse(lost.closedAt ?? '')).toBeGreaterThanOrEqual(
        Date.parse(won.closedAt ?? ''),
      );
      const reopened = leadSchema.parse((await move(admin, saved.id, stage('Proposal').id)).json());
      expect(reopened.closedAt).toBeNull();
      expect((await storedLead(saved.id))?.closedAt).toBeNull();
      const moves = await audits('crm.lead.stage', saved.id);
      expect(moves).toHaveLength(3);
      const toWon = moves.find(
        (row) => (row.changes?.stageId as { to?: string } | undefined)?.to === stage('Won').id,
      );
      expect(toWon?.changes).toMatchObject({
        stageId: { from: stage('New').id, to: stage('Won').id },
        closedAt: { from: null },
      });
    });

    it('refuses an inactive stage, another company’s stage and an unknown one (400 on stageId)', async () => {
      const own = await signUpAdmin(app, 'Leads Move Refs Co');
      const ownStages = await stagesOf(own);
      const negotiation = stage('Negotiation', ownStages);
      await own.browser.post(`/api/crm/lead-stages/${negotiation.id}/deactivate`);
      const saved = await addLead(own, lead('Stuck'));

      const inactive = await move(own, saved.id, negotiation.id);
      expect(inactive.statusCode).toBe(400);
      expect(fieldsOf(inactive)).toEqual([
        expect.objectContaining({ path: 'stageId', code: 'reference_inactive' }),
      ]);
      expect(fieldsOf(await move(own, saved.id, stage('Won').id))[0]?.code).toBe(
        'reference_not_found',
      );
      expect(fieldsOf(await move(own, saved.id, UNKNOWN_ID))[0]?.code).toBe('reference_not_found');
      const bad = await own.browser.request({
        method: 'PATCH',
        url: `${BASE}/${saved.id}/stage`,
        payload: { stageId: 'nope' },
      });
      expect(fieldsOf(bad).map((field) => field.path)).toEqual(['stageId']);
      expect((await storedLead(saved.id))?.stageId).toBe(stage('New', ownStages).id);
    });
  });

  describe('convert to customer', () => {
    it('creates the customer and links it; the stage does not change; audited twice', async () => {
      const created = await addLead(
        admin,
        lead('Convert Me', { companyName: 'Convert Co', stageId: stage('Proposal').id }),
      );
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
        stage: ref(stage('Proposal')),
        closedAt: null,
        customer: { id: result.customer.id, code: 'CV-1', name: 'Convert Co' },
      });
      const customer = await admin.browser.get(`/api/masters/customers/${result.customer.id}`);
      expect(customerDetailSchema.parse(customer.json())).toEqual(result.customer);
      // `leadSchema` drops the detail's contact persons: the rest is the converted lead.
      expect(leadSchema.parse((await admin.browser.get(`${BASE}/${created.id}`)).json())).toEqual(
        result.lead,
      );

      expect(await audits('masters.customer.create', result.customer.id)).toHaveLength(1);
      const [audit] = await audits('crm.lead.convert', created.id);
      expect(audit?.changes).toEqual({ customerId: { from: null, to: result.customer.id } });
    });

    it('a lead converts only once (409); it stays editable, its customer fixed', async () => {
      const created = await addLead(admin, lead('Once Only'));
      const first = convertLeadResponseSchema.parse(
        (await convert(admin, created.id, customerInput('ONCE-1'))).json(),
      );

      const again = await convert(admin, created.id, customerInput('ONCE-2'));
      expect(again.statusCode).toBe(409);
      expect(errorOf(again)).toMatchObject({ code: 'not_allowed' });
      expect(errorOf(again).message).toContain('ONCE-1');
      const [extra] = await tdb.db.select().from(customers).where(eq(customers.code, 'ONCE-2'));
      expect(extra).toBeUndefined();

      const saved = leadDetailSchema.parse(
        (await admin.browser.get(`${BASE}/${created.id}`)).json(),
      );
      const edit = await updated(admin, created.id, bodyOf(saved, { notes: 'late note' }));
      expect(edit).toMatchObject({ notes: 'late note', customer: { id: first.customer.id } });
      expect(
        leadSchema.parse((await move(admin, created.id, stage('Won').id)).json()).stage.kind,
      ).toBe('WON');
    });

    it('a lead created for an existing customer cannot be converted (409)', async () => {
      const customer = await addCustomer(admin, 'LD-EXISTING');
      const created = await addLead(admin, lead('Has Customer', { customerId: customer.id }));
      const refused = await convert(admin, created.id, customerInput('LD-NEW'));
      expect(refused.statusCode).toBe(409);
      expect(errorOf(refused).message).toContain('LD-EXISTING');
      expect(await audits('crm.lead.convert', created.id)).toHaveLength(0);
    });

    it('a refused customer (rules) leaves the lead untouched', async () => {
      const created = await addLead(admin, lead('Bad GSTIN'));
      const refused = await convert(admin, created.id, customerInput('BAD-1', { gstin: GSTIN_GJ }));
      expect(refused.statusCode).toBe(400);
      expect(fieldsOf(refused)).toEqual([expect.objectContaining({ path: 'gstin' })]);
      expect((await storedLead(created.id))?.customerId).toBeNull();
    });

    it('a duplicate customer code rolls the whole conversion back (field error on code)', async () => {
      await addCustomer(admin, 'TAKEN-1');
      const created = await addLead(admin, lead('Duplicate Code'));
      const refused = await convert(admin, created.id, customerInput('taken-1'));
      expect(refused.statusCode).toBe(400);
      expect(fieldsOf(refused)).toEqual([
        expect.objectContaining({ path: 'code', code: 'duplicate' }),
      ]);
      expect((await storedLead(created.id))?.customerId).toBeNull();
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

      expect((await convert(creator, created.id, customerInput('PERM-1'))).statusCode).toBe(403);
      // The permission check runs before the body is read: an invalid body is still 403.
      expect((await convert(editor, created.id, {})).statusCode).toBe(403);
      expect((await storedLead(created.id))?.customerId).toBeNull();

      const manager = await signInWithRole(app, admin, 'Manager');
      expect((await convert(manager, created.id, customerInput('PERM-1'))).statusCode).toBe(200);
    });
  });

  describe('isolation and permissions', () => {
    it('company B cannot see, change, move or convert company A’s lead', async () => {
      const a = await addLead(admin, lead('Secret Lead', { companyName: 'SecretCo' }));
      const b = await signUpAdmin(app, 'Intruder Leads Co');
      const bNew = stage('New', await stagesOf(b));
      expect((await b.browser.get(`${BASE}/${a.id}`)).statusCode).toBe(404);
      expect((await patch(b, a.id, lead('Mine'))).statusCode).toBe(404);
      expect((await move(b, a.id, bNew.id)).statusCode).toBe(404);
      expect((await convert(b, a.id, customerInput('STEAL'))).statusCode).toBe(404);
      expect((await b.browser.get(`${BASE}/${a.id}/timeline`)).statusCode).toBe(404);
      expect(await storedLead(a.id)).toMatchObject({
        personName: 'Secret Lead',
        stageId: stage('New').id,
        customerId: null,
      });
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
      expect(row?.stageId).toBe(stage('New', await stagesOf(b)).id);
    });

    it('Staff has no lead rights; anonymous is 401', async () => {
      const staff = await signInWithRole(app, admin, 'Staff');
      const saved = await addLead(admin, lead('Staff Cannot'));
      expect((await staff.browser.get(BASE)).statusCode).toBe(403);
      expect((await staff.browser.get(`${BASE}/${saved.id}`)).statusCode).toBe(403);
      expect((await staff.browser.post(BASE, lead('No'))).statusCode).toBe(403);
      expect((await patch(staff, saved.id, bodyOf(saved))).statusCode).toBe(403);
      expect((await move(staff, saved.id, stage('Won').id)).statusCode).toBe(403);
      expect((await new Browser(app).get(BASE)).statusCode).toBe(401);
    });

    it('view only: read yes; edit and the board move no', async () => {
      await addRole(admin, 'Lead Viewer', ['crm.lead.view']);
      const viewer = await signInWithRole(app, admin, 'Lead Viewer');
      const created = await addLead(admin, lead('Viewed'));
      expect((await viewer.browser.get(`${BASE}/${created.id}`)).statusCode).toBe(200);
      expect((await patch(viewer, created.id, bodyOf(created, { notes: 'x' }))).statusCode).toBe(
        403,
      );
      expect((await move(viewer, created.id, stage('Won').id)).statusCode).toBe(403);
      expect((await storedLead(created.id))?.stageId).toBe(stage('New').id);
      expect(await audits('crm.lead.stage', created.id)).toHaveLength(0);
    });
  });
});
