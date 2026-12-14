/**
 * Project business rules (owner-approved defaults 2026-12-11):
 * - a duplicate code (any case) is a field error on `code`;
 * - target end date on or after the start date (shared schema; the database check
 *   `projects_target_after_start_ck` is the second net);
 * - a NEWLY selected customer must be an active customer of the same company, and a NEWLY selected
 *   owner an active user of the same company (`assertActiveReferences`). Keeping a saved value is
 *   always allowed, so old projects stay editable;
 * - % complete = done tasks / all tasks (rounded down, 0 without tasks); overdue = target end date
 *   before today (India time) while not Completed / Cancelled;
 * - every change is audited in the same transaction; another company's id is "not found" (404).
 */
import {
  CLOSED_PROJECT_STATUSES,
  type Project,
  type ProjectStatus,
  type projectInputSchema,
  type projectListQuerySchema,
} from '@erp/shared';
import type { z } from 'zod';
import { changedFields, createdFields, writeAudit } from '../../../core/audit/audit.js';
import { AppError, fieldErrors } from '../../../core/http/app-error.js';
import type { ListPage } from '../../../core/list/list-page.js';
import { assertActiveReferences } from '../../../core/masters/active-reference.js';
import type { ServiceContext } from '../../../core/tenant/request-scope.js';
import { withTenant, type TenantTx } from '../../../core/tenant/with-tenant.js';
import { isUniqueViolation } from '../../../db/pg-errors.js';
import { findCustomerReference } from '../customer/customer.repo.js';
import {
  allProjects,
  findProject,
  findUserReference,
  insertProject,
  listProjects,
  nextProjectCode,
  PROJECT_CODE_UNIQUE,
  updateProject,
  type ProjectRow,
  type ProjectValues,
} from './project.repo.js';

const ENTITY = 'project';
export const PROJECT_NOT_FOUND = 'This project was not found. It may have been removed.';

/** The time zone whose calendar day "today" is for the overdue rule (the owner's market). */
export const PROJECT_DAY_TIME_ZONE = 'Asia/Kolkata';

/** A parsed (validated) project body. */
export type ProjectData = z.output<typeof projectInputSchema>;
/** A parsed list query (paging, search, sort, active filter and the project filters). */
export type ProjectQuery = z.output<typeof projectListQuerySchema>;
export type ProjectExportFilters = Omit<ProjectQuery, 'page' | 'pageSize'>;

