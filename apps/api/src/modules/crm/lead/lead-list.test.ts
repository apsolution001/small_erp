/**
 * CRM Leads list, options and Excel export (owner 2026-12-23: leads carry a company stage, a title
 * and an optional existing customer): paging and sorting (incl. by pipeline stage), the filters
 * (stageId, stageKind, source, assignee, customer), search (title, person, company, mobile, email),
 * the dropdown ("title — person", open leads only, `include` for a closed one), the Excel columns
 * with Stage and customer, audit, isolation and permissions.
 */
import {
  leadListResponseSchema,
  leadStageListResponseSchema,
  optionsResponseSchema,
  type Lead,
  type LeadInput,
  type LeadStage,
} from '@erp/shared';
import { and, eq } from 'drizzle-orm';
import type { FastifyInstance } from 'fastify';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { Browser } from '../../../core/auth/test-support.js';
import { readXlsxRows } from '../../../core/export/test-support.js';
import { buildTestApp } from '../../../core/testing.js';
import { auditLog } from '../../../db/schema/index.js';
import {
  acquireTestDatabase,
  DB_HOOK_TIMEOUT_MS,
  testDatabaseUrl,
  type TestDatabase,
} from '../../../db/testing/test-database.js';
import {
  signInWithRole,
  signUpAdmin,
  type SignedInUser,
} from '../../settings/users/test-support.js';
import { addCompanyUser, addCustomer, addLead, addRole } from './test-support.js';

const BASE = '/api/crm/leads';

const EXPORT_HEADERS = [
  'Title',
  'Person name',
  'Company name',
  'Mobile',
  'Email',
  'Source',
  'Stage',
  'Customer code',
  'Customer',
  'Expected value',
  'Expected close date',
  'Assigned to',
  'Notes',
  'Closed at',
  'Created at',
];

function lead(personName: string, overrides: Partial<LeadInput> = {}): LeadInput {
  return { personName, source: 'PHONE', ...overrides };
}

