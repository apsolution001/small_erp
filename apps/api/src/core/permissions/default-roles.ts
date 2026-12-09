/**
 * The three roles every company starts with (owner decision 2026-12-09), created at sign-up in
 * the same transaction as the company: Admin (every permission, read-only), Manager and Staff
 * (`DEFAULT_ROLES` in packages/shared core/permissions.ts; the company admin may change them).
 */
import { DEFAULT_ROLES } from '@erp/shared';
import { rolePermissions, roles } from '../../db/schema/index.js';
import type { TenantTx } from '../tenant/with-tenant.js';

/** Creates Admin, Manager and Staff for `t.companyId`. Returns the Admin role's id. */
export async function createDefaultRoles(t: TenantTx): Promise<string> {
  const created = await t.tx
    .insert(roles)
    .values([
      { companyId: t.companyId, name: DEFAULT_ROLES.admin.name, isAdmin: true, isDefault: true },
      { companyId: t.companyId, name: DEFAULT_ROLES.manager.name, isDefault: true },
      { companyId: t.companyId, name: DEFAULT_ROLES.staff.name, isDefault: true },
    ])
    .returning({ id: roles.id, name: roles.name, isAdmin: roles.isAdmin });

  const admin = created.find((role) => role.isAdmin);
  const manager = created.find((role) => role.name === DEFAULT_ROLES.manager.name);
  const staff = created.find((role) => role.name === DEFAULT_ROLES.staff.name);
  if (!admin || !manager || !staff) throw new Error('Default roles insert returned too few rows');

  const grants = [
    ...DEFAULT_ROLES.manager.permissions.map((permission) => ({ roleId: manager.id, permission })),
    ...DEFAULT_ROLES.staff.permissions.map((permission) => ({ roleId: staff.id, permission })),
  ];
  if (grants.length > 0) await t.tx.insert(rolePermissions).values(grants);
  return admin.id;
}
