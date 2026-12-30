/** Team queries on `platform_users` (a platform table: never `withTenant`). */
import type { TeamMember } from '@erp/shared';
import { asc, eq, sql } from 'drizzle-orm';
import {
  listOrderBy,
  listPage,
  listSpec,
  listWhere,
  type ListPage,
  type ListQuery,
} from '../../../core/list/list-page.js';
import type { Db, Tx } from '../../../db/client.js';
import { platformUsers } from '../../../db/schema/index.js';

export type TeamSort = 'name' | 'email' | 'createdAt';

const columns = {
  id: platformUsers.id,
  name: platformUsers.name,
  email: platformUsers.email,
  isActive: platformUsers.isActive,
  mustChangePassword: platformUsers.mustChangePassword,
  lastLoginAt: platformUsers.lastLoginAt,
  createdAt: platformUsers.createdAt,
};

const spec = listSpec<TeamSort>({
  search: [platformUsers.name, platformUsers.email],
  sort: {
    name: sql`lower(${platformUsers.name})`,
    email: platformUsers.email,
    createdAt: platformUsers.createdAt,
  },
  defaultSort: 'name',
  id: platformUsers.id,
  isActive: platformUsers.isActive,
});

export async function listTeam(db: Db, query: ListQuery<TeamSort>): Promise<ListPage<TeamMember>> {
  const where = listWhere(spec, query);
  const page = await listPage(query, {
    rows: (limit, offset) =>
      db
        .select(columns)
        .from(platformUsers)
        .where(where)
        .orderBy(...listOrderBy(spec, query))
        .limit(limit)
        .offset(offset),
    count: () => db.$count(platformUsers, where),
  });
  return {
    ...page,
    items: page.items.map((row) => ({
      ...row,
      lastLoginAt: row.lastLoginAt?.toISOString() ?? null,
      createdAt: row.createdAt.toISOString(),
    })),
  };
}

export type LockedMember = Pick<
  typeof platformUsers.$inferSelect,
  'id' | 'name' | 'email' | 'isActive' | 'mustChangePassword'
>;

/** The whole team (a handful of rows), locked in one fixed order until the transaction ends. */
export function lockTeam(tx: Tx): Promise<LockedMember[]> {
  return tx
    .select({
      id: platformUsers.id,
      name: platformUsers.name,
      email: platformUsers.email,
      isActive: platformUsers.isActive,
      mustChangePassword: platformUsers.mustChangePassword,
    })
    .from(platformUsers)
    .orderBy(asc(platformUsers.id))
    .for('update');
}

export async function setMemberActive(tx: Tx, id: string, isActive: boolean): Promise<void> {
  await tx.update(platformUsers).set({ isActive }).where(eq(platformUsers.id, id));
}
