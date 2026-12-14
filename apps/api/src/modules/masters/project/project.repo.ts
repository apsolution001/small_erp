/**
 * Project queries. Every function takes a `TenantTx`, so it only runs inside a transaction bound
 * to the session's company, and every query ALSO filters by `t.companyId` (RLS is the second net).
 *
 * The customer is LEFT JOINed and the owner INNER JOINed, each limited to the same company, so a
 * row can never show another company's names. `user` is a global auth table without RLS, so its
 * company condition is the only guard there. The task counts are scalar subqueries on the same
 * company's tasks; Postgres runs them for the returned page only. The count query runs over the
 * same joins because the search also matches the customer's name.
 */
import { projectStatusSchema, type ProjectStatus } from '@erp/shared';
import { and, count, eq, lt, notInArray, sql, type SQL } from 'drizzle-orm';
import { customers, projects, projectTasks, user } from '../../../db/schema/index.js';
import {
  allRows,
  listOrderBy,
  listPage,
  listSpec,
  listWhere,
  type ListPage,
  type ListQuery,
} from '../../../core/list/list-page.js';
import type { ReferenceRow } from '../../../core/masters/active-reference.js';
import { CODE_PREFIXES, nextCode } from '../../../core/masters/next-code.js';
import type { TenantTx } from '../../../core/tenant/with-tenant.js';

export const PROJECT_CODE_UNIQUE = 'projects_company_code_uq';

/** Lifecycle statuses that end a project (contract `CLOSED_PROJECT_STATUSES`). */
const CLOSED_STATUSES: ProjectStatus[] = ['COMPLETED', 'CANCELLED'];

/** The stored columns a save writes. */
export interface ProjectValues {
  code: string;
  name: string;
  customerId: string | null;
  /** `YYYY-MM-DD`. */
  startDate: string | null;
  targetEndDate: string | null;
  actualEndDate: string | null;
  status: ProjectStatus;
  ownerId: string;
  /** numeric(15,2) as Postgres prints it (`1500.00`). */
  value: string | null;
  description: string | null;
}

export interface ProjectRow extends ProjectValues {
  id: string;
  customerCode: string | null;
  customerName: string | null;
  ownerName: string;
  taskCount: number;
  doneTaskCount: number;
  isActive: boolean;
  createdAt: Date;
  updatedAt: Date;
}

export type ProjectSort = 'code' | 'name' | 'status' | 'targetEndDate';

/** Parsed `projectListQuerySchema`; `today` (`YYYY-MM-DD`) is set by the service for `overdue`. */
export type ProjectListQuery = ListQuery<ProjectSort> & {
  projectStatus?: ProjectStatus | undefined;
  customerId?: string | undefined;
  ownerId?: string | undefined;
  overdue?: 'true' | undefined;
  today: string;
};
export type ProjectExportQuery = Omit<ProjectListQuery, 'page' | 'pageSize'>;

const inCompany = (t: TenantTx) => eq(projects.companyId, t.companyId);

const sameCompanyCustomer = (t: TenantTx) =>
  and(eq(customers.id, projects.customerId), eq(customers.companyId, t.companyId));
const sameCompanyOwner = (t: TenantTx) =>
  and(eq(user.id, projects.ownerId), eq(user.companyId, t.companyId));

/** Tasks of the row's project, in the same company (`status` = null: all tasks). */
function taskCount(t: TenantTx, status: 'DONE' | null): SQL<number> {
  const byStatus = status === null ? sql`` : sql` and ${projectTasks.status} = ${status}`;
  return sql<number>`(select count(*)::int from ${projectTasks} where ${projectTasks.projectId} = ${projects.id} and ${projectTasks.companyId} = ${t.companyId}${byStatus})`.mapWith(
    Number,
  );
}

function columns(t: TenantTx) {
  return {
    id: projects.id,
    code: projects.code,
    name: projects.name,
    customerId: projects.customerId,
    customerCode: customers.code,
    customerName: customers.name,
    startDate: projects.startDate,
    targetEndDate: projects.targetEndDate,
    actualEndDate: projects.actualEndDate,
    // The column is constrained to the contract's statuses (`projects_status_ck`).
    status: sql<ProjectStatus>`${projects.status}`,
    ownerId: projects.ownerId,
    ownerName: user.name,
    value: projects.value,
    description: projects.description,
    taskCount: taskCount(t, null),
    doneTaskCount: taskCount(t, 'DONE'),
    isActive: projects.isActive,
    createdAt: projects.createdAt,
    updatedAt: projects.updatedAt,
  };
}

/** Status sorts in lifecycle order (Planned → Active → On hold → Completed → Cancelled). */
const statusOrder = sql`array_position(array[${sql.join(
  projectStatusSchema.options.map((status) => sql`${status}`),
  sql`, `,
)}]::text[], ${projects.status})`;

