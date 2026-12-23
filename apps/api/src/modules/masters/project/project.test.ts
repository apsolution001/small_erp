/**
 * Projects: CRUD with the auto, editable code; validation (dates, money, status); references
 * (unknown / other company / inactive customer and owner, kept when unchanged); activate /
 * deactivate; list filters (active status, project status, customer, owner, overdue), search,
 * sort and paging; Excel export; isolation and permissions (Admin + Manager full, Staff view only).
 * The pure helpers (`calendarDay`, `percentComplete`, `isOverdue`, `normaliseMoney`) are unit
 * tested without a database. Tasks are in `project-task.test.ts`.
 */
import {
  apiErrorBodySchema,
  customerSchema,
  nextCodeResponseSchema,
  projectListResponseSchema,
  projectSchema,
  type Project,
  type ProjectInput,
} from '@erp/shared';
import { and, eq } from 'drizzle-orm';
import type { FastifyInstance, LightMyRequestResponse } from 'fastify';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { auditLog, projects, user } from '../../../db/schema/index.js';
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
import { calendarDay, isOverdue, normaliseMoney, percentComplete } from './project.service.js';

const BASE = '/api/projects';
const CUSTOMERS = '/api/masters/customers';
const UNKNOWN_ID = '00000000-0000-4000-8000-000000000000';
/** Far in the past / future, so the overdue rule does not depend on the day the tests run. */
const PAST = '2020-01-31';
const FUTURE = '2099-12-31';

function errorOf(response: LightMyRequestResponse) {
  return apiErrorBodySchema.parse(response.json()).error;
}

function fieldsOf(response: LightMyRequestResponse) {
  return errorOf(response).details?.fields as { path: string; code?: string; message: string }[];
}

describe('project helpers', () => {
  it('calendarDay is the India-time day', () => {
    expect(calendarDay(new Date('2026-12-10T18:29:59Z'))).toBe('2026-12-10');
    expect(calendarDay(new Date('2026-12-10T18:30:00Z'))).toBe('2026-12-11');
    expect(calendarDay(new Date('2026-12-10T18:30:00Z'), 'UTC')).toBe('2026-12-10');
  });

  it('percentComplete rounds down and is 0 without tasks', () => {
    expect(percentComplete(0, 0)).toBe(0);
    expect(percentComplete(0, 3)).toBe(0);
    expect(percentComplete(1, 3)).toBe(33);
    expect(percentComplete(2, 3)).toBe(66);
    expect(percentComplete(3, 3)).toBe(100);
  });

  it('isOverdue: target before today and not completed / cancelled', () => {
    const today = '2026-12-11';
    expect(isOverdue({ targetEndDate: '2026-12-10', status: 'ACTIVE' }, today)).toBe(true);
    expect(isOverdue({ targetEndDate: '2026-12-10', status: 'ON_HOLD' }, today)).toBe(true);
    expect(isOverdue({ targetEndDate: '2026-12-11', status: 'ACTIVE' }, today)).toBe(false);
    expect(isOverdue({ targetEndDate: null, status: 'PLANNED' }, today)).toBe(false);
    expect(isOverdue({ targetEndDate: '2026-12-10', status: 'COMPLETED' }, today)).toBe(false);
    expect(isOverdue({ targetEndDate: '2026-12-10', status: 'CANCELLED' }, today)).toBe(false);
  });

  it('normaliseMoney prints like numeric(15,2)', () => {
    expect(normaliseMoney('0')).toBe('0.00');
    expect(normaliseMoney('007.5')).toBe('7.50');
    expect(normaliseMoney('9999999999999.99')).toBe('9999999999999.99');
  });
});

