/**
 * Company user queries. `user` is a global auth table (no RLS: login runs before a company is
 * known), so EVERY query here filters by `t.companyId` explicitly; the joined `roles` row is
 * RLS-scoped as well. Creating a user reuses the auth repo (user + credential in one go).
 */
import { and, eq, sql } from 'drizzle-orm';
import { roles, user } from '../../../db/schema/index.js';
import {
  listOrderBy,
  listPage,
  listSpec,
  listWhere,
  type ListPage,
  type ListQuery,
} from '../../../core/list/list-page.js';
import type { TenantTx } from '../../../core/tenant/with-tenant.js';

export interface UserRow {
  id: string;
  name: string;
  email: string;
  mobile: string | null;
  isActive: boolean;
  mustChangePassword: boolean;
  createdAt: Date;
  roleId: string;
  roleName: string;
  roleIsAdmin: boolean;
}

export type UserSort = 'name' | 'email' | 'createdAt';

const columns = {
  id: user.id,
  name: user.name,
  email: user.email,
  mobile: user.mobile,
  isActive: user.isActive,
  mustChangePassword: user.mustChangePassword,
  createdAt: user.createdAt,
  roleId: roles.id,
  roleName: roles.name,
  roleIsAdmin: roles.isAdmin,
};

const spec = listSpec<UserSort>({
  search: [user.name, user.email],
  sort: { name: sql`lower(${user.name})`, email: user.email, createdAt: user.createdAt },
  defaultSort: 'name',
  id: user.id,
  isActive: user.isActive,
});

const inCompany = (t: TenantTx) => eq(user.companyId, t.companyId);

function selectUsers(t: TenantTx) {
  return t.tx
    .select(columns)
    .from(user)
    .innerJoin(roles, and(eq(roles.id, user.roleId), eq(roles.companyId, user.companyId)));
}

export function listUsers(t: TenantTx, query: ListQuery<UserSort>): Promise<ListPage<UserRow>> {
  const where = listWhere(spec, query, inCompany(t));
  return listPage(query, {
    rows: (limit, offset) =>
      selectUsers(t)
        .where(where)
        .orderBy(...listOrderBy(spec, query))
        .limit(limit)
        .offset(offset),
    count: () => t.tx.$count(user, where),
  });
}

/** One user of the company, or null. `forUpdate` locks the user row. */
export async function findUser(
  t: TenantTx,
  id: string,
  options: { forUpdate?: boolean } = {},
): Promise<UserRow | null> {
  const query = selectUsers(t).where(and(inCompany(t), eq(user.id, id)));
  const [row] = options.forUpdate === true ? await query.for('update', { of: user }) : await query;
  return row ?? null;
}

export async function updateUser(
  t: TenantTx,
  id: string,
  values: { name?: string; mobile?: string | null; roleId?: string; isActive?: boolean },
): Promise<void> {
  await t.tx
    .update(user)
    .set(values)
    .where(and(inCompany(t), eq(user.id, id)));
}