const spec = listSpec<ProjectSort>({
  search: [projects.code, projects.name, customers.name],
  sort: {
    code: projects.code,
    name: sql`lower(${projects.name})`,
    status: statusOrder,
    targetEndDate: projects.targetEndDate,
  },
  defaultSort: 'code',
  id: projects.id,
  isActive: projects.isActive,
});

/** `projects LEFT JOIN customers JOIN user`, all of the same company. */
function selectProjects(t: TenantTx) {
  return t.tx
    .select(columns(t))
    .from(projects)
    .leftJoin(customers, sameCompanyCustomer(t))
    .innerJoin(user, sameCompanyOwner(t));
}

/** Overdue: target end date before `today` and not Completed / Cancelled. */
export function overdueCondition(today: string): SQL | undefined {
  return and(lt(projects.targetEndDate, today), notInArray(projects.status, CLOSED_STATUSES));
}

function listFilter(t: TenantTx, query: Omit<ProjectExportQuery, 'sort' | 'dir'>): SQL | undefined {
  return listWhere(
    spec,
    query,
    inCompany(t),
    query.projectStatus === undefined ? undefined : eq(projects.status, query.projectStatus),
    query.customerId === undefined ? undefined : eq(projects.customerId, query.customerId),
    query.ownerId === undefined ? undefined : eq(projects.ownerId, query.ownerId),
    query.overdue === 'true' ? overdueCondition(query.today) : undefined,
  );
}

async function countProjects(t: TenantTx, where: SQL | undefined): Promise<number> {
  const [row] = await t.tx
    .select({ total: count() })
    .from(projects)
    .leftJoin(customers, sameCompanyCustomer(t))
    .innerJoin(user, sameCompanyOwner(t))
    .where(where);
  return row?.total ?? 0;
}

export function listProjects(t: TenantTx, query: ProjectListQuery): Promise<ListPage<ProjectRow>> {
  const where = listFilter(t, query);
  return listPage(query, {
    rows: (limit, offset) =>
      selectProjects(t)
        .where(where)
        .orderBy(...listOrderBy(spec, query))
        .limit(limit)
        .offset(offset),
    count: () => countProjects(t, where),
  });
}

/** Every row matching the list filters, in list order (export). */
export function allProjects(t: TenantTx, query: ProjectExportQuery): Promise<ProjectRow[]> {
  const where = listFilter(t, query);
  return allRows((limit, offset) =>
    selectProjects(t)
      .where(where)
      .orderBy(...listOrderBy(spec, query))
      .limit(limit)
      .offset(offset),
  );
}

/**
 * One project of the company, or null. `forUpdate` locks the project row only
 * (`FOR UPDATE OF projects`, so the joined customer and user are never locked).
 */
export async function findProject(
  t: TenantTx,
  id: string,
  options: { forUpdate?: boolean } = {},
): Promise<ProjectRow | null> {
  const query = selectProjects(t).where(and(inCompany(t), eq(projects.id, id)));
  const [row] =
    options.forUpdate === true ? await query.for('update', { of: projects }) : await query;
  return row ?? null;
}

/** Read-only: a user of the company (status + name), for the owner / assignee references. */
export async function findUserReference(t: TenantTx, id: string): Promise<ReferenceRow | null> {
  const [row] = await t.tx
    .select({ isActive: user.isActive, display: user.name })
    .from(user)
    .where(and(eq(user.companyId, t.companyId), eq(user.id, id)));
  return row ?? null;
}

/** Inserts and returns the new id (callers re-read with `findProject` for the joins). */
export async function insertProject(
  t: TenantTx,
  values: ProjectValues,
  userId: string,
): Promise<string> {
  const [row] = await t.tx
    .insert(projects)
    .values({ ...values, companyId: t.companyId, createdBy: userId, updatedBy: userId })
    .returning({ id: projects.id });
  if (!row) throw new Error('Project insert returned no row');
  return row.id;
}

export async function updateProject(
  t: TenantTx,
  id: string,
  values: Partial<ProjectValues> & { isActive?: boolean },
  userId: string,
): Promise<void> {
  const updated = await t.tx
    .update(projects)
    .set({ ...values, updatedBy: userId })
    .where(and(inCompany(t), eq(projects.id, id)))
    .returning({ id: projects.id });
  if (updated.length === 0) throw new Error(`Project ${id} vanished inside its own transaction`);
}

export function nextProjectCode(t: TenantTx): Promise<string> {
  return nextCode(
    t,
    { table: projects, code: projects.code, companyId: projects.companyId },
    CODE_PREFIXES.project,
  );
}
