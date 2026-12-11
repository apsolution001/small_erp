/**
 * Project tasks: add / edit / toggle done / delete, % complete on the project, the assignee rule
 * (unknown / other company / inactive, kept when unchanged), the per-project task cap, audit rows,
 * isolation (another company's project or task is 404; a task id of another project is 404) and
 * permissions (Staff may view, not change; Manager may change).
 */
import {
  apiErrorBodySchema,
  MAX_PROJECT_TASKS,
  projectSchema,
  projectTaskListResponseSchema,
  projectTaskSchema,
  type Project,
  type ProjectTask,
  type ProjectTaskInput,
} from '@erp/shared';
import { and, eq } from 'drizzle-orm';
import type { FastifyInstance, LightMyRequestResponse } from 'fastify';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { auditLog, projectTasks, user } from '../../../db/schema/index.js';
import {
  acquireTestDatabase,
  DB_HOOK_TIMEOUT_MS,
  testDatabaseUrl,
  type TestDatabase,
} from '../../../db/testing/test-database.js';
import { withTenant } from '../../../core/tenant/with-tenant.js';
import { buildTestApp } from '../../../core/testing.js';
import {
  signInWithRole,
  signUpAdmin,
  type SignedInUser,
} from '../../settings/users/test-support.js';

const BASE = '/api/projects';
const UNKNOWN_ID = '00000000-0000-4000-8000-000000000000';

function errorOf(response: LightMyRequestResponse) {
  return apiErrorBodySchema.parse(response.json()).error;
}

function fieldsOf(response: LightMyRequestResponse) {
  return errorOf(response).details?.fields as { path: string; code?: string; message: string }[];
}

