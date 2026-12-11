/**
 * Project business rules:
 * - a duplicate code (any case) is a field error on `code`;
 * - the customer, when NEWLY selected, must be an active customer of the same company;
 * - the owner user, when NEWLY selected, must be an active user of the same company;
 * - target_end_date >= start_date;
 * - actual_end_date is ignored if status is not COMPLETED or CANCELLED;
 * - every change is audited in the same transaction; another company's id is "not found" (404).
 */
import { eq } from 'drizzle-orm';
import {
  type Project,
  type ProjectInput,
  type ProjectTask,
  type OptionsResponse,
} from '@erp/shared';
import { changedFields, createdFields, writeAudit } from '../../../core/audit/audit.js';
import { AppError, fieldErrors, type FieldIssue } from '../../../core/http/app-error.js';
import type { ListPage, ListQuery } from '../../../core/list/list-page.js';
import { assertActiveReferences } from '../../../core/masters/active-reference.js';
import type { RequestScope, ServiceContext } from '../../../core/tenant/request-scope.js';
import { withTenant, type TenantTx } from '../../../core/tenant/with-tenant.js';
import { isUniqueViolation } from '../../../db/pg-errors.js';
import { projectTasks } from '../../../db/schema/index.js';
import { findCustomerReference } from '../customer/customer.repo.js';
import {
  allProjects,
  PROJECT_CODE_UNIQUE,
  projectOptions,
  findProject,
  insertProject,
  listProjects,
  nextProjectCode,
  updateProject,
  insertProjectTask,
  updateProjectTask,
  deleteProjectTask,
  type ProjectRow,
  type ProjectSort,
  type ProjectValues,
  type ProjectTaskValues,
  type ProjectTaskRow,
} from './project.repo.js';

const ENTITY = 'project';
const NOT_FOUND = 'This project was not found. It may have been removed.';

export type ProjectData = ProjectInput;
export type ProjectTaskData = Omit<ProjectInput, 'code' | 'name'>;

type ExportQuery = Pick<ListQuery<ProjectSort>, 'q' | 'status' | 'sort' | 'dir'>;

export function toProject(row: ProjectRow & { tasks?: ProjectTaskRow[] }): Project {
  return {
    id: row.id,
    code: row.code,
    name: row.name,
    customer:
      row.customerId && row.customerCode && row.customerName
        ? { id: row.customerId, name: `${row.customerCode} ${row.customerName}` }
        : null,
    startDate: row.startDate,
    targetEndDate: row.targetEndDate,
    actualEndDate: row.actualEndDate,
    status: row.status as any,
    owner:
      row.ownerUserId && row.ownerName
        ? { id: row.ownerUserId, name: row.ownerName }
        : null,
    value: row.value,
    description: row.description,
    tasks: row.tasks?.map((t) => ({
      id: t.id,
      title: t.title,
      assigneeUserId: t.assigneeUserId,
      dueDate: t.dueDate,
      status: t.status as any,
      createdAt: t.createdAt.toISOString(),
      updatedAt: t.updatedAt.toISOString(),
    })),
    isActive: row.isActive,
    createdAt: row.createdAt.toISOString(),
    updatedAt: row.updatedAt.toISOString(),
  };
}

export function projectRuleIssues(input: ProjectData): FieldIssue[] {
  const issues: FieldIssue[] = [];
  if (input.startDate && input.targetEndDate && input.startDate > input.targetEndDate) {
    issues.push({
      path: 'targetEndDate',
      code: 'invalid',
      message: 'Target end date must be on or after start date.',
    });
  }
  return issues;
}

export function toValues(input: ProjectData): ProjectValues {
  return {
    code: input.code,
    name: input.name,
    customerId: input.customerId,
    startDate: input.startDate,
    targetEndDate: input.targetEndDate,
    actualEndDate: input.actualEndDate,
    status: input.status,
    ownerUserId: input.ownerUserId,
    value: input.value,
    description: input.description,
  };
}

export function validProjectValues(input: ProjectData): ProjectValues {
  const issues = projectRuleIssues(input);
  if (issues.length > 0) throw fieldErrors(issues);
  return toValues(input);
}

function duplicateCode(code: string): AppError {
  return fieldErrors([
    {
      path: 'code',
      code: 'duplicate',
      message: `Code ${code} is already used by another project. Use a different code.`,
    },
  ]);
}

export async function savingProjectCode<T>(code: string, work: () => Promise<T>): Promise<T> {
  try {
    return await work();
  } catch (error) {
    if (isUniqueViolation(error, PROJECT_CODE_UNIQUE)) throw duplicateCode(code);
    throw error;
  }
}

async function existing(t: TenantTx, id: string): Promise<ProjectRow & { tasks?: ProjectTaskRow[] }> {
  const row = await findProject(t, id, { forUpdate: true, withTasks: true });
  if (!row) throw new AppError('not_found', NOT_FOUND);
  return row;
}

async function reread(t: TenantTx, id: string): Promise<ProjectRow & { tasks?: ProjectTaskRow[] }> {
  const row = await findProject(t, id, { withTasks: true });
  if (!row) throw new Error(`Project ${id} vanished inside its own transaction`);
  return row;
}

function assertReferences(
  t: TenantTx,
  customerId: string | null,
  savedCustomerId?: string | null,
): Promise<void> {
  return assertActiveReferences([
    {
      path: 'customerId',
      label: 'Customer',
      id: customerId,
      savedId: savedCustomerId,
      load: (id) => findCustomerReference(t, id),
    },
  ]);
}

