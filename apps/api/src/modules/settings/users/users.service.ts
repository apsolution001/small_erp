/**
 * Company user rules (owner decisions 2026-12-09, plus the safety rules marked *):
 * - the admin adds users with a temporary password; they must change it at first login;
 * - reset password = new temporary password, forced change, every session ends;
 * - deactivate = cannot log in, every session ends; never yourself; never the last active Admin;
 * - "log out everywhere" ends every session of the user;
 * - a company always keeps at least one active Admin user (role change or deactivation);
 * - the email is the login, unique across the whole app (409 `email_taken` on `email`);
 * - * only an Admin may give the Admin role or act on an Admin user (otherwise a user with
 *   `settings.users.edit` could make themselves Admin or lock the Admins out);
 * - * reset password and log out everywhere are refused for yourself (use Change password /
 *   Log out instead), so an admin cannot end their own session by accident.
 * - seats (owner 2026-12-15): creating or reactivating a user is refused with 409
 *   `seat_limit_reached` when the company already has as many active users as paid seats (trial:
 *   1). Checked under the company's seat lock in the same transaction, so two parallel creates
 *   cannot both take the last seat (core/billing/seat-limit.ts).
 * Every change is audited in its own transaction; changes that can reduce the number of active
 * Admins first lock the company's Admin role row, so they cannot race each other.
 */
import type { CompanyUser, OptionsResponse } from '@erp/shared';
import { writeAudit } from '../../../core/audit/audit.js';
import { assertSeatAvailable } from '../../../core/billing/seat-limit.js';
import {
  insertUserWithCredential,
  setPassword,
  USER_EMAIL_UNIQUE,
} from '../../../core/auth/auth.repo.js';
import { hashPassword } from '../../../core/auth/password.js';
import { endAllSessions } from '../../../core/auth/sessions.js';
import { AppError } from '../../../core/http/app-error.js';
import type { ListPage, ListQuery } from '../../../core/list/list-page.js';
import { assertActiveReferences } from '../../../core/masters/active-reference.js';
import type { ServiceContext } from '../../../core/tenant/request-scope.js';
import { withTenant, type TenantTx } from '../../../core/tenant/with-tenant.js';
import { isUniqueViolation } from '../../../db/pg-errors.js';
import { countActiveAdmins, findRoleReference, lockAdminRole } from '../roles/roles.repo.js';
import {
  findUser,
  listUsers,
  updateUser,
  userOptions,
  type UserRow,
  type UserSort,
} from './users.repo.js';

const ENTITY = 'user';
const NOT_FOUND = 'This user was not found. They may have been removed.';

export interface NewUserInput {
  name: string;
  email: string;
  mobile: string | null;
  roleId: string;
  temporaryPassword: string;
}

export interface UserUpdateInput {
  name: string;
  mobile: string | null;
  roleId: string;
}

export function toCompanyUser(row: UserRow): CompanyUser {
  return {
    id: row.id,
    name: row.name,
    email: row.email,
    mobile: row.mobile,
    role: { id: row.roleId, name: row.roleName },
    isActive: row.isActive,
    mustChangePassword: row.mustChangePassword,
    createdAt: row.createdAt.toISOString(),
  };
}

function notAllowed(message: string): AppError {
  return new AppError('not_allowed', message);
}

async function existing(t: TenantTx, id: string): Promise<UserRow> {
  const row = await findUser(t, id, { forUpdate: true });
  if (!row) throw new AppError('not_found', NOT_FOUND);
  return row;
}

async function reload(t: TenantTx, id: string): Promise<CompanyUser> {
  const row = await findUser(t, id);
  if (!row) throw new Error(`User ${id} vanished inside its own transaction`);
  return toCompanyUser(row);
}

/** Only an Admin may act on an Admin user. */
function assertMayManage(ctx: ServiceContext, target: UserRow): void {
  if (target.roleIsAdmin && !ctx.scope.isAdmin) {
    throw notAllowed(`${target.name} is an Admin. Only an Admin can change an Admin user.`);
  }
}

