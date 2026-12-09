/**
 * Role queries (tenant-scoped: `TenantTx` + explicit `company_id` filter, RLS underneath).
 * Permissions of a page of roles are read in ONE query (no N+1); the Admin role has no permission
 * rows (it always has every key).
 */
import { ALL_PERMISSIONS, type OptionsResponse, type PermissionKey } from '@erp/shared';
import { and, asc, eq, inArray, sql } from 'drizzle-orm';
import { rolePermissions, roles, user } from '../../../db/schema/index.js';
import {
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
import type { TenantTx } from '../../../core/tenant/with-tenant.js';

/** The unique index behind "a role with this name already exists" (any case). */
export const ROLE_NAME_UNIQUE = 'roles_company_name_uq';

export interface RoleRow {
  id: string;
  name: string;
  isAdmin: boolean;
  isDefault: boolean;
  isActive: boolean;
  userCount: number;
}

export interface RoleWithPermissions extends RoleRow {
  permissions: PermissionKey[];
}

export type RoleSort = 'name';

const KNOWN_PERMISSIONS: ReadonlySet<string> = new Set(ALL_PERMISSIONS);

/**
 * Users holding the role. The outer column is written out in full on purpose: inside a subquery
 * Drizzle renders `${roles.id}` as a bare `"id"`, which would bind to the subquery's own table.
 */
const userCount = sql<number>`(select count(*)::int from "user" u where u.role_id = "roles"."id")`;

const columns = {
  id: roles.id,
  name: roles.name,
  isAdmin: roles.isAdmin,
  isDefault: roles.isDefault,
  isActive: roles.isActive,
  userCount,
};

const spec = listSpec<RoleSort>({
  search: [roles.name],
  sort: { name: sql`lower(${roles.name})` },
  defaultSort: 'name',
  id: roles.id,
  isActive: roles.isActive,
});

const inCompany = (t: TenantTx) => eq(roles.companyId, t.companyId);

/** Adds each role's permission keys (registry order; Admin = every key). */
async function withPermissions(t: TenantTx, rows: RoleRow[]): Promise<RoleWithPermissions[]> {
  const ids = rows.filter((row) => !row.isAdmin).map((row) => row.id);
  const granted = new Map<string, Set<string>>();
  if (ids.length > 0) {
    const found = await t.tx
      .select({ roleId: rolePermissions.roleId, permission: rolePermissions.permission })
      .from(rolePermissions)
      .where(inArray(rolePermissions.roleId, ids));
    for (const { roleId, permission } of found) {
      const keys = granted.get(roleId) ?? new Set<string>();
      keys.add(permission);
      granted.set(roleId, keys);
    }
  }
  return rows.map((row) => ({
    ...row,
    permissions: row.isAdmin
      ? [...ALL_PERMISSIONS]
      : ALL_PERMISSIONS.filter((key) => granted.get(row.id)?.has(key) === true),
  }));
}

export async function listRoles(
  t: TenantTx,
  query: ListQuery<RoleSort>,
): Promise<ListPage<RoleWithPermissions>> {
  const where = listWhere(spec, query, inCompany(t));
  const page = await listPage(query, {
    rows: (limit, offset) =>
      t.tx
        .select(columns)
        .from(roles)
        .where(where)
        .orderBy(...listOrderBy(spec, query))
        .limit(limit)
        .offset(offset),
    count: () => t.tx.$count(roles, where),
  });
  return { ...page, items: await withPermissions(t, page.items) };
}

const optionColumns = {
  id: roles.id,
  code: sql<string | null>`null`,
  name: roles.name,
  isActive: roles.isActive,
};

export function roleOptions(
  t: TenantTx,
  query: { q?: string | undefined; include?: string | undefined },
): Promise<OptionsResponse> {
  return optionsPage(query, {
    search: (limit) =>
      t.tx
        .select(optionColumns)
        .from(roles)
        .where(and(inCompany(t), eq(roles.isActive, true), searchCondition(spec.search, query.q)))
        .orderBy(asc(sql`lower(${roles.name})`), asc(roles.id))
        .limit(limit),
    byId: async (id) => {
      const [row] = await t.tx
        .select(optionColumns)
        .from(roles)
        .where(and(inCompany(t), eq(roles.id, id)));
      return row ?? null;
    },
  });
}

/** One role of the company with its permissions, or null. `forUpdate` locks the role row. */
export async function findRole(
  t: TenantTx,
  id: string,
  options: { forUpdate?: boolean } = {},
): Promise<RoleWithPermissions | null> {
  const query = t.tx
    .select(columns)
    .from(roles)
    .where(and(inCompany(t), eq(roles.id, id)));
  const [row] = options.forUpdate === true ? await query.for('update') : await query;
  if (!row) return null;
  const [full] = await withPermissions(t, [row]);
  return full ?? null;
}

/**
 * For the active-reference rule (a user's role). Takes a SHARE lock, so a role cannot be
 * deactivated while a user is being given it in another transaction.
 */
export async function findRoleReference(
  t: TenantTx,
  id: string,
): Promise<(ReferenceRow & { isAdmin: boolean; name: string }) | null> {
  const [row] = await t.tx
    .select({
      isActive: roles.isActive,
      display: roles.name,
      name: roles.name,
      isAdmin: roles.isAdmin,
    })
    .from(roles)
    .where(and(inCompany(t), eq(roles.id, id)))
    .for('share');
  return row ?? null;
}

/**
 * Locks the company's Admin role row. Every change that can reduce the number of active Admin
 * users takes this lock first, so two such changes run one after the other and the "at least one
 * active Admin" check can never be raced.
 */
export async function lockAdminRole(t: TenantTx): Promise<string> {
  const [row] = await t.tx
    .select({ id: roles.id })
    .from(roles)
    .where(and(inCompany(t), eq(roles.isAdmin, true)))
    .for('update');
  if (!row) throw new Error(`Company ${t.companyId} has no Admin role`);
  return row.id;
}

/** Active users holding the Admin role, optionally not counting one user. */
export async function countActiveAdmins(t: TenantTx, exceptUserId?: string): Promise<number> {
  const [row] = await t.tx
    .select({ count: sql<number>`count(*)::int` })
    .from(user)
    .innerJoin(roles, eq(roles.id, user.roleId))
    .where(
      and(
        eq(user.companyId, t.companyId),
        eq(roles.isAdmin, true),
        eq(user.isActive, true),
        exceptUserId === undefined ? undefined : sql`${user.id} <> ${exceptUserId}`,
      ),
    );
  return row?.count ?? 0;
}

export async function insertRole(t: TenantTx, name: string): Promise<string> {
  const [row] = await t.tx
    .insert(roles)
    .values({ companyId: t.companyId, name })
    .returning({ id: roles.id });
  if (!row) throw new Error('Role insert returned no row');
  return row.id;
}

export async function updateRole(
  t: TenantTx,
  id: string,
  values: { name?: string; isActive?: boolean },
): Promise<void> {
  await t.tx
    .update(roles)
    .set(values)
    .where(and(inCompany(t), eq(roles.id, id)));
}

/** Replaces the role's ticked permissions with `keys` (unknown keys are never stored). */
export async function replacePermissions(
  t: TenantTx,
  roleId: string,
  keys: readonly PermissionKey[],
): Promise<void> {
  await t.tx.delete(rolePermissions).where(eq(rolePermissions.roleId, roleId));
  const rows = keys
    .filter((key) => KNOWN_PERMISSIONS.has(key))
    .map((permission) => ({ roleId, permission }));
  if (rows.length > 0) await t.tx.insert(rolePermissions).values(rows);
}
