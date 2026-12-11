/**
 * Project task queries. Every function takes a `TenantTx` and ALSO filters by `t.companyId` (RLS is
 * the second net). A task is always read through its project id, so a task id of another project
 * (or company) is "not found".
 *
 * The assignee (`user`, a global auth table without RLS) is LEFT JOINed limited to the same
 * company, so a task can never show another company's user.
 */
import type { ProjectTaskStatus } from '@erp/shared';
import { and, asc, count, eq, sql } from 'drizzle-orm';
import { projectTasks, user } from '../../../db/schema/index.js';
import type { TenantTx } from '../../../core/tenant/with-tenant.js';

/** The stored columns a task save writes. */
export interface ProjectTaskValues {
  title: string;
  assigneeId: string | null;
  /** `YYYY-MM-DD`. */
  dueDate: string | null;
  status: ProjectTaskStatus;
}

export interface ProjectTaskRow extends ProjectTaskValues {
  id: string;
  projectId: string;
  assigneeName: string | null;
  createdAt: Date;
  updatedAt: Date;
}

const inCompany = (t: TenantTx) => eq(projectTasks.companyId, t.companyId);

const sameCompanyAssignee = (t: TenantTx) =>
  and(eq(user.id, projectTasks.assigneeId), eq(user.companyId, t.companyId));

const columns = {
  id: projectTasks.id,
  projectId: projectTasks.projectId,
  title: projectTasks.title,
  assigneeId: projectTasks.assigneeId,
  assigneeName: user.name,
  dueDate: projectTasks.dueDate,
  // The column is constrained to the contract's statuses (`project_tasks_status_ck`).
  status: sql<ProjectTaskStatus>`${projectTasks.status}`,
  createdAt: projectTasks.createdAt,
  updatedAt: projectTasks.updatedAt,
};

function selectTasks(t: TenantTx) {
  return t.tx.select(columns).from(projectTasks).leftJoin(user, sameCompanyAssignee(t));
}

/** Every task of the project: open ones first, then by due date (none last), then oldest first. */
export function listProjectTasks(t: TenantTx, projectId: string): Promise<ProjectTaskRow[]> {
  return selectTasks(t)
    .where(and(inCompany(t), eq(projectTasks.projectId, projectId)))
    .orderBy(
      sql`${projectTasks.status} = 'DONE'`,
      sql`${projectTasks.dueDate} asc nulls last`,
      asc(projectTasks.createdAt),
      asc(projectTasks.id),
    );
}

/** One task of the project, or null. `forUpdate` locks the task row only. */
export async function findProjectTask(
  t: TenantTx,
  projectId: string,
  taskId: string,
  options: { forUpdate?: boolean } = {},
): Promise<ProjectTaskRow | null> {
  const query = selectTasks(t).where(
    and(inCompany(t), eq(projectTasks.projectId, projectId), eq(projectTasks.id, taskId)),
  );
  const [row] =
    options.forUpdate === true ? await query.for('update', { of: projectTasks }) : await query;
  return row ?? null;
}

export async function countProjectTasks(t: TenantTx, projectId: string): Promise<number> {
  const [row] = await t.tx
    .select({ total: count() })
    .from(projectTasks)
    .where(and(inCompany(t), eq(projectTasks.projectId, projectId)));
  return row?.total ?? 0;
}

/** Inserts and returns the new id (callers re-read with `findProjectTask` for the assignee). */
export async function insertProjectTask(
  t: TenantTx,
  projectId: string,
  values: ProjectTaskValues,
  userId: string,
): Promise<string> {
  const [row] = await t.tx
    .insert(projectTasks)
    .values({ ...values, projectId, companyId: t.companyId, createdBy: userId, updatedBy: userId })
    .returning({ id: projectTasks.id });
  if (!row) throw new Error('Project task insert returned no row');
  return row.id;
}

export async function updateProjectTask(
  t: TenantTx,
  projectId: string,
  taskId: string,
  values: ProjectTaskValues,
  userId: string,
): Promise<void> {
  const updated = await t.tx
    .update(projectTasks)
    .set({ ...values, updatedBy: userId })
    .where(and(inCompany(t), eq(projectTasks.projectId, projectId), eq(projectTasks.id, taskId)))
    .returning({ id: projectTasks.id });
  if (updated.length === 0) throw new Error(`Task ${taskId} vanished inside its own transaction`);
}

export async function deleteProjectTask(
  t: TenantTx,
  projectId: string,
  taskId: string,
): Promise<void> {
  const deleted = await t.tx
    .delete(projectTasks)
    .where(and(inCompany(t), eq(projectTasks.projectId, projectId), eq(projectTasks.id, taskId)))
    .returning({ id: projectTasks.id });
  if (deleted.length === 0) throw new Error(`Task ${taskId} vanished inside its own transaction`);
}