function assertNotSelf(ctx: ServiceContext, target: UserRow, message: string): void {
  if (target.id === ctx.scope.userId) throw notAllowed(message);
}

/** Refuses when `target` is the company's last active Admin. Caller holds the Admin role lock. */
async function assertNotLastAdmin(t: TenantTx, target: UserRow, doing: string): Promise<void> {
  if (!target.roleIsAdmin || !target.isActive) return;
  if ((await countActiveAdmins(t, target.id)) === 0) {
    throw notAllowed(
      `${target.name} is the last active Admin, so you can't ${doing}. Give another active user the Admin role first.`,
    );
  }
}

/** The role must be active and in this company; only an Admin may give the Admin role. */
async function checkRole(
  ctx: ServiceContext,
  t: TenantTx,
  roleId: string,
  savedRoleId?: string,
): Promise<void> {
  await assertActiveReferences([
    {
      path: 'roleId',
      label: 'Role',
      id: roleId,
      savedId: savedRoleId,
      load: (id) => findRoleReference(t, id),
    },
  ]);
  if (roleId === savedRoleId || ctx.scope.isAdmin) return;
  const role = await findRoleReference(t, roleId);
  if (role?.isAdmin === true) throw notAllowed('Only an Admin can give the Admin role.');
}

export async function listUserPage(
  ctx: ServiceContext,
  query: ListQuery<UserSort>,
): Promise<ListPage<CompanyUser>> {
  const page = await withTenant(ctx.db, ctx.scope.companyId, (t) => listUsers(t, query));
  return { ...page, items: page.items.map(toCompanyUser) };
}

/** The company's active users for a "person" dropdown (plus `include`, whatever its status). */
export function listUserOptions(
  ctx: ServiceContext,
  query: { q?: string | undefined; include?: string | undefined },
): Promise<OptionsResponse> {
  return withTenant(ctx.db, ctx.scope.companyId, (t) => userOptions(t, query));
}

export async function getUser(ctx: ServiceContext, id: string): Promise<CompanyUser> {
  const row = await withTenant(ctx.db, ctx.scope.companyId, (t) => findUser(t, id));
  if (!row) throw new AppError('not_found', NOT_FOUND);
  return toCompanyUser(row);
}

export async function createUser(ctx: ServiceContext, input: NewUserInput): Promise<CompanyUser> {
  const passwordHash = await hashPassword(input.temporaryPassword);
  try {
    return await withTenant(ctx.db, ctx.scope.companyId, async (t) => {
      // Takes the company's seat lock: a parallel create waits and then counts this user.
      await assertSeatAvailable(t, new Date());
      await checkRole(ctx, t, input.roleId);
      const id = await insertUserWithCredential(t.tx, {
        companyId: t.companyId,
        roleId: input.roleId,
        name: input.name,
        email: input.email,
        mobile: input.mobile,
        passwordHash,
        mustChangePassword: true,
      });
      const created = await reload(t, id);
      await writeAudit(t.tx, ctx.scope, {
        action: 'settings.users.create',
        entityType: ENTITY,
        entityId: id,
        changes: {
          name: { to: created.name },
          email: { to: created.email },
          mobile: { to: created.mobile },
          role: { to: created.role },
          mustChangePassword: { to: true },
        },
      });
      return created;
    });
  } catch (error) {
    if (isUniqueViolation(error, USER_EMAIL_UNIQUE)) {
      throw new AppError(
        'email_taken',
        `An account with the email ${input.email} already exists.`,
        {
          fields: [
            {
              path: 'email',
              code: 'duplicate',
              message: `${input.email} already has an account. Use a different email.`,
            },
          ],
        },
      );
    }
    throw error;
  }
}