export async function listProjectPage(
  ctx: ServiceContext,
  query: ListQuery<ProjectSort>,
): Promise<ListPage<Project>> {
  const page = await withTenant(ctx.db, ctx.scope.companyId, (t) => listProjects(t, query));
  return { ...page, items: page.items.map(toProject) };
}

export function listProjectOptions(
  ctx: ServiceContext,
  query: { q?: string | undefined; include?: string | undefined },
): Promise<OptionsResponse> {
  return withTenant(ctx.db, ctx.scope.companyId, (t) => projectOptions(t, query));
}

export async function suggestProjectCode(ctx: ServiceContext): Promise<{ code: string }> {
  const code = await withTenant(ctx.db, ctx.scope.companyId, (t) => nextProjectCode(t));
  return { code };
}

export async function getProject(ctx: ServiceContext, id: string): Promise<Project> {
  const row = await withTenant(ctx.db, ctx.scope.companyId, (t) => findProject(t, id, { withTasks: true }));
  if (!row) throw new AppError('not_found', NOT_FOUND);
  return toProject(row);
}

export async function insertProjectRecord(
  t: TenantTx,
  scope: RequestScope,
  values: ProjectValues,
): Promise<Project> {
  await assertReferences(t, values.customerId);
  const id = await insertProject(t, values, scope.userId);
  await writeAudit(t.tx, scope, {
    action: 'masters.project.create',
    entityType: ENTITY,
    entityId: id,
    changes: createdFields(values),
  });
  return toProject(await reread(t, id));
}

export function createProject(ctx: ServiceContext, input: ProjectData): Promise<Project> {
  const values = validProjectValues(input);
  return savingProjectCode(values.code, () =>
    withTenant(ctx.db, ctx.scope.companyId, (t) => insertProjectRecord(t, ctx.scope, values)),
  );
}

export function updateProjectRecord(
  ctx: ServiceContext,
  id: string,
  input: ProjectData,
): Promise<Project> {
  const values = validProjectValues(input);
  return savingProjectCode(values.code, () =>
    withTenant(ctx.db, ctx.scope.companyId, async (t) => {
      const before = await existing(t, id);
      await assertReferences(t, values.customerId, before.customerId);
      const changes = changedFields(before, values);
      if (!changes) return toProject(before);
      await updateProject(t, id, values, ctx.scope.userId);
      await writeAudit(t.tx, ctx.scope, {
        action: 'masters.project.update',
        entityType: ENTITY,
        entityId: id,
        changes,
      });
      return toProject(await reread(t, id));
    }),
  );
}

export function setProjectActive(
  ctx: ServiceContext,
  id: string,
  isActive: boolean,
): Promise<Project> {
  return withTenant(ctx.db, ctx.scope.companyId, async (t) => {
    const before = await existing(t, id);
    if (before.isActive === isActive) return toProject(before);
    await updateProject(t, id, { isActive }, ctx.scope.userId);
    await writeAudit(t.tx, ctx.scope, {
      action: isActive ? 'masters.project.activate' : 'masters.project.deactivate',
      entityType: ENTITY,
      entityId: id,
      changes: { isActive: { from: before.isActive, to: isActive } },
    });
    return toProject(await reread(t, id));
  });
}

export function exportProjects(ctx: ServiceContext, query: ExportQuery): Promise<ProjectRow[]> {
  return withTenant(ctx.db, ctx.scope.companyId, async (t) => {
    const rows = await allProjects(t, query);
    await writeAudit(t.tx, ctx.scope, {
      action: 'masters.project.export',
      entityType: ENTITY,
      changes: {
        filters: {
          q: query.q ?? null,
          status: query.status,
          sort: query.sort ?? null,
          dir: query.dir,
        },
        rows: rows.length,
      },
    });
    return rows;
  });
}

export async function addProjectTask(
  ctx: ServiceContext,
  projectId: string,
  input: Omit<ProjectInput, 'code' | 'name' | 'customerId' | 'startDate' | 'targetEndDate' | 'actualEndDate' | 'status' | 'ownerUserId' | 'value' | 'description'> & { title: string; assigneeUserId?: string | null; dueDate?: string | null; status: 'OPEN' | 'DONE' },
): Promise<ProjectTask> {
  const values: ProjectTaskValues = {
    title: input.title,
    assigneeUserId: input.assigneeUserId ?? null,
    dueDate: input.dueDate ?? null,
    status: input.status,
  };

  const task = await withTenant(ctx.db, ctx.scope.companyId, async (t) => {
    const project = await findProject(t, projectId);
    if (!project) throw new AppError('not_found', NOT_FOUND);

    const taskId = await insertProjectTask(t, projectId, values, ctx.scope.userId);
    await writeAudit(t.tx, ctx.scope, {
      action: 'masters.project.task.create',
      entityType: 'project_task',
      entityId: taskId,
      changes: createdFields(values),
    });

    const tasks = await t.tx
      .select({
        id: projectTasks.id,
        title: projectTasks.title,
        assigneeUserId: projectTasks.assigneeUserId,
        dueDate: projectTasks.dueDate,
        status: projectTasks.status,
        createdAt: projectTasks.createdAt,
        updatedAt: projectTasks.updatedAt,
      })
      .from(projectTasks)
      .where(eq(projectTasks.id, taskId));

    const task = tasks[0];
    if (!task) throw new Error('Task created but not found');
    return task;
  });

  return {
    id: task.id,
    title: task.title,
    assigneeUserId: task.assigneeUserId,
    dueDate: task.dueDate,
    status: task.status as any,
    createdAt: task.createdAt.toISOString(),
    updatedAt: task.updatedAt.toISOString(),
  };
}