describe.skipIf(testDatabaseUrl() === null)('Project tasks (needs the test database)', () => {
  let tdb: TestDatabase;
  let app: FastifyInstance;
  let admin: SignedInUser;
  let codeSeq = 0;

  beforeAll(async () => {
    tdb = await acquireTestDatabase();
    app = await buildTestApp({ deps: { db: tdb.handle } });
    admin = await signUpAdmin(app, 'Tasks Co');
  }, DB_HOOK_TIMEOUT_MS);

  afterAll(async () => {
    await app.close();
    await tdb.release();
  });

  async function project(as: SignedInUser = admin): Promise<Project> {
    codeSeq += 1;
    const response = await as.browser.post(BASE, {
      code: `TSK-${String(codeSeq)}`,
      name: `Task project ${String(codeSeq)}`,
      ownerId: as.session.user.id,
    });
    expect(response.statusCode, response.body).toBe(201);
    return projectSchema.parse(response.json());
  }

  const tasksUrl = (projectId: string) => `${BASE}/${projectId}/tasks`;
  const taskUrl = (projectId: string, taskId: string) => `${BASE}/${projectId}/tasks/${taskId}`;

  async function addTask(
    projectId: string,
    body: ProjectTaskInput,
    as: SignedInUser = admin,
  ): Promise<ProjectTask> {
    const response = await as.browser.post(tasksUrl(projectId), body);
    expect(response.statusCode, response.body).toBe(201);
    return projectTaskSchema.parse(response.json());
  }

  function patchTask(as: SignedInUser, projectId: string, taskId: string, body: ProjectTaskInput) {
    return as.browser.request({ method: 'PATCH', url: taskUrl(projectId, taskId), payload: body });
  }

  function deleteTask(as: SignedInUser, projectId: string, taskId: string) {
    return as.browser.request({ method: 'DELETE', url: taskUrl(projectId, taskId) });
  }

  async function projectOf(id: string): Promise<Project> {
    return projectSchema.parse((await admin.browser.get(`${BASE}/${id}`)).json());
  }

  async function titles(projectId: string): Promise<string[]> {
    const response = await admin.browser.get(tasksUrl(projectId));
    expect(response.statusCode, response.body).toBe(200);
    return projectTaskListResponseSchema.parse(response.json()).items.map((task) => task.title);
  }

  function auditsOf(action: string, entityId: string) {
    return tdb.db
      .select()
      .from(auditLog)
      .where(and(eq(auditLog.action, action), eq(auditLog.entityId, entityId)));
  }

  it('adds a task with defaults and an assignee; audited with its project', async () => {
    const p = await project();
    const bare = await addTask(p.id, { title: ' Order racks ' });
    expect(bare).toMatchObject({
      projectId: p.id,
      title: 'Order racks',
      assignee: null,
      dueDate: null,
      status: 'OPEN',
    });
    const full = await addTask(p.id, {
      title: 'Install lights',
      assigneeId: admin.session.user.id,
      dueDate: '2027-01-15',
    });
    expect(full.assignee).toEqual({ id: admin.session.user.id, name: admin.session.user.name });
    const [audit] = await auditsOf('projects.project.task.create', full.id);
    expect(audit?.changes).toMatchObject({
      projectId: { to: p.id },
      title: { to: 'Install lights' },
      dueDate: { to: '2027-01-15' },
      status: { to: 'OPEN' },
    });
  });

  it('validates the task body', async () => {
    const p = await project();
    const response = await admin.browser.post(tasksUrl(p.id), {
      title: '',
      assigneeId: 'x',
      dueDate: '15-01-2027',
      status: 'MAYBE',
    });
    expect(response.statusCode).toBe(400);
    expect(
      fieldsOf(response)
        .map((f) => f.path)
        .sort(),
    ).toEqual(['assigneeId', 'dueDate', 'status', 'title']);
  });

  it('toggles done and edits; % complete follows done / all; only changes are audited', async () => {
    const p = await project();
    const a = await addTask(p.id, { title: 'A' });
    await addTask(p.id, { title: 'B' });
    await addTask(p.id, { title: 'C' });
    expect(await projectOf(p.id)).toMatchObject({
      taskCount: 3,
      doneTaskCount: 0,
      percentComplete: 0,
    });

    const done = await patchTask(admin, p.id, a.id, { title: 'A', status: 'DONE' });
    expect(done.statusCode, done.body).toBe(200);
    expect(projectTaskSchema.parse(done.json()).status).toBe('DONE');
    expect(await projectOf(p.id)).toMatchObject({ doneTaskCount: 1, percentComplete: 33 });
    // Open tasks first, done last.
    expect(await titles(p.id)).toEqual(['B', 'C', 'A']);

    // Same values again: no change, no audit row.
    await patchTask(admin, p.id, a.id, { title: 'A', status: 'DONE' });
    const audits = await auditsOf('projects.project.task.update', a.id);
    expect(audits).toHaveLength(1);
    expect(audits[0]?.changes).toEqual({
      projectId: p.id,
      status: { from: 'OPEN', to: 'DONE' },
    });

    const reopened = await patchTask(admin, p.id, a.id, {
      title: 'A renamed',
      dueDate: '2027-02-01',
      status: 'OPEN',
    });
    expect(projectTaskSchema.parse(reopened.json())).toMatchObject({
      title: 'A renamed',
      dueDate: '2027-02-01',
      status: 'OPEN',
    });
    expect((await projectOf(p.id)).percentComplete).toBe(0);
  });

  it('deletes a task (audited); the list and % complete follow', async () => {
    const p = await project();
    const a = await addTask(p.id, { title: 'Keep', status: 'DONE' });
    const b = await addTask(p.id, { title: 'Drop' });
    expect((await projectOf(p.id)).percentComplete).toBe(50);
    const response = await deleteTask(admin, p.id, b.id);
    expect(response.statusCode).toBe(204);
    expect(await titles(p.id)).toEqual(['Keep']);
    expect(await projectOf(p.id)).toMatchObject({ taskCount: 1, percentComplete: 100 });
    const [audit] = await auditsOf('projects.project.task.delete', b.id);
    expect(audit?.changes).toMatchObject({ projectId: p.id, title: { from: 'Drop' } });
    expect((await deleteTask(admin, p.id, b.id)).statusCode).toBe(404);
    expect((await deleteTask(admin, p.id, a.id)).statusCode).toBe(204);
  });

  it('refuses an unknown, foreign or inactive assignee; keeps a saved inactive one', async () => {
    const p = await project();
    const stranger = await signUpAdmin(app, 'Tasks Stranger Co');
    for (const assigneeId of [UNKNOWN_ID, stranger.session.user.id]) {
      const response = await admin.browser.post(tasksUrl(p.id), { title: 'X', assigneeId });
      expect(fieldsOf(response)).toEqual([
        {
          path: 'assigneeId',
          code: 'reference_not_found',
          message: 'Assignee not found. Choose one from the list.',
        },
      ]);
    }

    const helper = await signInWithRole(app, admin, 'Staff', 'Ravi Helper');
    const task = await addTask(p.id, { title: 'Ravi job', assigneeId: helper.id });
    await tdb.db.update(user).set({ isActive: false }).where(eq(user.id, helper.id));
    const inactive = await admin.browser.post(tasksUrl(p.id), {
      title: 'New',
      assigneeId: helper.id,
    });
    expect(fieldsOf(inactive)).toEqual([
      {
        path: 'assigneeId',
        code: 'reference_inactive',
        message: 'Assignee Ravi Helper is inactive. Choose an active one.',
      },
    ]);
    const kept = await patchTask(admin, p.id, task.id, {
      title: 'Ravi job 2',
      assigneeId: helper.id,
      status: 'DONE',
    });
    expect(kept.statusCode, kept.body).toBe(200);
  });

  it(`refuses more than ${String(MAX_PROJECT_TASKS)} tasks on one project`, async () => {
    const p = await project();
    const companyId = admin.session.company.id;
    const userId = admin.session.user.id;
    await withTenant(tdb.db, companyId, (t) =>
      t.tx.insert(projectTasks).values(
        Array.from({ length: MAX_PROJECT_TASKS }, (_, index) => ({
          companyId,
          projectId: p.id,
          title: `Seeded ${String(index)}`,
          createdBy: userId,
          updatedBy: userId,
        })),
      ),
    );
    const response = await admin.browser.post(tasksUrl(p.id), { title: 'One too many' });
    expect(response.statusCode).toBe(409);
    expect(errorOf(response)).toMatchObject({
      code: 'not_allowed',
      message: `Project ${p.code} already has ${String(MAX_PROJECT_TASKS)} tasks, the most allowed. Delete a finished task first.`,
    });
  });

  it('a task is reached only through its own project and company (404 otherwise)', async () => {
    const p = await project();
    const other = await project();
    const task = await addTask(p.id, { title: 'Mine' });
    // Right task, wrong project.
    expect((await patchTask(admin, other.id, task.id, { title: 'Hijack' })).statusCode).toBe(404);
    expect((await deleteTask(admin, other.id, task.id)).statusCode).toBe(404);
    expect((await admin.browser.get(tasksUrl(UNKNOWN_ID))).statusCode).toBe(404);
    expect((await admin.browser.post(tasksUrl(UNKNOWN_ID), { title: 'X' })).statusCode).toBe(404);
    expect((await patchTask(admin, p.id, 'not-a-uuid', { title: 'X' })).statusCode).toBe(404);

    const b = await signUpAdmin(app, 'Intruder Tasks Co');
    expect((await b.browser.get(tasksUrl(p.id))).statusCode).toBe(404);
    expect((await b.browser.post(tasksUrl(p.id), { title: 'Sneak' })).statusCode).toBe(404);
    expect((await patchTask(b, p.id, task.id, { title: 'Sneak' })).statusCode).toBe(404);
    expect((await deleteTask(b, p.id, task.id)).statusCode).toBe(404);
    expect(await titles(p.id)).toEqual(['Mine']);
  });

  it('a company_id in the task body is ignored', async () => {
    const b = await signUpAdmin(app, 'Sneaky Tasks Co');
    const p = await project(b);
    const created = await addTask(
      p.id,
      {
        title: 'Sneak',
        ...{ companyId: admin.session.company.id, company_id: admin.session.company.id },
      },
      b,
    );
    const [row] = await tdb.db.select().from(projectTasks).where(eq(projectTasks.id, created.id));
    expect(row?.companyId).toBe(b.session.company.id);
  });

  it('Staff may list tasks but not change them; Manager may', async () => {
    const p = await project();
    const task = await addTask(p.id, { title: 'Guarded' });
    const staff = await signInWithRole(app, admin, 'Staff');
    expect((await staff.browser.get(tasksUrl(p.id))).statusCode).toBe(200);
    expect((await staff.browser.post(tasksUrl(p.id), { title: 'No' })).statusCode).toBe(403);
    expect((await patchTask(staff, p.id, task.id, { title: 'No' })).statusCode).toBe(403);
    expect((await deleteTask(staff, p.id, task.id)).statusCode).toBe(403);

    const manager = await signInWithRole(app, admin, 'Manager');
    const added = await addTask(p.id, { title: 'By manager' }, manager);
    const toggled = await patchTask(manager, p.id, task.id, { title: 'Guarded', status: 'DONE' });
    expect(toggled.statusCode).toBe(200);
    expect((await deleteTask(manager, p.id, added.id)).statusCode).toBe(204);
  });
});