export function updateUserRecord(
  ctx: ServiceContext,
  id: string,
  input: UserUpdateInput,
): Promise<CompanyUser> {
  return withTenant(ctx.db, ctx.scope.companyId, async (t) => {
    await lockAdminRole(t);
    const before = await existing(t, id);
    assertMayManage(ctx, before);
    await checkRole(ctx, t, input.roleId, before.roleId);
    const changes: Record<string, unknown> = {};
    if (before.name !== input.name) changes.name = { from: before.name, to: input.name };
    if (before.mobile !== input.mobile) changes.mobile = { from: before.mobile, to: input.mobile };
    if (before.roleId !== input.roleId) {
      const next = await findRoleReference(t, input.roleId);
      if (!next?.isAdmin) await assertNotLastAdmin(t, before, 'change their role');
      changes.role = {
        from: { id: before.roleId, name: before.roleName },
        to: { id: input.roleId, name: next?.name ?? null },
      };
    }
    if (Object.keys(changes).length === 0) return toCompanyUser(before);
    await updateUser(t, id, input);
    await writeAudit(t.tx, ctx.scope, {
      action: 'settings.users.update',
      entityType: ENTITY,
      entityId: id,
      changes,
    });
    return reload(t, id);
  });
}

export async function resetUserPassword(
  ctx: ServiceContext,
  id: string,
  temporaryPassword: string,
): Promise<CompanyUser> {
  const passwordHash = await hashPassword(temporaryPassword);
  return withTenant(ctx.db, ctx.scope.companyId, async (t) => {
    const target = await existing(t, id);
    assertNotSelf(ctx, target, 'To change your own password, use Change password.');
    assertMayManage(ctx, target);
    await setPassword(t.tx, id, passwordHash, true);
    const ended = await endAllSessions(t.tx, id);
    await writeAudit(t.tx, ctx.scope, {
      action: 'settings.users.reset_password',
      entityType: ENTITY,
      entityId: id,
      changes: {
        mustChangePassword: { from: target.mustChangePassword, to: true },
        sessionsEnded: ended,
      },
    });
    return reload(t, id);
  });
}

export function setUserActive(
  ctx: ServiceContext,
  id: string,
  isActive: boolean,
): Promise<CompanyUser> {
  return withTenant(ctx.db, ctx.scope.companyId, async (t) => {
    await lockAdminRole(t);
    const target = await existing(t, id);
    assertNotSelf(
      ctx,
      target,
      isActive ? 'You are already active.' : "You can't deactivate yourself. Ask another Admin.",
    );
    assertMayManage(ctx, target);
    if (target.isActive === isActive) return toCompanyUser(target);
    let ended = 0;
    if (!isActive) {
      await assertNotLastAdmin(t, target, 'deactivate them');
      await updateUser(t, id, { isActive: false });
      ended = await endAllSessions(t.tx, id);
    } else {
      // Lock order: Admin role row (above), then the seat lock, the same in every path.
      await assertSeatAvailable(t, new Date());
      await updateUser(t, id, { isActive: true });
    }
    await writeAudit(t.tx, ctx.scope, {
      action: isActive ? 'settings.users.activate' : 'settings.users.deactivate',
      entityType: ENTITY,
      entityId: id,
      changes: {
        isActive: { from: target.isActive, to: isActive },
        ...(isActive ? {} : { sessionsEnded: ended }),
      },
    });
    return reload(t, id);
  });
}

/** Ends every session of the user ("log out everywhere"). */
export function logOutUser(ctx: ServiceContext, id: string): Promise<CompanyUser> {
  return withTenant(ctx.db, ctx.scope.companyId, async (t) => {
    const target = await existing(t, id);
    assertNotSelf(ctx, target, 'To end your own session, use Log out.');
    assertMayManage(ctx, target);
    const ended = await endAllSessions(t.tx, id);
    await writeAudit(t.tx, ctx.scope, {
      action: 'settings.users.logout',
      entityType: ENTITY,
      entityId: id,
      changes: { sessionsEnded: ended },
    });
    return reload(t, id);
  });
}
