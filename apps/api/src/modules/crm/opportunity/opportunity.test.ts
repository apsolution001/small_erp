/**
 * CRM opportunities (pipeline): CRUD, exactly one of lead / customer, references (unknown / other
 * company / inactive / converted lead, kept when unchanged), the owner rule, stage moves and
 * `closed_at`, list filters / search / sort, Excel export, isolation and permissions. The pure
 * helpers (`closedAtFor`, `normaliseMoney`) are unit tested without a database.
 */
import {
  apiErrorBodySchema,
  customerSchema,
  opportunityListResponseSchema,
  opportunitySchema,
  optionsResponseSchema,
  type Opportunity,
  type OpportunityInput,
} from '@erp/shared';
import { and, eq } from 'drizzle-orm';
import type { FastifyInstance, LightMyRequestResponse } from 'fastify';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { auditLog, leads, opportunities, user } from '../../../db/schema/index.js';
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
import { closedAtFor, normaliseMoney } from './opportunity.service.js';

const BASE = '/api/crm/opportunities';
const CUSTOMERS = '/api/masters/customers';
const UNKNOWN_ID = '00000000-0000-4000-8000-000000000000';

function errorOf(response: LightMyRequestResponse) {
  return apiErrorBodySchema.parse(response.json()).error;
}

function fieldsOf(response: LightMyRequestResponse) {
  return errorOf(response).details?.fields as { path: string; code?: string; message: string }[];
}

describe('opportunity helpers', () => {
  const now = new Date('2026-12-09T10:00:00Z');
  const earlier = new Date('2026-12-01T10:00:00Z');

  it('closedAtFor: open → null, new close → now, unchanged close keeps the saved time', () => {
    expect(closedAtFor('NEW', null, now)).toBeNull();
    expect(closedAtFor('WON', null, now)).toBe(now);
    expect(closedAtFor('PROPOSAL', { stage: 'WON', closedAt: earlier }, now)).toBeNull();
    expect(closedAtFor('WON', { stage: 'WON', closedAt: earlier }, now)).toBe(earlier);
    expect(closedAtFor('LOST', { stage: 'WON', closedAt: earlier }, now)).toBe(now);
    expect(closedAtFor('LOST', { stage: 'NEGOTIATION', closedAt: null }, now)).toBe(now);
  });

  it('normaliseMoney prints like numeric(15,2)', () => {
    expect(normaliseMoney('0')).toBe('0.00');
    expect(normaliseMoney('007.5')).toBe('7.50');
    expect(normaliseMoney('1500.25')).toBe('1500.25');
    expect(normaliseMoney('9999999999999.99')).toBe('9999999999999.99');
  });
});

