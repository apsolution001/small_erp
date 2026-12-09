/**
 * Role rules (owner decisions 2026-12-09):
 * - the Admin role has every permission and cannot be edited, renamed, deactivated or deleted;
 * - Manager, Staff and custom roles are edited by name + ticked permissions;
 * - a role cannot be deactivated while users still have it (give them another role first);
 * - a role name is unique per company regardless of case (field error on `name`);
 * - roles are never deleted (inactive instead), so old audit rows always point to a real role.
 */
import { ALL_PERMISSIONS, type OptionsResponse, type PermissionKey, type Role } from '@erp/shared';
import { createdFields, writeAudit } from '../../../core/audit/audit.js';
import { AppError, fieldErrors } from '../../../core/http/app-error.js';
import type { ListPage, ListQuery } from '../../../core/list/list-page.js';
import type { ServiceContext } from '../../../core/tenant/request-scope.js';
import { withTenant, type TenantTx } from '../../../core/tenant/with-tenant.js';
import { isUniqueViolation } from '../../../db/pg-errors.js';
import {
  findRole,
  insertRole,
  listRoles,
  replacePermissions,
  ROLE_NAME_UNIQUE,
  roleOptions,
  updateRole,
  type RoleSort,
  type RoleWithPermissions,
} from './roles.repo.js';

const ENTITY = 'role';
const NOT_FOUND = 'This role was not found. It may have been removed.';
const ADMIN_READ_ONLY = "The Admin role always has every permission. It can't be changed.";

export interface RoleValues {
  name: string;
  permissions: readonly PermissionKey[];
}

function toRole(row: RoleWithPermissions): Role {
  return { ...row };
}

/** Unique keys in registry order. */
function normalisePermissions(keys: readonly PermissionKey[]): PermissionKey[] {
  const wanted = new Set(keys);
  return ALL_PERMISSIONS.filter((key) => wanted.has(key));
}

function permissionChanges(
  before: readonly PermissionKey[],
  after: readonly PermissionKey[],
): { added: PermissionKey[]; removed: PermissionKey[] } | null {
  const old = new Set(before);
  const next = new Set(after);
  const added = after.filter((key) => !old.has(key));
  const removed = before.filter((key) => !next.has(key));
  return added.length > 0 || removed.length > 0 ? { added, removed } : null;
}

async function savingName<T>(name: string, work: () => Promise<T>): Promise<T> {
  try {
    return await work();
  } catch (error) {
    if (isUniqueViolation(error, ROLE_NAME_UNIQUE)) {
      throw fieldErrors([
        {
          path: 'name',
          code: 'duplicate',
          message: `A role named ${name} already exists. Use a different name.`,
        },
      ]);
    }
    throw error;
  }
}

async function existing(t: TenantTx, id: string): Promise<RoleWithPermissions> {
  const row = await findRole(t, id, { forUpdate: true });
  if (!row) throw new AppError('not_found', NOT_FOUND);
  return row;
}

async function reload(t: TenantTx, id: string): Promise<Role> {
  const row = await findRole(t, id);
  if (!row) throw new Error(`Role ${id} vanished inside its own transaction`);
  return toRole(row);
}

export async function listRolePage(
  ctx: ServiceContext,
  query: ListQuery<RoleSort>,
): Promise<ListPage<Role>> {
  const page = await withTenant(ctx.db, ctx.scope.companyId, (t) => listRoles(t, query));
  return { ...page, items: page.items.map(toRole) };
}

export function listRoleOptions(
  ctx: ServiceContext,
  query: { q?: string | undefined; include?: string | undefined },
): Promise<OptionsResponse> {
  return withTenant(ctx.db, ctx.scope.companyId, (t) => roleOptions(t, query));
}

export async function getRole(ctx: ServiceContext, id: string): Promise<Role> {
  const row = await withTenant(ctx.db, ctx.scope.companyId, (t) => findRole(t, id));
  if (!row) throw new AppError('not_found', NOT_FOUND);
  return toRole(row);
}

export function createRole(ctx: ServiceContext, input: RoleValues): Promise<Role> {
  const permissions = normalisePermissions(input.permissions);
  return savingName(input.name, () =>
    withTenant(ctx.db, ctx.scope.companyId, async (t) => {
      const id = await insertRole(t, input.name);
      await replacePermissions(t, id, permissions);
      await writeAudit(t.tx, ctx.scope, {
        action: 'settings.roles.create',
        entityType: ENTITY,
        entityId: id,
        changes: createdFields({ name: input.name, permissions }),
      });
      return reload(t, id);
    }),
  );
}

export function updateRoleRecord(
  ctx: ServiceContext,
  id: string,
  input: RoleValues,
): Promise<Role> {
  const permissions = normalisePermissions(input.permissions);
  return savingName(input.name, () =>
    withTenant(ctx.db, ctx.scope.companyId, async (t) => {
      const before = await existing(t, id);
      if (before.isAdmin) throw new AppError('not_allowed', ADMIN_READ_ONLY);
      const changes: Record<string, unknown> = {};
      if (before.name !== input.name) {
        await updateRole(t, id, { name: input.name });
        changes.name = { from: before.name, to: input.name };
      }
      const granted = permissionChanges(before.permissions, permissions);
      if (granted) {
        await replacePermissions(t, id, permissions);
        changes.permissions = granted;
      }
      if (Object.keys(changes).length === 0) return toRole(before);
      await writeAudit(t.tx, ctx.scope, {
        action: 'settings.roles.update',
        entityType: ENTITY,
        entityId: id,
        changes,
      });
      return reload(t, id);
    }),
  );
}

/** Deactivate / activate. Not the Admin role; not while users still have the role. */
export function setRoleActive(ctx: ServiceContext, id: string, isActive: boolean): Promise<Role> {
  return withTenant(ctx.db, ctx.scope.companyId, async (t) => {
    const before = await existing(t, id);
    if (before.isAdmin) throw new AppError('not_allowed', ADMIN_READ_ONLY);
    if (before.isActive === isActive) return toRole(before);
    if (!isActive && before.userCount > 0) {
      const users = before.userCount === 1 ? '1 user' : `${String(before.userCount)} users`;
      throw new AppError(
        'not_allowed',
        `The role ${before.name} is given to ${users}. Give them another role first, then deactivate it.`,
      );
    }
    await updateRole(t, id, { isActive });
    await writeAudit(t.tx, ctx.scope, {
      action: isActive ? 'settings.roles.activate' : 'settings.roles.deactivate',
      entityType: ENTITY,
      entityId: id,
      changes: { isActive: { from: before.isActive, to: isActive } },
    });
    return reload(t, id);
  });
}
