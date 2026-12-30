/**
 * The Cipherverse team acts on a user of an organization (contract
 * `platform/platform-organization-users.ts`), with the organization's own rules
 * (settings/users/user-access.ts).
 *
 * ONE transaction: the platform audit row first (the tenant role cannot write platform tables), then
 * the change as the tenant role bound to that organization, with the organization's own audit row
 * (no user: the platform did it). A refusal rolls both back. The user must belong to the organization
 * in the URL; any other is "not found".
 */
import type { OrganizationUserPassword } from '@erp/shared';
import { and, eq } from 'drizzle-orm';
import type { AuditActor } from '../../../core/audit/audit.js';
import { generateTemporaryPassword, hashPassword } from '../../../core/auth/password.js';
import { AppError } from '../../../core/http/app-error.js';
import { writePlatformAudit } from '../../../core/platform/platform-audit.js';
import { enterTenant, type TenantTx } from '../../../core/tenant/with-tenant.js';
import { user } from '../../../db/schema/index.js';
import { lockAdminRole } from '../../settings/roles/roles.repo.js';
import {
  changeUserActive,
  endUserSessions,
  giveTemporaryPassword,
} from '../../settings/users/user-access.js';
import { findUser, type UserRow } from '../../settings/users/users.repo.js';
import { assertOrganizationExists } from '../platform-common/billing-snapshot.js';
import type { PlatformServiceContext } from '../platform-common/platform-context.js';

const NOT_FOUND = 'This user was not found in the organization.';
const NO_SEAT =
  'Every seat of this organization is in use. Change its number of users, or deactivate another user first.';

export interface OrganizationUserTarget {
  id: string;
  userId: string;
}

type UserAction = 'activate' | 'deactivate' | 'logout' | 'reset_password';

/** Audits `action`, then runs `change` on the locked user inside the organization. */
async function actOnUser<T>(
  ctx: PlatformServiceContext,
  { id: companyId, userId }: OrganizationUserTarget,
  action: UserAction,
  change: (t: TenantTx, actor: AuditActor, target: UserRow) => Promise<T>,
): Promise<T> {
  return ctx.db.transaction(async (tx) => {
    await assertOrganizationExists(tx, companyId);
    const [found] = await tx
      .select({ name: user.name, email: user.email })
      .from(user)
      .where(and(eq(user.id, userId), eq(user.companyId, companyId)));
    if (!found) throw new AppError('not_found', NOT_FOUND);
    await writePlatformAudit(tx, ctx.actor, {
      action: `platform.organization_user.${action}`,
      companyId,
      entityType: 'user',
      entityId: userId,
      changes: { name: { to: found.name }, email: { to: found.email } },
    });

    await enterTenant(tx, companyId);
    const t: TenantTx = { tx, companyId };
    // Same lock order as the organization's Users screen: the Admin role, then the user.
    await lockAdminRole(t);
    const target = await findUser(t, userId, { forUpdate: true });
    if (!target) throw new AppError('not_found', NOT_FOUND);
    return change(t, { companyId, userId: null, client: ctx.actor.client }, target);
  });
}

export async function setOrganizationUserActive(
  ctx: PlatformServiceContext,
  where: OrganizationUserTarget,
  isActive: boolean,
): Promise<void> {
  try {
    await actOnUser(ctx, where, isActive ? 'activate' : 'deactivate', (t, actor, target) => {
      if (target.isActive === isActive) {
        const state = isActive ? 'active' : 'inactive';
        throw new AppError('not_allowed', `${target.name} is already ${state}.`);
      }
      return changeUserActive(t, actor, target, isActive);
    });
  } catch (error) {
    // The usual text tells the organization to contact Cipherverse; here Cipherverse is asking.
    if (error instanceof AppError && error.code === 'seat_limit_reached') {
      throw new AppError('seat_limit_reached', NO_SEAT, error.details);
    }
    throw error;
  }
}

export function logOutOrganizationUser(
  ctx: PlatformServiceContext,
  where: OrganizationUserTarget,
): Promise<void> {
  return actOnUser(ctx, where, 'logout', endUserSessions);
}

/** The temporary password is in the answer only: never stored in plain text, logged or audited. */
export async function resetOrganizationUserPassword(
  ctx: PlatformServiceContext,
  where: OrganizationUserTarget,
): Promise<OrganizationUserPassword> {
  const temporaryPassword = generateTemporaryPassword();
  const passwordHash = await hashPassword(temporaryPassword);
  return actOnUser(ctx, where, 'reset_password', async (t, actor, target) => {
    await giveTemporaryPassword(t, actor, target, passwordHash);
    return { email: target.email, temporaryPassword };
  });
}