describe.skipIf(testDatabaseUrl() === null)('Projects (needs the test database)', () => {
  let tdb: TestDatabase;
  let app: FastifyInstance;
  let admin: SignedInUser;
  let ownerId: string;
  let acme: string;

  beforeAll(async () => {
    tdb = await acquireTestDatabase();
    app = await buildTestApp({ deps: { db: tdb.handle } });
    admin = await signUpAdmin(app, 'Projects Co');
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

  function input(code: string, overrides: Partial<ProjectInput> = {}): ProjectInput {
    return { code, name: `Project ${code}`, ownerId, ...overrides };
  }

  async function create(as: SignedInUser, body: ProjectInput): Promise<Project> {
    const response = await as.browser.post(BASE, body);
    expect(response.statusCode, response.body).toBe(201);
    return projectSchema.parse(response.json());
  }

  function patch(as: SignedInUser, id: string, body: ProjectInput) {
    return as.browser.request({ method: 'PATCH', url: `${BASE}/${id}`, payload: body });
  }

  function auditsOf(action: string, entityId: string) {
    return tdb.db
      .select()
      .from(auditLog)
      .where(and(eq(auditLog.action, action), eq(auditLog.entityId, entityId)));
  }

  describe('create, read, update', () => {
    it('suggests PRJ-0001, then the next free number', async () => {
      const first = nextCodeResponseSchema.parse(
        (await admin.browser.get(`${BASE}/next-code`)).json(),
      );
      expect(first.code).toBe('PRJ-0001');
      await create(admin, input('PRJ-0001'));
      const second = nextCodeResponseSchema.parse(
        (await admin.browser.get(`${BASE}/next-code`)).json(),
      );
      expect(second.code).toBe('PRJ-0002');
    });

    it('creates with every field, refs embedded, value normalised; audited', async () => {
      const created = await create(
        admin,
        input(' prj-full ', {
          name: ' Warehouse fit-out ',
          customerId: acme,
          startDate: '2026-01-05',
          targetEndDate: '2026-03-31',
          actualEndDate: '',
          status: 'ACTIVE',
          value: '0150000.5',
          description: ' Racks and lighting ',
        }),
      );
      expect(created).toMatchObject({
        code: 'PRJ-FULL',
        name: 'Warehouse fit-out',
        customer: { id: acme, code: 'ACME', name: 'Acme Traders' },
        startDate: '2026-01-05',
        targetEndDate: '2026-03-31',
        actualEndDate: null,
        status: 'ACTIVE',
        owner: { id: ownerId, name: admin.session.user.name },
        value: '150000.50',
        description: 'Racks and lighting',
        taskCount: 0,
        doneTaskCount: 0,
        percentComplete: 0,
        isActive: true,
      });
      expect((await admin.browser.get(`${BASE}/${created.id}`)).json()).toEqual(created);
      const [audit] = await auditsOf('projects.project.create', created.id);
      expect(audit).toMatchObject({
        userId: ownerId,
        companyId: admin.session.company.id,
        changes: {
          code: { to: 'PRJ-FULL' },
          customerId: { to: acme },
          value: { to: '150000.50' },
          status: { to: 'ACTIVE' },
        },
      });
    });

    it('defaults: status PLANNED, no customer, dates, value or description', async () => {
      const created = await create(admin, { code: 'PRJ-MIN', name: 'Minimal', ownerId });
      expect(created).toMatchObject({
        status: 'PLANNED',
        customer: null,
        startDate: null,
        targetEndDate: null,
        value: null,
        description: null,
        isOverdue: false,
      });
    });

    it('validates fields; target end date must not be before the start date', async () => {
      const bad = await admin.browser.post(BASE, {
        code: '',
        name: '',
        ownerId: 'x',
        status: 'DONE',
        value: '-5',
        startDate: '31-01-2026',
      });
      expect(bad.statusCode).toBe(400);
      expect([...new Set(fieldsOf(bad).map((f) => f.path))].sort()).toEqual([
        'code',
        'name',
        'ownerId',
        'startDate',
        'status',
        'value',
      ]);

      const backwards = await admin.browser.post(
        BASE,
        input('PRJ-BACK', { startDate: '2026-05-01', targetEndDate: '2026-04-30' }),
      );
      expect(backwards.statusCode).toBe(400);
      expect(fieldsOf(backwards)).toEqual([
        expect.objectContaining({
          path: 'targetEndDate',
          message: 'Target end date must be on or after the start date.',
        }),
      ]);
      const sameDay = await admin.browser.post(
        BASE,
        input('PRJ-SAME', { startDate: '2026-05-01', targetEndDate: '2026-05-01' }),
      );
      expect(sameDay.statusCode, sameDay.body).toBe(201);
    });

    it('refuses a duplicate code in any case', async () => {
      await create(admin, input('PRJ-DUP'));
      const response = await admin.browser.post(BASE, input('prj-dup'));
      expect(response.statusCode).toBe(400);
      expect(fieldsOf(response)).toEqual([
        {
          path: 'code',
          code: 'duplicate',
          message: 'Code PRJ-DUP is already used by another project. Use a different code.',
        },
      ]);
    });

    it('updates with the full input, audits only changed fields', async () => {
      const created = await create(admin, input('PRJ-UPD', { value: '100' }));
      const response = await patch(
        admin,
        created.id,
        input('PRJ-UPD', { value: '100.00', status: 'ON_HOLD' }),
      );
      expect(response.statusCode, response.body).toBe(200);
      expect(projectSchema.parse(response.json()).status).toBe('ON_HOLD');
      await patch(admin, created.id, input('PRJ-UPD', { value: '100', status: 'ON_HOLD' }));
      const audits = await auditsOf('projects.project.update', created.id);
      expect(audits).toHaveLength(1);
      expect(audits[0]?.changes).toEqual({ status: { from: 'PLANNED', to: 'ON_HOLD' } });
    });

    it('deactivates and activates once each, audited', async () => {
      const created = await create(admin, input('PRJ-ACT'));
      const off = await admin.browser.post(`${BASE}/${created.id}/deactivate`);
      expect(projectSchema.parse(off.json()).isActive).toBe(false);
      await admin.browser.post(`${BASE}/${created.id}/deactivate`);
      expect(await auditsOf('projects.project.deactivate', created.id)).toHaveLength(1);
      const on = await admin.browser.post(`${BASE}/${created.id}/activate`);
      expect(projectSchema.parse(on.json()).isActive).toBe(true);
      expect(await auditsOf('projects.project.activate', created.id)).toHaveLength(1);
    });

    it('an unknown or malformed id is 404', async () => {
      expect((await admin.browser.get(`${BASE}/not-a-uuid`)).statusCode).toBe(404);
      expect((await admin.browser.get(`${BASE}/${UNKNOWN_ID}`)).statusCode).toBe(404);
      expect((await patch(admin, UNKNOWN_ID, input('PRJ-404'))).statusCode).toBe(404);
      expect((await admin.browser.post(`${BASE}/${UNKNOWN_ID}/deactivate`)).statusCode).toBe(404);
    });
  });

  describe('references', () => {
    let stranger: SignedInUser;

    beforeAll(async () => {
      stranger = await signUpAdmin(app, 'Projects Stranger Co');
    }, DB_HOOK_TIMEOUT_MS);

    it('refuses an unknown or another company’s customer and owner as not found', async () => {
      const theirCustomer = await customer(stranger, 'THEIRS', 'Their Customer');
      const response = await admin.browser.post(
        BASE,
        input('PRJ-REF', { customerId: theirCustomer, ownerId: stranger.session.user.id }),
      );
      expect(response.statusCode).toBe(400);
      expect(fieldsOf(response)).toEqual([
        {
          path: 'customerId',
          code: 'reference_not_found',
          message: 'Customer not found. Choose one from the list.',
        },
        {
          path: 'ownerId',
          code: 'reference_not_found',
          message: 'Owner not found. Choose one from the list.',
        },
      ]);
      const unknown = await admin.browser.post(BASE, input('PRJ-REF', { customerId: UNKNOWN_ID }));
      expect(fieldsOf(unknown).map((f) => f.code)).toEqual(['reference_not_found']);
    });

    it('refuses an inactive customer or owner; keeps saved ones that became inactive', async () => {
      const closed = await customer(admin, 'CLOSEDP', 'Closed Buyer');
      const withCustomer = await create(admin, input('PRJ-INC', { customerId: closed }));
      await admin.browser.post(`${CUSTOMERS}/${closed}/deactivate`);
      const inactive = await admin.browser.post(BASE, input('PRJ-INC2', { customerId: closed }));
      expect(fieldsOf(inactive)).toEqual([
        {
          path: 'customerId',
          code: 'reference_inactive',
          message: 'Customer CLOSEDP is inactive. Choose an active one.',
        },
      ]);

      const lead = await signInWithRole(app, admin, 'Manager', 'Neha Lead');
      const withOwner = await create(admin, input('PRJ-INO', { ownerId: lead.id }));
      await tdb.db.update(user).set({ isActive: false }).where(eq(user.id, lead.id));
      const inactiveOwner = await admin.browser.post(BASE, input('PRJ-INO2', { ownerId: lead.id }));
      expect(fieldsOf(inactiveOwner)).toEqual([
        {
          path: 'ownerId',
          code: 'reference_inactive',
          message: 'Owner Neha Lead is inactive. Choose an active one.',
        },
      ]);

      const keptCustomer = await patch(
        admin,
        withCustomer.id,
        input('PRJ-INC', { customerId: closed, name: 'Renamed' }),
      );
      expect(keptCustomer.statusCode, keptCustomer.body).toBe(200);
      const keptOwner = await patch(
        admin,
        withOwner.id,
        input('PRJ-INO', { ownerId: lead.id, name: 'Renamed' }),
      );
      expect(keptOwner.statusCode, keptOwner.body).toBe(200);
      expect(projectSchema.parse(keptOwner.json()).owner).toEqual({
        id: lead.id,
        name: 'Neha Lead',
      });
    });
  });

  describe('list and export', () => {
    let lister: SignedInUser;
    let sellerId: string;
    let north: string;

    beforeAll(async () => {
      lister = await signUpAdmin(app, 'Projects List Co');
      const listerId = lister.session.user.id;
      sellerId = (await signInWithRole(app, lister, 'Manager', 'Meera Projects')).id;
      north = await customer(lister, 'NORTH', 'Northern Mills');
      const rows: ProjectInput[] = [
        {
          code: 'P-1',
          name: 'Alpha plant',
          ownerId: listerId,
          customerId: north,
          status: 'ACTIVE',
          targetEndDate: PAST,
        },
        {
          code: 'P-2',
          name: 'Beta line',
          ownerId: sellerId,
          status: 'PLANNED',
          targetEndDate: FUTURE,
        },
        {
          code: 'P-3',
          name: '=Gamma, "big"',
          ownerId: sellerId,
          customerId: north,
          status: 'COMPLETED',
          targetEndDate: '2020-02-15',
          value: '99.5',
        },
        {
          code: 'P-4',
          name: 'Delta dock',
          ownerId: listerId,
          status: 'ON_HOLD',
          targetEndDate: '2020-03-31',
        },
        { code: 'P-5', name: 'Echo roof', ownerId: listerId, status: 'CANCELLED' },
      ];
      for (const body of rows) await create(lister, body);
      const echo = projectListResponseSchema.parse(
        (await lister.browser.get(`${BASE}?q=echo`)).json(),
      ).items[0];
      if (!echo) throw new Error('Echo roof not listed');
      await lister.browser.post(`${BASE}/${echo.id}/deactivate`);
    }, DB_HOOK_TIMEOUT_MS);

    const codes = async (query: string) => {
      const response = await lister.browser.get(`${BASE}?${query}`);
      expect(response.statusCode, response.body).toBe(200);
      return projectListResponseSchema.parse(response.json()).items.map((p) => p.code);
    };

    it('lists active projects by default; status=inactive / all as for every master', async () => {
      expect(await codes('')).toEqual(['P-1', 'P-2', 'P-3', 'P-4']);
      expect(await codes('status=inactive')).toEqual(['P-5']);
      expect(await codes('status=all')).toHaveLength(5);
    });

    it('filters by project status, customer, owner and overdue, with a matching total', async () => {
      expect(await codes('projectStatus=ACTIVE')).toEqual(['P-1']);
      expect(await codes(`customerId=${north}`)).toEqual(['P-1', 'P-3']);
      expect(await codes(`ownerId=${sellerId}`)).toEqual(['P-2', 'P-3']);
      // Past target, not completed / cancelled: P-1 (active) and P-4 (on hold), not P-3 (done).
      const overdue = projectListResponseSchema.parse(
        (await lister.browser.get(`${BASE}?overdue=true`)).json(),
      );
      expect(overdue.total).toBe(2);
      expect(overdue.items.map((p) => [p.code, p.isOverdue])).toEqual([
        ['P-1', true],
        ['P-4', true],
      ]);
      expect(await codes(`overdue=true&ownerId=${sellerId}`)).toEqual([]);
      expect((await lister.browser.get(`${BASE}?projectStatus=OPEN`)).statusCode).toBe(400);
      expect((await lister.browser.get(`${BASE}?overdue=yes`)).statusCode).toBe(400);
      expect((await lister.browser.get(`${BASE}?customerId=x`)).statusCode).toBe(400);
    });

    it('searches code, name and customer name; pages with a full total', async () => {
      expect(await codes('q=beta')).toEqual(['P-2']);
      const byCustomer = projectListResponseSchema.parse(
        (await lister.browser.get(`${BASE}?q=northern&pageSize=1`)).json(),
      );
      expect(byCustomer.total).toBe(2);
      expect(byCustomer.items).toHaveLength(1);
    });

    it('sorts status in lifecycle order and by target end date', async () => {
      expect(await codes('sort=status')).toEqual(['P-2', 'P-1', 'P-4', 'P-3']);
      expect(await codes('sort=targetEndDate&dir=desc')).toEqual(['P-2', 'P-4', 'P-3', 'P-1']);
      expect((await lister.browser.get(`${BASE}?sort=owner`)).statusCode).toBe(400);
    });

    it('exports every row of the filters as Excel with labels, audited', async () => {
      const response = await lister.browser.get(`${BASE}/export?status=all`);
      expect(response.statusCode).toBe(200);
      expect(response.headers['content-type']).toMatch(/spreadsheetml\.sheet/);
      expect(response.headers['content-disposition']).toMatch(
        /attachment; filename="projects-\d{4}-\d{2}-\d{2}\.xlsx"/,
      );
      const rows = await readXlsxRows(response.rawPayload);
      expect(rows[0]).toEqual([
        'Code',
        'Name',
        'Customer code',
        'Customer',
        'Status',
        'Start date',
        'Target end date',
        'Actual end date',
        'Overdue',
        'Owner',
        'Value',
        'Tasks',
        'Tasks done',
        '% complete',
        'Description',
        'Active',
      ]);
      expect(rows).toHaveLength(1 + 5);
      expect(rows[1]).toEqual([
        'P-1',
        'Alpha plant',
        'NORTH',
        'Northern Mills',
        'Active',
        '',
        PAST,
        '',
        'Yes',
        lister.session.user.name,
        '',
        '0',
        '0',
        '0',
        '',
        'Active',
      ]);
      // A formula-looking name is plain text (cells are never written as formulas); the value is a
      // number cell ('99.50' reads back as 99.5).
      expect(rows[3]).toEqual([
        'P-3',
        '=Gamma, "big"',
        'NORTH',
        'Northern Mills',
        'Completed',
        '',
        '2020-02-15',
        '',
        'No',
        'Meera Projects',
        '99.5',
        '0',
        '0',
        '0',
        '',
        'Active',
      ]);

      const overdue = await lister.browser.get(`${BASE}/export?overdue=true`);
      expect(await readXlsxRows(overdue.rawPayload)).toHaveLength(3);
      const audits = await tdb.db
        .select()
        .from(auditLog)
        .where(
          and(
            eq(auditLog.action, 'projects.project.export'),
            eq(auditLog.companyId, lister.session.company.id),
          ),
        );
      expect(audits.map((audit) => audit.changes)).toContainEqual({
        rows: 2,
        filters: {
          q: null,
          status: 'active',
          projectStatus: null,
          customerId: null,
          ownerId: null,
          overdue: true,
          sort: null,
          dir: 'asc',
        },
      });
    });
  });

  describe('isolation and permissions', () => {
    it('company B cannot see or change company A’s project', async () => {
      const a = await create(admin, input('PRJ-SECRET', { name: 'Secret build' }));
      const b = await signUpAdmin(app, 'Intruder Projects Co');
      const bInput = { code: 'PRJ-B', name: 'Mine', ownerId: b.session.user.id };
      expect((await b.browser.get(`${BASE}/${a.id}`)).statusCode).toBe(404);
      expect((await patch(b, a.id, bInput)).statusCode).toBe(404);
      expect((await b.browser.post(`${BASE}/${a.id}/deactivate`)).statusCode).toBe(404);
      const list = projectListResponseSchema.parse(
        (await b.browser.get(`${BASE}?status=all&ownerId=${ownerId}`)).json(),
      );
      expect(list.total).toBe(0);
      const exported = await b.browser.get(`${BASE}/export?status=all`);
      const exportedRows = await readXlsxRows(exported.rawPayload);
      expect(exportedRows).toHaveLength(1);
      expect(exportedRows.flat()).not.toContain('Secret build');
      // The same code is free in another company.
      expect((await b.browser.post(BASE, { ...bInput, code: 'PRJ-SECRET' })).statusCode).toBe(201);
    });

    it('a company_id in the body is ignored', async () => {
      const b = await signUpAdmin(app, 'Sneaky Projects Co');
      const created = await create(b, {
        code: 'PRJ-SNEAK',
        name: 'Sneak',
        ownerId: b.session.user.id,
        ...{ companyId: admin.session.company.id, company_id: admin.session.company.id },
      });
      const [row] = await tdb.db.select().from(projects).where(eq(projects.id, created.id));
      expect(row?.companyId).toBe(b.session.company.id);
    });

    it('Staff may only view; anonymous is 401', async () => {
      const staff = await signInWithRole(app, admin, 'Staff');
      const target = await create(admin, input('PRJ-STAFF'));
      expect((await staff.browser.get(BASE)).statusCode).toBe(200);
      expect((await staff.browser.get(`${BASE}/${target.id}`)).statusCode).toBe(200);
      expect((await staff.browser.get(`${BASE}/next-code`)).statusCode).toBe(403);
      expect((await staff.browser.post(BASE, input('PRJ-NO'))).statusCode).toBe(403);
      expect((await patch(staff, target.id, input('PRJ-STAFF'))).statusCode).toBe(403);
      expect((await staff.browser.post(`${BASE}/${target.id}/deactivate`)).statusCode).toBe(403);
      expect((await staff.browser.get(`${BASE}/export`)).statusCode).toBe(403);
      expect((await new Browser(app).get(BASE)).statusCode).toBe(401);
    });

    it('Manager has every project action', async () => {
      const manager = await signInWithRole(app, admin, 'Manager');
      const created = await create(manager, input('PRJ-MGR'));
      expect(
        (await patch(manager, created.id, input('PRJ-MGR', { status: 'ACTIVE' }))).statusCode,
      ).toBe(200);
      expect((await manager.browser.post(`${BASE}/${created.id}/deactivate`)).statusCode).toBe(200);
      expect((await manager.browser.get(`${BASE}/export`)).statusCode).toBe(200);
      expect((await manager.browser.get(`${BASE}/next-code`)).statusCode).toBe(200);
    });
  });
});