describe.skipIf(testDatabaseUrl() === null)('CRM opportunities (needs the test database)', () => {
  let tdb: TestDatabase;
  let app: FastifyInstance;
  let admin: SignedInUser;
  let ownerId: string;
  let acme: string;

  beforeAll(async () => {
    tdb = await acquireTestDatabase();
    app = await buildTestApp({ deps: { db: tdb.handle } });
    admin = await signUpAdmin(app, 'Pipeline Co');
    ownerId = admin.session.user.id;
    acme = await customer(admin, 'ACME', 'Acme Traders');
  }, DB_HOOK_TIMEOUT_MS);

  afterAll(async () => {
    await app.close();
    await tdb.release();
  });

  async function customer(as: SignedInUser, code: string, name: string): Promise<string> {
    const response = await as.browser.post(CUSTOMERS, { code, name, billing: { stateCode: '27' } });
    expect(response.statusCode, response.body).toBe(201);
    return customerSchema.parse(response.json()).id;
  }

  /** Leads are seeded straight into the company (the Leads API is its own module). */
  async function lead(
    as: SignedInUser,
    personName: string,
    converted: { customerId: string } | null = null,
  ): Promise<string> {
    const companyId = as.session.company.id;
    const userId = as.session.user.id;
    const [row] = await withTenant(tdb.db, companyId, (t) =>
      t.tx
        .insert(leads)
        .values({
          companyId,
          personName,
          source: 'PHONE',
          status: converted ? 'CONVERTED' : 'NEW',
          convertedCustomerId: converted?.customerId ?? null,
          createdBy: userId,
          updatedBy: userId,
        })
        .returning({ id: leads.id }),
    );
    if (!row) throw new Error('lead insert returned no row');
    return row.id;
  }

  function input(overrides: Partial<OpportunityInput> = {}): OpportunityInput {
    return { title: 'Steel order', customerId: acme, ownerId, ...overrides };
  }

  async function create(as: SignedInUser, body: OpportunityInput): Promise<Opportunity> {
    const response = await as.browser.post(BASE, body);
    expect(response.statusCode, response.body).toBe(201);
    return opportunitySchema.parse(response.json());
  }

  function patch(as: SignedInUser, id: string, body: OpportunityInput) {
    return as.browser.request({ method: 'PATCH', url: `${BASE}/${id}`, payload: body });
  }

  function moveStage(as: SignedInUser, id: string, stage: string) {
    return as.browser.request({
      method: 'PATCH',
      url: `${BASE}/${id}/stage`,
      payload: { stage },
    });
  }

  function auditsOf(action: string, entityId: string) {
    return tdb.db
      .select()
      .from(auditLog)
      .where(and(eq(auditLog.action, action), eq(auditLog.entityId, entityId)));
  }

  describe('create, read, update', () => {
    it('creates for a customer with refs embedded and the value normalised, audited', async () => {
      const created = await create(
        admin,
        input({
          title: ' Annual steel ',
          expectedValue: '0150000.5',
          expectedCloseDate: '2027-01-31',
          notes: ' call back ',
        }),
      );
      expect(created).toMatchObject({
        title: 'Annual steel',
        lead: null,
        customer: { id: acme, code: 'ACME', name: 'Acme Traders' },
        stage: 'NEW',
        expectedValue: '150000.50',
        expectedCloseDate: '2027-01-31',
        owner: { id: ownerId, name: admin.session.user.name },
        notes: 'call back',
        closedAt: null,
      });
      expect((await admin.browser.get(`${BASE}/${created.id}`)).json()).toEqual(created);
      const [audit] = await auditsOf('crm.opportunity.create', created.id);
      expect(audit).toMatchObject({
        userId: ownerId,
        companyId: admin.session.company.id,
        changes: {
          title: { to: 'Annual steel' },
          customerId: { to: acme },
          expectedValue: { to: '150000.50' },
          stage: { to: 'NEW' },
        },
      });
    });

    it('creates for an open lead; defaults: stage NEW, value 0, no close date', async () => {
      const leadId = await lead(admin, 'Priya Mehta');
      const created = await create(admin, { title: 'Lead deal', leadId, ownerId });
      expect(created).toMatchObject({
        lead: { id: leadId, personName: 'Priya Mehta' },
        customer: null,
        stage: 'NEW',
        expectedValue: '0.00',
        expectedCloseDate: null,
      });
    });

    it('needs exactly one of lead or customer; validates fields', async () => {
      const leadId = await lead(admin, 'Both Ways');
      const both = await admin.browser.post(BASE, input({ leadId }));
      expect(both.statusCode).toBe(400);
      expect(fieldsOf(both)).toEqual([
        expect.objectContaining({
          path: 'leadId',
          message: 'Choose a lead or a customer (one of them).',
        }),
      ]);
      const neither = await admin.browser.post(BASE, { title: 'X', ownerId });
      expect(fieldsOf(neither).map((f) => f.path)).toEqual(['leadId']);

      const bad = await admin.browser.post(BASE, {
        title: '',
        customerId: acme,
        ownerId: 'x',
        stage: 'MAYBE',
        expectedValue: '-5',
        expectedCloseDate: '31-01-2027',
      });
      expect(bad.statusCode).toBe(400);
      expect(
        fieldsOf(bad)
          .map((f) => f.path)
          .sort(),
      ).toEqual(['expectedCloseDate', 'expectedValue', 'ownerId', 'stage', 'title']);
    });

    it('updates with the full input, audits only changed fields', async () => {
      const created = await create(admin, input({ title: 'Upd deal', expectedValue: '100' }));
      const response = await patch(
        admin,
        created.id,
        input({ title: 'Upd deal', expectedValue: '100.00', expectedCloseDate: '2027-02-01' }),
      );
      expect(response.statusCode, response.body).toBe(200);
      await patch(
        admin,
        created.id,
        input({ title: 'Upd deal', expectedValue: '100', expectedCloseDate: '2027-02-01' }),
      );
      const audits = await auditsOf('crm.opportunity.update', created.id);
      expect(audits).toHaveLength(1);
      expect(audits[0]?.changes).toEqual({
        expectedCloseDate: { from: null, to: '2027-02-01' },
      });
    });

    it('may switch from a lead to a customer', async () => {
      const leadId = await lead(admin, 'Switcher');
      const created = await create(admin, { title: 'Switch', leadId, ownerId });
      const response = await patch(admin, created.id, input({ title: 'Switch' }));
      expect(response.statusCode, response.body).toBe(200);
      expect(opportunitySchema.parse(response.json())).toMatchObject({
        lead: null,
        customer: { id: acme },
      });
    });

    it('an unknown or malformed id is 404', async () => {
      expect((await admin.browser.get(`${BASE}/not-a-uuid`)).statusCode).toBe(404);
      expect((await admin.browser.get(`${BASE}/${UNKNOWN_ID}`)).statusCode).toBe(404);
      expect((await patch(admin, UNKNOWN_ID, input())).statusCode).toBe(404);
      expect((await moveStage(admin, UNKNOWN_ID, 'WON')).statusCode).toBe(404);
    });
  });

  describe('references', () => {
    let stranger: SignedInUser;

    beforeAll(async () => {
      stranger = await signUpAdmin(app, 'Pipeline Stranger Co');
    }, DB_HOOK_TIMEOUT_MS);

    it('refuses an unknown or another company’s lead, customer and owner as not found', async () => {
      const theirLead = await lead(stranger, 'Their Lead');
      const theirCustomer = await customer(stranger, 'THEIRS', 'Their Customer');
      for (const body of [
        { title: 'X', leadId: UNKNOWN_ID, ownerId },
        { title: 'X', leadId: theirLead, ownerId },
      ]) {
        const response = await admin.browser.post(BASE, body);
        expect(fieldsOf(response)).toEqual([
          {
            path: 'leadId',
            code: 'reference_not_found',
            message: 'Lead not found. Choose one from the list.',
          },
        ]);
      }
      const foreignCustomer = await admin.browser.post(BASE, input({ customerId: theirCustomer }));
      expect(fieldsOf(foreignCustomer)).toEqual([
        expect.objectContaining({ path: 'customerId', code: 'reference_not_found' }),
      ]);

      // Customer and owner wrong together: both reported at once.
      const both = await admin.browser.post(
        BASE,
        input({ customerId: UNKNOWN_ID, ownerId: stranger.session.user.id }),
      );
      expect(fieldsOf(both)).toEqual([
        expect.objectContaining({ path: 'customerId', code: 'reference_not_found' }),
        {
          path: 'ownerId',
          code: 'reference_not_found',
          message: 'Owner not found. Choose one from the list.',
        },
      ]);
    });

    it('refuses a converted lead with a message naming its customer', async () => {
      const convertedTo = await customer(admin, 'CONV1', 'Converted Buyer');
      const leadId = await lead(admin, 'Ramesh Iyer', { customerId: convertedTo });
      const response = await admin.browser.post(BASE, { title: 'Late', leadId, ownerId });
      expect(response.statusCode).toBe(400);
      expect(fieldsOf(response)).toEqual([
        {
          path: 'leadId',
          code: 'lead_converted',
          message:
            'Lead Ramesh Iyer is already converted to customer CONV1. Choose the customer instead.',
        },
      ]);

      // Switching an existing opportunity to a converted lead is refused too.
      const created = await create(admin, input({ title: 'Was customer' }));
      const switched = await patch(admin, created.id, { title: 'Was customer', leadId, ownerId });
      expect(fieldsOf(switched).map((f) => f.code)).toEqual(['lead_converted']);
    });

    it('keeps a saved lead after it is converted (the opportunity stays editable)', async () => {
      const leadId = await lead(admin, 'Later Converted');
      const created = await create(admin, { title: 'Keep lead', leadId, ownerId });
      const convertedTo = await customer(admin, 'CONV2', 'Later Buyer');
      await withTenant(tdb.db, admin.session.company.id, (t) =>
        t.tx
          .update(leads)
          .set({ status: 'CONVERTED', convertedCustomerId: convertedTo })
          .where(eq(leads.id, leadId)),
      );
      const kept = await patch(admin, created.id, { title: 'Keep lead 2', leadId, ownerId });
      expect(kept.statusCode, kept.body).toBe(200);
    });

    it('refuses an inactive customer or owner; keeps saved ones that became inactive', async () => {
      const closed = await customer(admin, 'CLOSEDO', 'Closed Buyer');
      const created = await create(admin, input({ title: 'Inactive refs', customerId: closed }));
      await admin.browser.post(`${CUSTOMERS}/${closed}/deactivate`);
      const inactive = await admin.browser.post(BASE, input({ customerId: closed }));
      expect(fieldsOf(inactive)).toEqual([
        {
          path: 'customerId',
          code: 'reference_inactive',
          message: 'Customer CLOSEDO is inactive. Choose an active one.',
        },
      ]);

      const seller = await signInWithRole(app, admin, 'Manager', 'Sunil Seller');
      const withSeller = await create(admin, input({ title: 'Seller deal', ownerId: seller.id }));
      await tdb.db.update(user).set({ isActive: false }).where(eq(user.id, seller.id));
      const inactiveOwner = await admin.browser.post(BASE, input({ ownerId: seller.id }));
      expect(fieldsOf(inactiveOwner)).toEqual([
        {
          path: 'ownerId',
          code: 'reference_inactive',
          message: 'Owner Sunil Seller is inactive. Choose an active one.',
        },
      ]);

      const keptCustomer = await patch(
        admin,
        created.id,
        input({ title: 'Inactive refs 2', customerId: closed }),
      );
      expect(keptCustomer.statusCode, keptCustomer.body).toBe(200);
      const keptOwner = await patch(
        admin,
        withSeller.id,
        input({ title: 'Seller deal 2', ownerId: seller.id }),
      );
      expect(keptOwner.statusCode, keptOwner.body).toBe(200);
      expect(opportunitySchema.parse(keptOwner.json()).owner).toEqual({
        id: seller.id,
        name: 'Sunil Seller',
      });
    });
  });

  describe('stage and closed_at', () => {
    it('WON / LOST set closed_at, an open stage clears it; same stage is a no-op', async () => {
      const created = await create(admin, input({ title: 'Stage deal' }));
      const before = Date.now();
      const won = opportunitySchema.parse((await moveStage(admin, created.id, 'WON')).json());
      expect(won.stage).toBe('WON');
      expect(won.closedAt).not.toBeNull();
      const closedAt = Date.parse(won.closedAt ?? '');
      expect(closedAt).toBeGreaterThanOrEqual(before - 1000);
      expect(closedAt).toBeLessThanOrEqual(Date.now() + 1000);

      const again = opportunitySchema.parse((await moveStage(admin, created.id, 'WON')).json());
      expect(again.closedAt).toBe(won.closedAt);
      const stageAudits = await auditsOf('crm.opportunity.stage', created.id);
      expect(stageAudits).toHaveLength(1);
      expect(stageAudits[0]?.changes).toMatchObject({
        stage: { from: 'NEW', to: 'WON' },
        closedAt: { from: null, to: won.closedAt },
      });

      const reopened = opportunitySchema.parse(
        (await moveStage(admin, created.id, 'NEGOTIATION')).json(),
      );
      expect(reopened).toMatchObject({ stage: 'NEGOTIATION', closedAt: null });

      const lost = opportunitySchema.parse((await moveStage(admin, created.id, 'LOST')).json());
      expect(lost.closedAt).not.toBeNull();
      expect((await moveStage(admin, created.id, 'MAYBE')).statusCode).toBe(400);
    });

    it('the full save sets, keeps and clears closed_at the same way', async () => {
      const created = await create(admin, input({ title: 'Born won', stage: 'WON' }));
      expect(created.closedAt).not.toBeNull();
      const kept = opportunitySchema.parse(
        (await patch(admin, created.id, input({ title: 'Born won!', stage: 'WON' }))).json(),
      );
      expect(kept.closedAt).toBe(created.closedAt);
      const reopened = opportunitySchema.parse(
        (await patch(admin, created.id, input({ title: 'Born won!', stage: 'PROPOSAL' }))).json(),
      );
      expect(reopened.closedAt).toBeNull();
      const [row] = await tdb.db
        .select()
        .from(opportunities)
        .where(eq(opportunities.id, created.id));
      expect(row?.closedAt).toBeNull();
    });
  });

  describe('list and export', () => {
    let lister: SignedInUser;
    let sellerId: string;

    beforeAll(async () => {
      lister = await signUpAdmin(app, 'Pipeline List Co');
      const listerId = lister.session.user.id;
      sellerId = (await signInWithRole(app, lister, 'Manager', 'Meera Sales')).id;
      const north = await customer(lister, 'NORTH', 'Northern Mills');
      const leadId = await lead(lister, 'Kavita Rao');
      const rows: OpportunityInput[] = [
        { title: 'Alpha pumps', customerId: north, ownerId: listerId, expectedValue: '500' },
        {
          title: 'Beta valves',
          customerId: north,
          ownerId: sellerId,
          stage: 'PROPOSAL',
          expectedValue: '1500',
          expectedCloseDate: '2027-03-01',
        },
        {
          title: '=Gamma, "big"',
          leadId,
          ownerId: sellerId,
          stage: 'WON',
          expectedValue: '99.5',
          expectedCloseDate: '2027-01-15',
        },
        { title: 'Delta drums', customerId: north, ownerId: listerId, stage: 'LOST' },
        { title: 'Echo belts', customerId: north, ownerId: listerId, stage: 'NEGOTIATION' },
      ];
      for (const body of rows) await create(lister, body);
    }, DB_HOOK_TIMEOUT_MS);

    const titles = async (as: SignedInUser, query: string) =>
      opportunityListResponseSchema
        .parse((await as.browser.get(`${BASE}?${query}`)).json())
        .items.map((o) => o.title);

    it('filters by stage and owner, with a matching total', async () => {
      expect(await titles(lister, 'stage=WON')).toEqual(['=Gamma, "big"']);
      const bySeller = opportunityListResponseSchema.parse(
        (await lister.browser.get(`${BASE}?ownerId=${sellerId}&sort=title`)).json(),
      );
      expect(bySeller.total).toBe(2);
      expect(bySeller.items.map((o) => o.title)).toEqual(['=Gamma, "big"', 'Beta valves']);
      expect((await lister.browser.get(`${BASE}?stage=OPEN`)).statusCode).toBe(400);
      expect((await lister.browser.get(`${BASE}?sort=owner`)).statusCode).toBe(400);
    });

    it('searches title, customer name and lead person name', async () => {
      expect(await titles(lister, 'q=valves')).toEqual(['Beta valves']);
      expect(await titles(lister, 'q=kavita')).toEqual(['=Gamma, "big"']);
      const byCustomer = opportunityListResponseSchema.parse(
        (await lister.browser.get(`${BASE}?q=northern&pageSize=2`)).json(),
      );
      expect(byCustomer.total).toBe(4);
      expect(byCustomer.items).toHaveLength(2);
    });

    it('sorts stage in pipeline order, value numerically, close date', async () => {
      expect(await titles(lister, 'sort=stage')).toEqual([
        'Alpha pumps',
        'Beta valves',
        'Echo belts',
        '=Gamma, "big"',
        'Delta drums',
      ]);
      expect((await titles(lister, 'sort=expectedValue&dir=desc')).slice(0, 2)).toEqual([
        'Beta valves',
        'Alpha pumps',
      ]);
      expect((await titles(lister, 'sort=expectedCloseDate')).slice(0, 2)).toEqual([
        '=Gamma, "big"',
        'Beta valves',
      ]);
    });

    it('exports every page of the filters as Excel with stage labels, audited', async () => {
      const response = await lister.browser.get(`${BASE}/export?sort=stage`);
      expect(response.statusCode).toBe(200);
      expect(response.headers['content-type']).toMatch(/spreadsheetml\.sheet/);
      expect(response.headers['content-disposition']).toMatch(
        /attachment; filename="opportunities-\d{4}-\d{2}-\d{2}\.xlsx"/,
      );
      const rows = await readXlsxRows(response.rawPayload);
      expect(rows[0]).toEqual([
        'Title',
        'Lead',
        'Customer code',
        'Customer',
        'Stage',
        'Expected value',
        'Expected close date',
        'Owner',
        'Notes',
        'Closed at',
      ]);
      expect(rows).toHaveLength(1 + 5);
      // Expected value is a number cell ('500.00' reads back as 500).
      expect(rows[1]?.slice(0, 8)).toEqual([
        'Alpha pumps',
        '',
        'NORTH',
        'Northern Mills',
        'New',
        '500',
        '',
        lister.session.user.name,
      ]);
      // A formula-looking title is plain text (cells are never written as formulas).
      expect(rows[4]?.slice(0, 9)).toEqual([
        '=Gamma, "big"',
        'Kavita Rao',
        '',
        '',
        'Won',
        '99.5',
        '2027-01-15',
        'Meera Sales',
        '',
      ]);
      expect(rows[4]?.[9]).toMatch(/^\d{4}-\d{2}-\d{2}T/);

      const won = await lister.browser.get(`${BASE}/export?stage=WON`);
      expect(await readXlsxRows(won.rawPayload)).toHaveLength(2);
      const audits = await tdb.db
        .select()
        .from(auditLog)
        .where(
          and(
            eq(auditLog.action, 'crm.opportunity.export'),
            eq(auditLog.companyId, lister.session.company.id),
          ),
        );
      const exported = audits.map((audit) => audit.changes);
      expect(exported).toHaveLength(2);
      expect(exported).toContainEqual({
        rows: 5,
        filters: { q: null, stage: null, ownerId: null, sort: 'stage', dir: 'asc' },
      });
      expect(exported).toContainEqual({
        rows: 1,
        filters: { q: null, stage: 'WON', ownerId: null, sort: null, dir: 'asc' },
      });
    });
  });

  describe('isolation and permissions', () => {
    it('company B cannot see or change company A’s opportunity', async () => {
      const a = await create(admin, input({ title: 'Secret deal' }));
      const b = await signUpAdmin(app, 'Intruder Pipeline Co');
      const bCustomer = await customer(b, 'BCUST', 'B Customer');
      const bInput = { title: 'Mine', customerId: bCustomer, ownerId: b.session.user.id };
      expect((await b.browser.get(`${BASE}/${a.id}`)).statusCode).toBe(404);
      expect((await patch(b, a.id, bInput)).statusCode).toBe(404);
      expect((await moveStage(b, a.id, 'LOST')).statusCode).toBe(404);
      const list = opportunityListResponseSchema.parse(
        (await b.browser.get(`${BASE}?ownerId=${ownerId}`)).json(),
      );
      expect(list.total).toBe(0);
      const exported = await b.browser.get(`${BASE}/export`);
      expect((await readXlsxRows(exported.rawPayload)).flat()).not.toContain('Secret deal');
    });

    it('options: any signed-in user of the company, title search, include, no other company', async () => {
      const target = await create(admin, input({ title: 'Options Zeta deal', stage: 'LOST' }));
      const staff = await signInWithRole(app, admin, 'Staff');
      const options = optionsResponseSchema.parse(
        (await staff.browser.get(`${BASE}/options?q=zeta`)).json(),
      );
      expect(options.items).toEqual([
        { id: target.id, code: null, name: 'Options Zeta deal', isActive: true },
      ]);
      const b = await signUpAdmin(app, 'Options Pipeline Co');
      const fromB = optionsResponseSchema.parse(
        (await b.browser.get(`${BASE}/options?include=${target.id}`)).json(),
      );
      expect(fromB.items.map((item) => item.id)).not.toContain(target.id);
      expect((await new Browser(app).get(`${BASE}/options`)).statusCode).toBe(401);
    });

    it('a company_id in the body is ignored', async () => {
      const b = await signUpAdmin(app, 'Sneaky Pipeline Co');
      const bCustomer = await customer(b, 'SNEAKO', 'Sneak Customer');
      const created = await create(b, {
        title: 'Sneak',
        customerId: bCustomer,
        ownerId: b.session.user.id,
        ...{ companyId: admin.session.company.id, company_id: admin.session.company.id },
      });
      const [row] = await tdb.db
        .select()
        .from(opportunities)
        .where(eq(opportunities.id, created.id));
      expect(row?.companyId).toBe(b.session.company.id);
    });

    it('Staff (no CRM permissions) is refused; anonymous is 401', async () => {
      const staff = await signInWithRole(app, admin, 'Staff');
      const target = await create(admin, input({ title: 'Staff target' }));
      expect((await staff.browser.get(BASE)).statusCode).toBe(403);
      expect((await staff.browser.get(`${BASE}/${target.id}`)).statusCode).toBe(403);
      expect((await staff.browser.post(BASE, input())).statusCode).toBe(403);
      expect((await patch(staff, target.id, input())).statusCode).toBe(403);
      expect((await moveStage(staff, target.id, 'WON')).statusCode).toBe(403);
      expect((await staff.browser.get(`${BASE}/export`)).statusCode).toBe(403);
      expect((await new Browser(app).get(BASE)).statusCode).toBe(401);
    });

    it('a view + create role may not edit, move stages or export; Manager may', async () => {
      const role = await admin.browser.post('/api/settings/roles', {
        name: 'Pipeline Clerk',
        permissions: ['crm.opportunity.view', 'crm.opportunity.create'],
      });
      expect(role.statusCode, role.body).toBe(201);
      const clerk = await signInWithRole(app, admin, 'Pipeline Clerk');
      const created = await create(clerk, input({ title: 'Clerk deal' }));
      expect((await clerk.browser.get(`${BASE}/${created.id}`)).statusCode).toBe(200);
      expect((await patch(clerk, created.id, input({ title: 'X' }))).statusCode).toBe(403);
      expect((await moveStage(clerk, created.id, 'WON')).statusCode).toBe(403);
      expect((await clerk.browser.get(`${BASE}/export`)).statusCode).toBe(403);

      const manager = await signInWithRole(app, admin, 'Manager');
      expect((await moveStage(manager, created.id, 'WON')).statusCode).toBe(200);
      expect(
        (await patch(manager, created.id, input({ title: 'Y', stage: 'WON' }))).statusCode,
      ).toBe(200);
      expect((await manager.browser.get(`${BASE}/export`)).statusCode).toBe(200);
    });
  });
});
