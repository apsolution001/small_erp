/**
 * CRM Follow-ups: CRUD, exactly one of lead / customer, the references (other company /
 * inactive / unknown → field errors; converted lead allowed; saved inactive kept), the DONE →
 * `completed_at` rule, list filters incl. the India-time due-date range, search, sort, Excel export,
 * isolation and permissions.
 */
import {
  followUpListResponseSchema,
  followUpSchema,
  type FollowUp,
  type FollowUpInput,
} from '@erp/shared';
import { and, eq } from 'drizzle-orm';
import type { FastifyInstance } from 'fastify';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { auditLog, followUps } from '../../../db/schema/index.js';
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
} from '../lead/test-support.js';

const BASE = '/api/crm/follow-ups';
const UNKNOWN = '00000000-0000-4000-8000-000000000000';

describe.skipIf(testDatabaseUrl() === null)('CRM follow-ups (needs the test database)', () => {
  let tdb: TestDatabase;
  let app: FastifyInstance;
  let admin: SignedInUser;
  let leadId: string;
  let customerId: string;

  beforeAll(async () => {
    tdb = await acquireTestDatabase();
    app = await buildTestApp({ deps: { db: tdb.handle } });
    admin = await signUpAdmin(app, 'Follow-ups Co');
    leadId = (await addLead(admin, { personName: 'Follow Lead', source: 'PHONE' })).id;
    customerId = (await addCustomer(admin, 'FU-CUST')).id;
  }, DB_HOOK_TIMEOUT_MS);

  afterAll(async () => {
    await app.close();
    await tdb.release();
  });

  function body(overrides: Partial<FollowUpInput> = {}): FollowUpInput {
    return {
      type: 'CALL',
      leadId,
      dueAt: '2026-12-10T10:30:00+05:30',
      assignedToId: admin.session.user.id,
      ...overrides,
    };
  }

  async function create(as: SignedInUser, input: FollowUpInput): Promise<FollowUp> {
    const response = await as.browser.post(BASE, input);
    expect(response.statusCode, response.body).toBe(201);
    return followUpSchema.parse(response.json());
  }

  function patch(as: SignedInUser, id: string, input: object) {
    return as.browser.request({ method: 'PATCH', url: `${BASE}/${id}`, payload: input });
  }

  async function audits(action: string, entityId: string) {
    return tdb.db
      .select()
      .from(auditLog)
      .where(and(eq(auditLog.action, action), eq(auditLog.entityId, entityId)));
  }

  describe('create, read, update', () => {
    it('creates for a lead with names embedded, PLANNED by default, audited', async () => {
      const created = await create(admin, body({ notes: ' Call about the quote ' }));
      expect(created).toMatchObject({
        type: 'CALL',
        lead: { id: leadId, personName: 'Follow Lead' },
        customer: null,
        dueAt: '2026-12-10T05:00:00.000Z',
        assignedTo: { id: admin.session.user.id, name: admin.session.user.name },
        notes: 'Call about the quote',
        status: 'PLANNED',
        outcome: null,
        completedAt: null,
      });
      expect((await admin.browser.get(`${BASE}/${created.id}`)).json()).toEqual(created);
      const [audit] = await audits('crm.followUp.create', created.id);
      expect(audit).toMatchObject({
        userId: admin.session.user.id,
        companyId: admin.session.company.id,
        changes: { leadId: { to: leadId }, status: { to: 'PLANNED' } },
      });
    });

    it('creates for a customer', async () => {
      const created = await create(admin, body({ leadId: null, customerId, type: 'VISIT' }));
      expect(created).toMatchObject({
        lead: null,
        customer: { id: customerId, code: 'FU-CUST', name: 'Customer FU-CUST' },
      });
    });

    it('needs exactly one of a lead or a customer (field error on leadId)', async () => {
      const both = await admin.browser.post(BASE, body({ customerId }));
      expect(both.statusCode).toBe(400);
      expect(fieldsOf(both).map((f) => f.path)).toEqual(['leadId']);
      const neither = await admin.browser.post(BASE, body({ leadId: null }));
      expect(fieldsOf(neither).map((f) => f.path)).toEqual(['leadId']);
    });

    it('validates type, due date-time (offset required), assignee and status', async () => {
      const bad = await admin.browser.post(BASE, {
        type: 'FAX',
        leadId,
        dueAt: '2026-12-10 10:30',
        status: 'MAYBE',
      });
      expect(bad.statusCode).toBe(400);
      expect(fieldsOf(bad).map((f) => f.path)).toEqual(
        expect.arrayContaining(['type', 'dueAt', 'assignedToId', 'status']),
      );
    });

    it('updates with the full input, switches lead → customer, audits changed fields only', async () => {
      const created = await create(admin, body());
      const response = await patch(
        admin,
        created.id,
        body({ leadId: null, customerId, type: 'MEETING' }),
      );
      expect(response.statusCode, response.body).toBe(200);
      expect(followUpSchema.parse(response.json())).toMatchObject({
        type: 'MEETING',
        lead: null,
        customer: { id: customerId },
      });
      const [audit] = await audits('crm.followUp.update', created.id);
      expect(audit?.changes).toEqual({
        type: { from: 'CALL', to: 'MEETING' },
        leadId: { from: leadId, to: null },
        customerId: { from: null, to: customerId },
      });
      await patch(admin, created.id, body({ leadId: null, customerId, type: 'MEETING' }));
      expect(await audits('crm.followUp.update', created.id)).toHaveLength(1);
    });

    it('an unknown or malformed id is 404', async () => {
      expect((await admin.browser.get(`${BASE}/${UNKNOWN}`)).statusCode).toBe(404);
      expect((await patch(admin, UNKNOWN, body())).statusCode).toBe(404);
      expect((await admin.browser.get(`${BASE}/not-a-uuid`)).statusCode).toBe(404);
    });
  });

  describe('references', () => {
    it('another company’s lead, customer or user is "not found"; so is an unknown id', async () => {
      const other = await signUpAdmin(app, 'Other Follow-ups Co');
      const theirLead = await addLead(other, { personName: 'Their Lead', source: 'PHONE' });
      const theirCustomer = await addCustomer(other, 'THEIRS');

      const lead = await admin.browser.post(BASE, body({ leadId: theirLead.id }));
      expect(lead.statusCode).toBe(400);
      expect(fieldsOf(lead)).toEqual([
        expect.objectContaining({ path: 'leadId', code: 'reference_not_found' }),
      ]);
      const customer = await admin.browser.post(
        BASE,
        body({ leadId: null, customerId: theirCustomer.id, assignedToId: other.session.user.id }),
      );
      expect(fieldsOf(customer)).toEqual([
        expect.objectContaining({ path: 'customerId', code: 'reference_not_found' }),
        expect.objectContaining({ path: 'assignedToId', code: 'reference_not_found' }),
      ]);
      const unknown = await admin.browser.post(BASE, body({ leadId: UNKNOWN }));
      expect(fieldsOf(unknown)[0]).toMatchObject({ path: 'leadId', code: 'reference_not_found' });
    });

    it('refuses an inactive customer and an inactive assignee', async () => {
      const inactiveCustomer = await addCustomer(admin, 'FU-OFF', false);
      const inactiveUser = await addCompanyUser(admin, 'Gone Follower', false);
      const response = await admin.browser.post(
        BASE,
        body({ leadId: null, customerId: inactiveCustomer.id, assignedToId: inactiveUser }),
      );
      expect(response.statusCode).toBe(400);
      expect(fieldsOf(response)).toEqual([
        expect.objectContaining({ path: 'customerId', code: 'reference_inactive' }),
        expect.objectContaining({ path: 'assignedToId', code: 'reference_inactive' }),
      ]);
    });

    it('keeps a saved customer and assignee that became inactive', async () => {
      const customer = await addCustomer(admin, 'FU-LATER');
      const user = await addCompanyUser(admin, 'Later Gone');
      const created = await create(
        admin,
        body({ leadId: null, customerId: customer.id, assignedToId: user }),
      );
      await admin.browser.post(`/api/masters/customers/${customer.id}/deactivate`);
      await admin.browser.post(`/api/settings/users/${user}/deactivate`);
      const kept = await patch(
        admin,
        created.id,
        body({ leadId: null, customerId: customer.id, assignedToId: user, notes: 'still on' }),
      );
      expect(kept.statusCode, kept.body).toBe(200);
    });

    it('a converted lead still takes follow-ups (history)', async () => {
      const lead = await addLead(admin, { personName: 'Converted Follow', source: 'PHONE' });
      const converted = await admin.browser.post(
        `/api/crm/leads/${lead.id}/convert`,
        customerInput('FU-CONV'),
      );
      expect(converted.statusCode, converted.body).toBe(200);
      const created = await create(admin, body({ leadId: lead.id }));
      expect(created.lead).toEqual({ id: lead.id, personName: 'Converted Follow' });
    });
  });

  describe('status and completed at', () => {
    it('DONE stamps completed_at and keeps it while DONE; CANCELLED / PLANNED clear it', async () => {
      const before = Date.now();
      const done = await create(admin, body({ status: 'DONE', outcome: 'Order promised' }));
      expect(done.completedAt).not.toBeNull();
      const stamp = Date.parse(done.completedAt ?? '');
      expect(stamp).toBeGreaterThanOrEqual(before - 1000);
      expect(stamp).toBeLessThanOrEqual(Date.now() + 1000);

      const edited = followUpSchema.parse(
        (await patch(admin, done.id, body({ status: 'DONE', outcome: 'Order received' }))).json(),
      );
      expect(edited.completedAt).toBe(done.completedAt);

      const cancelled = followUpSchema.parse(
        (await patch(admin, done.id, body({ status: 'CANCELLED' }))).json(),
      );
      expect(cancelled.completedAt).toBeNull();

      const again = followUpSchema.parse(
        (await patch(admin, done.id, body({ status: 'DONE' }))).json(),
      );
      expect(again.completedAt).not.toBeNull();
      const planned = followUpSchema.parse(
        (await patch(admin, done.id, body({ status: 'PLANNED' }))).json(),
      );
      expect(planned.completedAt).toBeNull();
      const [row] = await tdb.db.select().from(followUps).where(eq(followUps.id, done.id));
      expect(row?.completedAt).toBeNull();
    });
  });

  describe('list, filters and export', () => {
    let owner: SignedInUser;
    let ravi: string;
    let lead: string;
    let customer: string;

    beforeAll(async () => {
      owner = await signUpAdmin(app, 'Follow-up List Co');
      ravi = await addCompanyUser(owner, 'Ravi Follow');
      lead = (await addLead(owner, { personName: 'List Lead', source: 'PHONE' })).id;
      customer = (await addCustomer(owner, 'LIST-C')).id;
      const me = owner.session.user.id;
      const seed: FollowUpInput[] = [
        // 10 Dec, 09:00 IST.
        { type: 'CALL', leadId: lead, dueAt: '2026-12-10T09:00:00+05:30', assignedToId: me },
        // 10 Dec, 23:30 IST (still 10 Dec in India; 18:00 UTC).
        {
          type: 'EMAIL',
          leadId: lead,
          dueAt: '2026-12-10T23:30:00+05:30',
          assignedToId: ravi,
          notes: 'Send the 50% discount sheet',
        },
        // 11 Dec, 00:15 IST = 10 Dec 18:45 UTC: an 11 Dec follow-up in India.
        {
          type: 'VISIT',
          customerId: customer,
          dueAt: '2026-12-10T18:45:00Z',
          assignedToId: ravi,
          status: 'DONE',
          outcome: 'Met the purchase head',
        },
        // 12 Dec.
        {
          type: 'MEETING',
          customerId: customer,
          dueAt: '2026-12-12T11:00:00+05:30',
          assignedToId: me,
          status: 'CANCELLED',
        },
      ];
      for (const input of seed) await create(owner, input);
    }, DB_HOOK_TIMEOUT_MS);

    async function list(query: string) {
      const response = await owner.browser.get(`${BASE}${query}`);
      expect(response.statusCode, response.body).toBe(200);
      return followUpListResponseSchema.parse(response.json());
    }

    const types = (page: { items: FollowUp[] }) => page.items.map((item) => item.type);

    it('sorts by due date (default ascending, desc too) and pages with a full total', async () => {
      expect(types(await list(''))).toEqual(['CALL', 'EMAIL', 'VISIT', 'MEETING']);
      expect(types(await list('?dir=desc&pageSize=1'))).toEqual(['MEETING']);
      expect((await list('?pageSize=1&page=2')).total).toBe(4);
      expect(types(await list('?sort=type'))).toEqual(['CALL', 'EMAIL', 'MEETING', 'VISIT']);
    });

    it('filters by status, type, assignee, lead and customer', async () => {
      expect(types(await list('?status=DONE'))).toEqual(['VISIT']);
      expect(types(await list('?type=EMAIL'))).toEqual(['EMAIL']);
      expect(types(await list(`?assignedToId=${ravi}`))).toEqual(['EMAIL', 'VISIT']);
      expect(types(await list(`?leadId=${lead}`))).toEqual(['CALL', 'EMAIL']);
      expect(types(await list(`?customerId=${customer}`))).toEqual(['VISIT', 'MEETING']);
      expect((await owner.browser.get(`${BASE}?status=OPEN`)).statusCode).toBe(400);
    });

    it('filters due dates as days in India time (Asia/Kolkata)', async () => {
      expect(types(await list('?dueFrom=2026-12-10&dueTo=2026-12-10'))).toEqual(['CALL', 'EMAIL']);
      expect(types(await list('?dueFrom=2026-12-11&dueTo=2026-12-11'))).toEqual(['VISIT']);
      expect(types(await list('?dueFrom=2026-12-11'))).toEqual(['VISIT', 'MEETING']);
      expect(types(await list('?dueTo=2026-12-11'))).toEqual(['CALL', 'EMAIL', 'VISIT']);
      expect((await list('?dueFrom=2026-12-13&dueTo=2026-12-01')).total).toBe(0);
      expect((await owner.browser.get(`${BASE}?dueFrom=10-12-2026`)).statusCode).toBe(400);
    });

    it('searches notes and outcome; wildcards are literal', async () => {
      expect(types(await list('?q=purchase'))).toEqual(['VISIT']);
      expect(types(await list('?q=50%25'))).toEqual(['EMAIL']);
      expect((await list('?q=%25%25')).total).toBe(0);
    });

    it('exports every row of the current filters as Excel, audited', async () => {
      const response = await owner.browser.get(`${BASE}/export?customerId=${customer}`);
      expect(response.statusCode).toBe(200);
      expect(response.headers['content-type']).toMatch(/spreadsheetml\.sheet/);
      expect(response.headers['content-disposition']).toMatch(
        /attachment; filename="activities-\d{4}-\d{2}-\d{2}\.xlsx"/,
      );
      const rows = await readXlsxRows(response.rawPayload);
      expect(rows[0]).toEqual([
        'Due at',
        'Type',
        'For',
        'Lead / customer',
        'Assigned to',
        'Status',
        'Notes',
        'Outcome',
        'Completed at',
      ]);
      expect(rows).toHaveLength(3);
      expect(rows[1]?.slice(0, 8)).toEqual([
        '2026-12-10T18:45:00.000Z',
        'Visit',
        'Customer',
        'LIST-C Customer LIST-C',
        'Ravi Follow',
        'Done',
        '',
        'Met the purchase head',
      ]);
      expect(rows[1]?.[8]).toMatch(/^\d{4}-/);
      expect(rows[2]?.slice(1, 6)).toEqual([
        'Meeting',
        'Customer',
        'LIST-C Customer LIST-C',
        'Test Admin',
        'Cancelled',
      ]);
      const [audit] = await tdb.db
        .select()
        .from(auditLog)
        .where(
          and(
            eq(auditLog.action, 'crm.followUp.export'),
            eq(auditLog.userId, owner.session.user.id),
          ),
        );
      expect(audit?.changes).toMatchObject({ rows: 2, filters: { customerId: customer } });
    });
  });

  describe('isolation and permissions', () => {
    it('company B cannot see or change company A’s follow-up', async () => {
      const a = await create(admin, body({ notes: 'SecretNote' }));
      const b = await signUpAdmin(app, 'Intruder Follow-ups Co');
      expect((await b.browser.get(`${BASE}/${a.id}`)).statusCode).toBe(404);
      const changed = await patch(b, a.id, {
        type: 'CALL',
        leadId,
        dueAt: '2026-12-10T10:30:00+05:30',
        assignedToId: b.session.user.id,
      });
      expect(changed.statusCode).toBe(404);
      expect((await b.browser.get(BASE)).json()).toMatchObject({ total: 0 });
      expect((await b.browser.get(`${BASE}?leadId=${leadId}`)).json()).toMatchObject({ total: 0 });
      const exported = await readXlsxRows((await b.browser.get(`${BASE}/export`)).rawPayload);
      expect(exported).toHaveLength(1);
      expect(exported.flat().join('\n')).not.toContain('SecretNote');
    });

    it('a company_id in the body is ignored', async () => {
      const response = await admin.browser.post(BASE, {
        ...body(),
        companyId: UNKNOWN,
        company_id: UNKNOWN,
      });
      expect(response.statusCode).toBe(201);
      const [row] = await tdb.db
        .select()
        .from(followUps)
        .where(eq(followUps.id, followUpSchema.parse(response.json()).id));
      expect(row?.companyId).toBe(admin.session.company.id);
    });

    it('Staff has no follow-up rights; view-only cannot create, edit or export; anonymous 401', async () => {
      const staff = await signInWithRole(app, admin, 'Staff');
      expect((await staff.browser.get(BASE)).statusCode).toBe(403);
      expect((await staff.browser.post(BASE, body())).statusCode).toBe(403);

      await addRole(admin, 'Follow-up Viewer', ['crm.followUp.view']);
      const viewer = await signInWithRole(app, admin, 'Follow-up Viewer');
      const created = await create(admin, body());
      expect((await viewer.browser.get(`${BASE}/${created.id}`)).statusCode).toBe(200);
      expect((await viewer.browser.post(BASE, body())).statusCode).toBe(403);
      expect((await patch(viewer, created.id, body())).statusCode).toBe(403);
      const exported = await viewer.browser.get(`${BASE}/export`);
      expect(exported.statusCode).toBe(403);
      expect(errorOf(exported).code).toBe('forbidden');
      expect((await new Browser(app).get(BASE)).statusCode).toBe(401);
    });
  });
});