describe.skipIf(testDatabaseUrl() === null)('CRM leads list (needs the test database)', () => {
  let tdb: TestDatabase;
  let app: FastifyInstance;
  let owner: SignedInUser;
  let stages: LeadStage[];
  let ravi: string;
  let customerId: string;
  let seeded: Record<'anil' | 'bina' | 'chetan' | 'deepa', Lead>;

  const stage = (name: string): LeadStage => {
    const found = stages.find((row) => row.name === name);
    if (!found) throw new Error(`No stage ${name}`);
    return found;
  };

  beforeAll(async () => {
    tdb = await acquireTestDatabase();
    app = await buildTestApp({ deps: { db: tdb.handle } });
    owner = await signUpAdmin(app, 'Lead List Co');
    stages = leadStageListResponseSchema.parse(
      (await owner.browser.get('/api/crm/lead-stages')).json(),
    ).items;
    ravi = await addCompanyUser(owner, 'Ravi List');
    customerId = (await addCustomer(owner, 'DEEPA')).id;
    seeded = {
      anil: await addLead(
        owner,
        lead('Anil Kumar', {
          title: 'MS rods 500 kg',
          companyName: 'Zenith Steel',
          source: 'WALK_IN',
          expectedValue: '1000',
        }),
      ),
      bina: await addLead(
        owner,
        lead('bina Shah', {
          companyName: 'Alpha Pipes',
          assignedToId: ravi,
          mobile: '9822012345',
          stageId: stage('Qualified').id,
          expectedValue: '2500.50',
        }),
      ),
      chetan: await addLead(
        owner,
        lead('Chetan Rao', { email: 'chetan@rao.in', stageId: stage('Won').id }),
      ),
      deepa: await addLead(
        owner,
        lead('Deepa Iyer', {
          title: 'Pipes order',
          source: 'WEBSITE',
          assignedToId: ravi,
          customerId,
          stageId: stage('Lost').id,
          expectedCloseDate: '2027-02-15',
        }),
      ),
    };
  }, DB_HOOK_TIMEOUT_MS);

  afterAll(async () => {
    await app.close();
    await tdb.release();
  });

  async function list(query: string, as: SignedInUser = owner) {
    const response = await as.browser.get(`${BASE}${query}`);
    expect(response.statusCode, response.body).toBe(200);
    return leadListResponseSchema.parse(response.json());
  }

  const names = (page: { items: Lead[] }) => page.items.map((item) => item.personName);

  describe('list', () => {
    it('pages with a full total and sorts by person name (case-insensitive)', async () => {
      const first = await list('?sort=personName&pageSize=2');
      expect(first.total).toBe(4);
      expect(names(first)).toEqual(['Anil Kumar', 'bina Shah']);
      expect(names(await list('?sort=personName&pageSize=2&page=2'))).toEqual([
        'Chetan Rao',
        'Deepa Iyer',
      ]);
    });

    it('sorts by pipeline stage (stage order, not name) and by expected value', async () => {
      expect(names(await list('?sort=stage&dir=asc'))).toEqual([
        'Anil Kumar',
        'bina Shah',
        'Chetan Rao',
        'Deepa Iyer',
      ]);
      expect(names(await list('?sort=stage&dir=desc'))).toEqual([
        'Deepa Iyer',
        'Chetan Rao',
        'bina Shah',
        'Anil Kumar',
      ]);
      expect(names(await list('?sort=expectedValue&dir=desc&pageSize=2'))).toEqual([
        'bina Shah',
        'Anil Kumar',
      ]);
    });

    it('answers each row with its stage, customer and deal fields', async () => {
      const [deepa] = (await list(`?customerId=${customerId}`)).items;
      expect(deepa).toMatchObject({
        id: seeded.deepa.id,
        title: 'Pipes order',
        stage: { id: stage('Lost').id, name: 'Lost', kind: 'LOST' },
        customer: { id: customerId, code: 'DEEPA' },
        expectedCloseDate: '2027-02-15',
        assignedTo: { id: ravi, name: 'Ravi List' },
      });
      expect(deepa?.closedAt).not.toBeNull();
    });

    it('filters by stage, stage kind, source, assignee and customer', async () => {
      expect(names(await list(`?stageId=${stage('Qualified').id}`))).toEqual(['bina Shah']);
      expect(names(await list('?stageKind=OPEN&sort=personName'))).toEqual([
        'Anil Kumar',
        'bina Shah',
      ]);
      expect(names(await list('?stageKind=WON'))).toEqual(['Chetan Rao']);
      expect(names(await list('?stageKind=LOST'))).toEqual(['Deepa Iyer']);
      expect((await list('?stageKind=OPEN')).total).toBe(2);
      expect(names(await list('?source=WALK_IN'))).toEqual(['Anil Kumar']);
      expect(names(await list(`?assignedToId=${ravi}&sort=personName`))).toEqual([
        'bina Shah',
        'Deepa Iyer',
      ]);
      expect(names(await list(`?customerId=${customerId}`))).toEqual(['Deepa Iyer']);
      expect(names(await list(`?stageKind=OPEN&assignedToId=${ravi}`))).toEqual(['bina Shah']);
      expect((await owner.browser.get(`${BASE}?stageKind=CONVERTED`)).statusCode).toBe(400);
      expect((await owner.browser.get(`${BASE}?stageId=nope`)).statusCode).toBe(400);
    });

    it('searches title, person name, company name, mobile and email; wildcards are literal', async () => {
      expect(names(await list('?q=rods'))).toEqual(['Anil Kumar']);
      expect(names(await list('?q=pipes&sort=personName'))).toEqual(['bina Shah', 'Deepa Iyer']);
      expect(names(await list('?q=zenith'))).toEqual(['Anil Kumar']);
      expect(names(await list('?q=98220'))).toEqual(['bina Shah']);
      expect(names(await list('?q=chetan%40'))).toEqual(['Chetan Rao']);
      expect((await list('?q=%25')).total).toBe(0);
    });
  });

  describe('options', () => {
    it('offers open leads only, labelled "title — person" (code = company name)', async () => {
      const response = await owner.browser.get(`${BASE}/options`);
      expect(response.statusCode).toBe(200);
      const options = optionsResponseSchema.parse(response.json());
      expect(options.items).toEqual([
        {
          id: seeded.anil.id,
          code: 'Zenith Steel',
          name: 'MS rods 500 kg — Anil Kumar',
          isActive: true,
        },
        { id: seeded.bina.id, code: 'Alpha Pipes', name: 'bina Shah', isActive: true },
      ]);
    });

    it('include adds a closed (Won / Lost) lead, marked inactive', async () => {
      const included = optionsResponseSchema.parse(
        (await owner.browser.get(`${BASE}/options?q=anil&include=${seeded.deepa.id}`)).json(),
      );
      expect(included.items).toEqual(
        expect.arrayContaining([
          expect.objectContaining({
            id: seeded.deepa.id,
            name: 'Pipes order — Deepa Iyer',
            isActive: false,
          }),
          expect.objectContaining({ id: seeded.anil.id, isActive: true }),
        ]),
      );
    });

    it('any signed-in user may use the dropdown (Staff too); anonymous is 401', async () => {
      const staff = await signInWithRole(app, owner, 'Staff');
      expect((await staff.browser.get(`${BASE}/options`)).statusCode).toBe(200);
      expect((await new Browser(app).get(`${BASE}/options`)).statusCode).toBe(401);
    });
  });

  describe('export', () => {
    it('exports every row of the current filters as Excel with Stage and customer, audited', async () => {
      const response = await owner.browser.get(
        `${BASE}/export?assignedToId=${ravi}&sort=personName`,
      );
      expect(response.statusCode).toBe(200);
      expect(response.headers['content-type']).toMatch(/spreadsheetml\.sheet/);
      expect(response.headers['content-disposition']).toMatch(
        /attachment; filename="leads-\d{4}-\d{2}-\d{2}\.xlsx"/,
      );
      const rows = await readXlsxRows(response.rawPayload);
      expect(rows[0]).toEqual(EXPORT_HEADERS);
      expect(rows).toHaveLength(3);
      expect(rows[1]?.slice(0, 13)).toEqual([
        '',
        'bina Shah',
        'Alpha Pipes',
        '9822012345',
        '',
        'Phone',
        'Qualified',
        '',
        '',
        '2500.5',
        '',
        'Ravi List',
        '',
      ]);
      expect(rows[2]?.slice(0, 12)).toEqual([
        'Pipes order',
        'Deepa Iyer',
        '',
        '',
        '',
        'Website',
        'Lost',
        'DEEPA',
        'Customer DEEPA',
        '0',
        '2027-02-15',
        'Ravi List',
      ]);
      expect(rows[2]?.[13]).not.toBe('');
      const [audit] = await tdb.db
        .select()
        .from(auditLog)
        .where(
          and(eq(auditLog.action, 'crm.lead.export'), eq(auditLog.userId, owner.session.user.id)),
        );
      expect(audit?.changes).toMatchObject({
        rows: 2,
        filters: { assignedToId: ravi, stageId: null, stageKind: null, customerId: null },
      });
    });

    it('applies the stage-kind filter to the export', async () => {
      const rows = await readXlsxRows(
        (await owner.browser.get(`${BASE}/export?stageKind=WON`)).rawPayload,
      );
      expect(rows.slice(1).map((row) => row[1])).toEqual(['Chetan Rao']);
    });
  });

  describe('isolation and permissions', () => {
    it('company B lists, exports and picks none of company A’s leads', async () => {
      const b = await signUpAdmin(app, 'Intruder List Co');
      expect((await list('', b)).total).toBe(0);
      expect((await list(`?customerId=${customerId}`, b)).total).toBe(0);
      expect((await list(`?stageId=${stage('Qualified').id}`, b)).total).toBe(0);
      const options = optionsResponseSchema.parse(
        (await b.browser.get(`${BASE}/options?include=${seeded.anil.id}`)).json(),
      );
      expect(options.items).toEqual([]);
      const exported = await readXlsxRows((await b.browser.get(`${BASE}/export`)).rawPayload);
      expect(exported).toHaveLength(1);
      expect(exported.flat()).not.toContain('Zenith Steel');
    });

    it('Staff cannot list or export; view without export cannot export', async () => {
      const staff = await signInWithRole(app, owner, 'Staff');
      expect((await staff.browser.get(BASE)).statusCode).toBe(403);
      expect((await staff.browser.get(`${BASE}/export`)).statusCode).toBe(403);
      await addRole(owner, 'Lead List Viewer', ['crm.lead.view']);
      const viewer = await signInWithRole(app, owner, 'Lead List Viewer');
      expect((await viewer.browser.get(BASE)).statusCode).toBe(200);
      expect((await viewer.browser.get(`${BASE}/export`)).statusCode).toBe(403);
    });
  });
});
