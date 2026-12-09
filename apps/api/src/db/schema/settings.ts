/**
 * Roles and their permissions (Settings → Roles). Owner decisions 2026-12-09:
 * - every company has Admin (`is_admin`: every permission, read-only), Manager and Staff
 *   (`is_default`), created at sign-up; companies add their own roles;
 * - a role name is unique per company regardless of case;
 * - `role_permissions` holds the ticked permission keys (`core/permissions.ts` registry). The Admin
 *   role has no rows: it always has every permission, including ones added later.
 *
 * Tenant isolation: `roles` has `company_id`; `role_permissions` is isolated through its role
 * (RLS policies in migration 0003, see the multi-tenant-rules skill).
 */
import { sql } from 'drizzle-orm';
import { boolean, index, pgTable, primaryKey, text, uniqueIndex, uuid } from 'drizzle-orm/pg-core';
import { auditTimestamps, idColumn } from './columns.js';
import { companies } from './companies.js';

export const roles = pgTable(
  'roles',
  {
    id: idColumn(),
    companyId: uuid('company_id')
      .notNull()
      .references(() => companies.id),
    name: text('name').notNull(),
    isAdmin: boolean('is_admin').notNull().default(false),
    isDefault: boolean('is_default').notNull().default(false),
    isActive: boolean('is_active').notNull().default(true),
    ...auditTimestamps(),
  },
  (t) => [
    index('roles_company_id_idx').on(t.companyId),
    uniqueIndex('roles_company_name_uq').on(t.companyId, sql`lower(${t.name})`),
    // One Admin role per company.
    uniqueIndex('roles_company_admin_uq')
      .on(t.companyId)
      .where(sql`${t.isAdmin}`),
    index('roles_name_trgm_idx').using('gin', t.name.op('gin_trgm_ops')),
  ],
);

export const rolePermissions = pgTable(
  'role_permissions',
  {
    roleId: uuid('role_id')
      .notNull()
      .references(() => roles.id, { onDelete: 'cascade' }),
    permission: text('permission').notNull(),
  },
  (t) => [primaryKey({ name: 'role_permissions_pk', columns: [t.roleId, t.permission] })],
);