/** `YYYY-MM-DD` of `now` in `timeZone`. */
export function calendarDay(now: Date, timeZone: string = PROJECT_DAY_TIME_ZONE): string {
  // en-CA formats as YYYY-MM-DD.
  return new Intl.DateTimeFormat('en-CA', {
    timeZone,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(now);
}

/** Done / all tasks as a whole percent, rounded down; 0 when there is no task. */
export function percentComplete(done: number, total: number): number {
  if (total <= 0) return 0;
  return Math.floor((Math.min(done, total) * 100) / total);
}

/** The overdue rule (same as the list filter `overdueCondition`). */
export function isOverdue(
  row: { targetEndDate: string | null; status: ProjectStatus },
  today: string,
): boolean {
  return (
    row.targetEndDate !== null &&
    row.targetEndDate < today &&
    !CLOSED_PROJECT_STATUSES.includes(row.status)
  );
}

/**
 * A money string as Postgres prints numeric(15,2): no leading zeros, two decimals
 * (`'007.5'` → `'7.50'`), so an unchanged amount typed differently is not a change.
 */
export function normaliseMoney(value: string): string {
  const [whole = '0', fraction = ''] = value.split('.');
  return `${BigInt(whole).toString()}.${fraction.padEnd(2, '0')}`;
}

export function toProject(row: ProjectRow, today: string): Project {
  return {
    id: row.id,
    code: row.code,
    name: row.name,
    customer:
      row.customerId !== null && row.customerCode !== null && row.customerName !== null
        ? { id: row.customerId, code: row.customerCode, name: row.customerName }
        : null,
    startDate: row.startDate,
    targetEndDate: row.targetEndDate,
    actualEndDate: row.actualEndDate,
    status: row.status,
    owner: { id: row.ownerId, name: row.ownerName },
    value: row.value,
    description: row.description,
    taskCount: row.taskCount,
    doneTaskCount: row.doneTaskCount,
    percentComplete: percentComplete(row.doneTaskCount, row.taskCount),
    isOverdue: isOverdue(row, today),
    isActive: row.isActive,
    createdAt: row.createdAt.toISOString(),
    updatedAt: row.updatedAt.toISOString(),
  };
}

function toValues(input: ProjectData): ProjectValues {
  return {
    code: input.code,
    name: input.name,
    customerId: input.customerId,
    startDate: input.startDate,
    targetEndDate: input.targetEndDate,
    actualEndDate: input.actualEndDate,
    status: input.status,
    ownerId: input.ownerId,
    value: input.value === null ? null : normaliseMoney(input.value),
    description: input.description,
  };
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

/** Runs a save; the code's unique index violation becomes a field error on `code`. */
async function savingCode<T>(code: string, work: () => Promise<T>): Promise<T> {
  try {
    return await work();
  } catch (error) {
    if (isUniqueViolation(error, PROJECT_CODE_UNIQUE)) throw duplicateCode(code);
    throw error;
  }
}

function assertReferences(
  t: TenantTx,
  values: ProjectValues,
  before: ProjectRow | null,
): Promise<void> {
  return assertActiveReferences([
    {
      path: 'customerId',
      label: 'Customer',
      id: values.customerId,
      savedId: before?.customerId,
      load: (id) => findCustomerReference(t, id),
    },
    {
      path: 'ownerId',
      label: 'Owner',
      id: values.ownerId,
      savedId: before?.ownerId,
      load: (id) => findUserReference(t, id),
    },
  ]);
}

/** The project locked for a change (`FOR UPDATE OF projects`), or 404. */
export async function lockedProject(t: TenantTx, id: string): Promise<ProjectRow> {
  const row = await findProject(t, id, { forUpdate: true });
  if (!row) throw new AppError('not_found', PROJECT_NOT_FOUND);
  return row;
}

async function reread(t: TenantTx, id: string): Promise<ProjectRow> {
  const row = await findProject(t, id);
  if (!row) throw new Error(`Project ${id} vanished inside its own transaction`);
  return row;
}

export async function listProjectPage(
  ctx: ServiceContext,
  query: ProjectQuery,
  now: Date = new Date(),
): Promise<ListPage<Project>> {
  const today = calendarDay(now);
  const page = await withTenant(ctx.db, ctx.scope.companyId, (t) =>
    listProjects(t, { ...query, today }),
  );
  return { ...page, items: page.items.map((row) => toProject(row, today)) };
}

export async function suggestProjectCode(ctx: ServiceContext): Promise<{ code: string }> {
  const code = await withTenant(ctx.db, ctx.scope.companyId, (t) => nextProjectCode(t));
  return { code };
}

export async function getProject(ctx: ServiceContext, id: string): Promise<Project> {
  const row = await withTenant(ctx.db, ctx.scope.companyId, (t) => findProject(t, id));
  if (!row) throw new AppError('not_found', PROJECT_NOT_FOUND);
  return toProject(row, calendarDay(new Date()));
}

export function createProject(ctx: ServiceContext, input: ProjectData): Promise<Project> {
  const values = toValues(input);
  return savingCode(values.code, () =>
    withTenant(ctx.db, ctx.scope.companyId, async (t) => {
      await assertReferences(t, values, null);
      const id = await insertProject(t, values, ctx.scope.userId);
      await writeAudit(t.tx, ctx.scope, {
        action: 'projects.project.create',
        entityType: ENTITY,
        entityId: id,
        changes: createdFields(values),
      });
      return toProject(await reread(t, id), calendarDay(new Date()));
    }),
  );
}

export function updateProjectRecord(
  ctx: ServiceContext,
  id: string,
  input: ProjectData,
): Promise<Project> {
  const values = toValues(input);
  return savingCode(values.code, () =>
    withTenant(ctx.db, ctx.scope.companyId, async (t) => {
      const before = await lockedProject(t, id);
      await assertReferences(t, values, before);
      const changes = changedFields(before, values);
      const today = calendarDay(new Date());
      if (!changes) return toProject(before, today);
      await updateProject(t, id, values, ctx.scope.userId);
      await writeAudit(t.tx, ctx.scope, {
        action: 'projects.project.update',
        entityType: ENTITY,
        entityId: id,
        changes,
      });
      return toProject(await reread(t, id), today);
    }),
  );
}

/** Deactivate (`false`) / activate (`true`). Same state: no change, no audit row. */
export function setProjectActive(
  ctx: ServiceContext,
  id: string,
  isActive: boolean,
): Promise<Project> {
  return withTenant(ctx.db, ctx.scope.companyId, async (t) => {
    const before = await lockedProject(t, id);
    const today = calendarDay(new Date());
    if (before.isActive === isActive) return toProject(before, today);
    await updateProject(t, id, { isActive }, ctx.scope.userId);
    await writeAudit(t.tx, ctx.scope, {
      action: isActive ? 'projects.project.activate' : 'projects.project.deactivate',
      entityType: ENTITY,
      entityId: id,
      changes: { isActive: { from: before.isActive, to: isActive } },
    });
    return toProject(await reread(t, id), today);
  });
}

/** Every row of the current filters (all pages), audited as one export. */
export function exportProjects(
  ctx: ServiceContext,
  query: ProjectExportFilters,
  now: Date = new Date(),
): Promise<Project[]> {
  const today = calendarDay(now);
  return withTenant(ctx.db, ctx.scope.companyId, async (t) => {
    const rows = await allProjects(t, { ...query, today });
    await writeAudit(t.tx, ctx.scope, {
      action: 'projects.project.export',
      entityType: ENTITY,
      changes: {
        filters: {
          q: query.q ?? null,
          status: query.status,
          projectStatus: query.projectStatus ?? null,
          customerId: query.customerId ?? null,
          ownerId: query.ownerId ?? null,
          overdue: query.overdue === 'true',
          sort: query.sort ?? null,
          dir: query.dir,
        },
        rows: rows.length,
      },
    });
    return rows.map((row) => toProject(row, today));
  });
}
