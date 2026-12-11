/**
 * Project task rules (owner-approved defaults 2026-12-11: title, assignee, due date, Open / Done):
 * - a task always belongs to a project of the session's company; an unknown or other company's
 *   project or task is "not found" (404);
 * - a NEWLY selected assignee must be an active user of the same company; keeping the saved one is
 *   always allowed;
 * - a project holds at most `MAX_PROJECT_TASKS` tasks (409 `not_allowed`);
 * - every change locks the project row first (`FOR UPDATE OF projects`), so concurrent task saves
 *   of one project run one after the other (the task cap cannot be overrun by a race);
 * - create / update / delete are audited in the same transaction (`project_task` rows, each with
 *   its project id).
 */
import {
  MAX_PROJECT_TASKS,
  type ProjectTask,
  type ProjectTaskList,
  type projectTaskInputSchema,
} from '@erp/shared';
import type { z } from 'zod';
import { changedFields, createdFields, writeAudit } from '../../../core/audit/audit.js';
import { AppError } from '../../../core/http/app-error.js';
import { assertActiveReferences } from '../../../core/masters/active-reference.js';
import type { ServiceContext } from '../../../core/tenant/request-scope.js';
import { withTenant, type TenantTx } from '../../../core/tenant/with-tenant.js';
import {
  countProjectTasks,
  deleteProjectTask,
  findProjectTask,
  insertProjectTask,
  listProjectTasks,
  updateProjectTask,
  type ProjectTaskRow,
  type ProjectTaskValues,
} from './project-task.repo.js';
import { findProject, findUserReference } from './project.repo.js';
import { lockedProject, PROJECT_NOT_FOUND } from './project.service.js';

const ENTITY = 'project_task';
const TASK_NOT_FOUND = 'This task was not found. It may have been deleted.';

/** A parsed (validated) task body. */
export type ProjectTaskData = z.output<typeof projectTaskInputSchema>;

export function toProjectTask(row: ProjectTaskRow): ProjectTask {
  return {
    id: row.id,
    projectId: row.projectId,
    title: row.title,
    assignee:
      row.assigneeId !== null && row.assigneeName !== null
        ? { id: row.assigneeId, name: row.assigneeName }
        : null,
    dueDate: row.dueDate,
    status: row.status,
    createdAt: row.createdAt.toISOString(),
    updatedAt: row.updatedAt.toISOString(),
  };
}

function toValues(input: ProjectTaskData): ProjectTaskValues {
  return {
    title: input.title,
    assigneeId: input.assigneeId,
    dueDate: input.dueDate,
    status: input.status,
  };
}

function assertAssignee(
  t: TenantTx,
  values: ProjectTaskValues,
  before: ProjectTaskRow | null,
): Promise<void> {
  return assertActiveReferences([
    {
      path: 'assigneeId',
      label: 'Assignee',
      id: values.assigneeId,
      savedId: before?.assigneeId,
      load: (id) => findUserReference(t, id),
    },
  ]);
}

async function lockedTask(t: TenantTx, projectId: string, taskId: string) {
  const row = await findProjectTask(t, projectId, taskId, { forUpdate: true });
  if (!row) throw new AppError('not_found', TASK_NOT_FOUND);
  return row;
}

async function reread(t: TenantTx, projectId: string, taskId: string): Promise<ProjectTaskRow> {
  const row = await findProjectTask(t, projectId, taskId);
  if (!row) throw new Error(`Task ${taskId} vanished inside its own transaction`);
  return row;
}

/** Every task of the project (open first). */
export function listTasks(ctx: ServiceContext, projectId: string): Promise<ProjectTaskList> {
  return withTenant(ctx.db, ctx.scope.companyId, async (t) => {
    if (!(await findProject(t, projectId))) throw new AppError('not_found', PROJECT_NOT_FOUND);
    const rows = await listProjectTasks(t, projectId);
    return { items: rows.map(toProjectTask) };
  });
}

export function addTask(
  ctx: ServiceContext,
  projectId: string,
  input: ProjectTaskData,
): Promise<ProjectTask> {
  const values = toValues(input);
  return withTenant(ctx.db, ctx.scope.companyId, async (t) => {
    const project = await lockedProject(t, projectId);
    if ((await countProjectTasks(t, projectId)) >= MAX_PROJECT_TASKS) {
      throw new AppError(
        'not_allowed',
        `Project ${project.code} already has ${String(MAX_PROJECT_TASKS)} tasks, the most allowed. Delete a finished task first.`,
        { limit: MAX_PROJECT_TASKS },
      );
    }
    await assertAssignee(t, values, null);
    const id = await insertProjectTask(t, projectId, values, ctx.scope.userId);
    await writeAudit(t.tx, ctx.scope, {
      action: 'projects.project.task.create',
      entityType: ENTITY,
      entityId: id,
      changes: { projectId: { to: projectId }, ...createdFields(values) },
    });
    return toProjectTask(await reread(t, projectId, id));
  });
}

export function updateTask(
  ctx: ServiceContext,
  projectId: string,
  taskId: string,
  input: ProjectTaskData,
): Promise<ProjectTask> {
  const values = toValues(input);
  return withTenant(ctx.db, ctx.scope.companyId, async (t) => {
    await lockedProject(t, projectId);
    const before = await lockedTask(t, projectId, taskId);
    await assertAssignee(t, values, before);
    const changes = changedFields(before, values);
    if (!changes) return toProjectTask(before);
    await updateProjectTask(t, projectId, taskId, values, ctx.scope.userId);
    await writeAudit(t.tx, ctx.scope, {
      action: 'projects.project.task.update',
      entityType: ENTITY,
      entityId: taskId,
      changes: { projectId, ...changes },
    });
    return toProjectTask(await reread(t, projectId, taskId));
  });
}

export function deleteTask(ctx: ServiceContext, projectId: string, taskId: string): Promise<void> {
  return withTenant(ctx.db, ctx.scope.companyId, async (t) => {
    await lockedProject(t, projectId);
    const before = await lockedTask(t, projectId, taskId);
    await deleteProjectTask(t, projectId, taskId);
    await writeAudit(t.tx, ctx.scope, {
      action: 'projects.project.task.delete',
      entityType: ENTITY,
      entityId: taskId,
      changes: {
        projectId,
        title: { from: before.title },
        assigneeId: { from: before.assigneeId },
        dueDate: { from: before.dueDate },
        status: { from: before.status },
      },
    });
  });
}
