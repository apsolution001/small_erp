/**
 * Project queries. Every function takes a `TenantTx`, so it only runs inside a transaction bound
 * to the session's company, and every query ALSO filters by `t.companyId` (RLS is the second net).
 *
 * Project tasks are queried with the project; tasks never appear in list pages.
 */
import type { OptionsResponse } from '@erp/shared';
import { and, asc, eq, sql } from 'drizzle-orm';
import { customers, projectTasks, projects, user } from '../../../db/schema/index.js';
import {
  allRows,
  listOrderBy,
  listPage,
  listSpec,
  listWhere,
  searchCondition,
  type ListPage,
  type ListQuery,
} from '../../../core/list/list-page.js';
import { optionsPage } from '../../../core/list/options.js';
import type { ReferenceRow } from '../../../core/masters/active-reference.js';
import { CODE_PREFIXES, nextCode } from '../../../core/masters/next-code.js';
import type { TenantTx } from '../../../core/tenant/with-tenant.js';

export const PROJECT_CODE_UNIQUE = 'projects_company_code_uq';

export interface ProjectValues {
  code: string;
  name: string;
  customerId: string | null;
  startDate: string | null;
  targetEndDate: string | null;
  actualEndDate: string | null;
  status: string;
  ownerUserId: string | null;
  value: string | null;
  description: string | null;
}

export interface ProjectTaskValues {
  title: string;
  assigneeUserId: string | null;
  dueDate: string | null;
  status: string;
}

export interface ProjectTaskRow extends ProjectTaskValues {
  id: string;
  createdAt: Date;
  updatedAt: Date;
}

export interface ProjectRow extends ProjectValues {
  id: string;
  customerCode: string | null;
  customerName: string | null;
  ownerName: string | null;
  isActive: boolean;
  createdAt: Date;
  updatedAt: Date;
}

const columns = {
  id: projects.id,
  code: projects.code,
  name: projects.name,
  customerId: projects.customerId,
  customerCode: customers.code,
  customerName: customers.name,
  startDate: projects.startDate,
  targetEndDate: projects.targetEndDate,
  actualEndDate: projects.actualEndDate,
  status: projects.status,
  ownerUserId: projects.ownerUserId,
  ownerName: user.name,
  value: projects.value,
  description: projects.description,
  isActive: projects.isActive,
  createdAt: projects.createdAt,
  updatedAt: projects.updatedAt,
};

export type ProjectSort = 'code' | 'name';

const spec = listSpec<ProjectSort>({
  search: [projects.code, projects.name],
  sort: {
    code: projects.code,
    name: sql`lower(${projects.name})`,
  },
  defaultSort: 'code',
  id: projects.id,
  isActive: projects.isActive,
});

const inCompany = (t: TenantTx) => eq(projects.companyId, t.companyId);

function selectProjects(t: TenantTx) {
  return t.tx
    .select(columns)
    .from(projects)
    .leftJoin(customers, and(eq(customers.id, projects.customerId), eq(customers.companyId, t.companyId)))
    .leftJoin(user, eq(user.id, projects.ownerUserId));
}

export function listProjects(
  t: TenantTx,
  query: ListQuery<ProjectSort>,
): Promise<ListPage<ProjectRow>> {
  const where = listWhere(spec, query, inCompany(t));
  return listPage(query, {
    rows: (limit, offset) =>
      selectProjects(t)
        .where(where)
        .orderBy(...listOrderBy(spec, query))
        .limit(limit)
        .offset(offset),
    count: () => t.tx.$count(projects, where),
  });
}

export function allProjects(
  t: TenantTx,
  query: Pick<ListQuery<ProjectSort>, 'q' | 'status' | 'sort' | 'dir'>,
): Promise<ProjectRow[]> {
  const where = listWhere(spec, query, inCompany(t));
  return allRows((limit, offset) =>
    selectProjects(t)
      .where(where)
      .orderBy(...listOrderBy(spec, query))
      .limit(limit)
      .offset(offset),
  );
}

const optionColumns = {
  id: projects.id,
  code: projects.code,
  name: projects.name,
  isActive: projects.isActive,
};

export function projectOptions(
  t: TenantTx,
  query: { q?: string | undefined; include?: string | undefined },
): Promise<OptionsResponse> {
  return optionsPage(query, {
    search: (limit) =>
      t.tx
        .select(optionColumns)
        .from(projects)
        .where(and(inCompany(t), eq(projects.isActive, true), searchCondition(spec.search, query.q)))
        .orderBy(asc(projects.code), asc(projects.id))
        .limit(limit),
    byId: async (id) => {
      const [row] = await t.tx
        .select(optionColumns)
        .from(projects)
        .where(and(inCompany(t), eq(projects.id, id)));
      return row ?? null;
    },
  });
}

export async function findProject(
  t: TenantTx,
  id: string,
  options: { forUpdate?: boolean; withTasks?: boolean } = {},
): Promise<(ProjectRow & { tasks?: ProjectTaskRow[] }) | null> {
  const query = selectProjects(t).where(and(inCompany(t), eq(projects.id, id)));
  const [row] =
    options.forUpdate === true ? await query.for('update', { of: projects }) : await query;
  if (!row) return null;

  if (options.withTasks === true) {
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
      .where(and(eq(projectTasks.projectId, id), eq(projectTasks.companyId, t.companyId)))
      .orderBy(asc(projectTasks.createdAt));
    return { ...row, tasks };
  }

  return row;
}

export async function findProjectReference(t: TenantTx, id: string): Promise<ReferenceRow | null> {
  const [row] = await t.tx
    .select({ isActive: projects.isActive, display: projects.code })
    .from(projects)
    .where(and(inCompany(t), eq(projects.id, id)));
  return row ?? null;
}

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

export async function insertProjectTask(
  t: TenantTx,
  projectId: string,
  values: ProjectTaskValues,
  userId: string,
): Promise<string> {
  const [row] = await t.tx
    .insert(projectTasks)
    .values({
      ...values,
      projectId,
      companyId: t.companyId,
      createdBy: userId,
      updatedBy: userId,
    })
    .returning({ id: projectTasks.id });
  if (!row) throw new Error('Project task insert returned no row');
  return row.id;
}

export async function updateProjectTask(
  t: TenantTx,
  taskId: string,
  values: Partial<ProjectTaskValues>,
  userId: string,
): Promise<void> {
  const updated = await t.tx
    .update(projectTasks)
    .set({ ...values, updatedBy: userId })
    .where(and(eq(projectTasks.id, taskId), eq(projectTasks.companyId, t.companyId)))
    .returning({ id: projectTasks.id });
  if (updated.length === 0) throw new Error(`Task ${taskId} not found`);
}

export async function deleteProjectTask(
  t: TenantTx,
  taskId: string,
): Promise<void> {
  await t.tx.delete(projectTasks).where(eq(projectTasks.id, taskId));
}

export function nextProjectCode(t: TenantTx): Promise<string> {
  return nextCode(
    t,
    { table: projects, code: projects.code, companyId: projects.companyId },
    CODE_PREFIXES.project,
  );
}
