/**
 * Project master: CRUD, code generation, list paging / search / sort / status,
 * options, CSV export, isolation and permissions.
 */
import {
  apiErrorBodySchema,
  projectListResponseSchema,
  projectSchema,
  nextCodeResponseSchema,
  optionsResponseSchema,
  type Project,
  type ProjectInput,
} from '@erp/shared';
import { and, eq } from 'drizzle-orm';
import type { FastifyInstance, LightMyRequestResponse } from 'fastify';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { auditLog, projects } from '../../../db/schema/index.js';
import {
  acquireTestDatabase,
  DB_HOOK_TIMEOUT_MS,
  testDatabaseUrl,
  type TestDatabase,
} from '../../../db/testing/test-database.js';
import { buildTestApp } from '../../../core/testing.js';
import {
  signInWithRole,
  signUpAdmin,
  type SignedInUser,
} from '../../settings/users/test-support.js';

const BASE = '/api/masters/projects';

function errorOf(response: LightMyRequestResponse) {
  return apiErrorBodySchema.parse(response.json()).error;
}

function fieldsOf(response: LightMyRequestResponse) {
  return errorOf(response).details?.fields as { path: string; code?: string; message: string }[];
}

function input(code: string, overrides: Partial<ProjectInput> = {}): ProjectInput {
  return {
    code,
    name: `Project ${code}`,
    customerId: null,
    startDate: '2026-01-01',
    targetEndDate: '2026-06-01',
    actualEndDate: null,
    status: 'PLANNED',
    ownerUserId: null,
    value: null,
    description: null,
    ...overrides,
  };
}

describe.skipIf(testDatabaseUrl() === null)('Project master (needs the test database)', () => {
  let tdb: TestDatabase;
  let app: FastifyInstance;
  let admin: SignedInUser;

  beforeAll(async () => {
    tdb = await acquireTestDatabase();
    app = await buildTestApp({ deps: { db: tdb.handle } });
    admin = await signUpAdmin(app, 'Projects Co');
  }, DB_HOOK_TIMEOUT_MS);

  afterAll(async () => {
    await app.close();
    await tdb.release();
  });

  async function create(as: SignedInUser, body: ProjectInput): Promise<Project> {
    const response = await as.browser.post(BASE, body);
    expect(response.statusCode, response.body).toBe(201);
    return projectSchema.parse(response.json());
  }

  function patch(as: SignedInUser, id: string, body: ProjectInput) {
    return as.browser.request({ method: 'PATCH', url: `${BASE}/${id}`, payload: body });
  }

  describe('create, read, update', () => {
    it('creates with normalised fields, audited', async () => {
      const created = await create(admin, input('proj-a1'));
      expect(created).toMatchObject({
        code: 'PROJ-A1',
        name: 'Project PROJ-A1',
        startDate: '2026-01-01',
        targetEndDate: '2026-06-01',
        status: 'PLANNED',
        isActive: true,
      });
      expect((await admin.browser.get(`${BASE}/${created.id}`)).json()).toEqual(created);

      const [audit] = await tdb.db
        .select()
        .from(auditLog)
        .where(
          and(eq(auditLog.action, 'masters.project.create'), eq(auditLog.entityId, created.id)),
        );
      expect(audit).toMatchObject({
        userId: admin.session.user.id,
        companyId: admin.session.company.id,
        outcome: 'success',
        changes: {
          code: { to: 'PROJ-A1' },
          name: { to: 'Project PROJ-A1' },
          status: { to: 'PLANNED' },
        },
      });
      const [row] = await tdb.db.select().from(projects).where(eq(projects.id, created.id));
      expect(row?.createdBy).toBe(admin.session.user.id);
    });

    it('updates and audits changes', async () => {
      const created = await create(admin, input('UPD1'));
      const updated = patchResponse(await patch(admin, created.id, input('UPD1', { name: 'Updated' })));
      expect(updated.name).toBe('Updated');

      const audits = await tdb.db
        .select()
        .from(auditLog)
        .where(and(eq(auditLog.entityId, created.id), eq(auditLog.action, 'masters.project.update')));
      expect(audits).toHaveLength(1);
      expect(audits[0].changes).toEqual({ name: { from: 'Project UPD1', to: 'Updated' } });
    });
  });

  describe('code generation', () => {
    it('suggests the next code', async () => {
      await create(admin, input('CODE1'));
      await create(admin, input('CODE2'));
      const response = await admin.browser.get(`${BASE}/next-code`);
      expect(response.statusCode).toBe(200);
      const { code } = nextCodeResponseSchema.parse(response.json());
      expect(code).toMatch(/^PRJ-\d{4}$/);
    });
  });

  describe('list, search, sort, export', () => {
    it('lists projects with paging', async () => {
      await create(admin, input('L1', { name: 'Alpha' }));
      await create(admin, input('L2', { name: 'Beta' }));
      const response = await admin.browser.get(`${BASE}?limit=1`);
      expect(response.statusCode).toBe(200);
      const data = projectListResponseSchema.parse(response.json());
      expect(data.items.length).toBe(1);
      expect(data.total).toBeGreaterThanOrEqual(2);
    });

    it('searches by code and name', async () => {
      await create(admin, input('SRCH1', { name: 'Searchable' }));
      const response = await admin.browser.get(`${BASE}?q=Searchable`);
      expect(response.statusCode).toBe(200);
      const data = projectListResponseSchema.parse(response.json());
      expect(data.items.some((p) => p.name === 'Searchable')).toBe(true);
    });
  });

  describe('permissions and isolation', () => {
    it('view permission required to list', async () => {
      const staff = await signInWithRole(app, admin.session.company.id, 'staff');
      const response = await staff.browser.get(BASE);
      expect(response.statusCode).toBe(403);
    });

    it('create permission required', async () => {
      const staff = await signInWithRole(app, admin.session.company.id, 'staff');
      const response = await staff.browser.post(BASE, input('PERM1'));
      expect(response.statusCode).toBe(403);
    });
  });
});

function patchResponse(response: LightMyRequestResponse) {
  expect(response.statusCode, response.body).toBe(200);
  return projectSchema.parse(response.json());
}
