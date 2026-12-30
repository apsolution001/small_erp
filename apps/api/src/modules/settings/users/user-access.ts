/**
 * Changing whether and how a user can log in: activate / deactivate, a new temporary password, log
 * out everywhere. Shared by the organization's own Users screen (users.service.ts, which adds who
 * may do it) and the Cipherverse panel (platform/organization-users), so both keep the same rules:
 * the last active Admin stays, an activated user needs a free seat, and each change ends sessions
 * and writes the organization's audit row in the caller's transaction.
 */
import { writeAudit, type AuditActor } from '../../../core/audit/audit.js';
import { setPassword } from '../../../core/auth/auth.repo.js';
import { endAllSessions } from '../../../core/auth/sessions.js';
import { assertSeatAvailable } from '../../../core/billing/seat-limit.js';
import { AppError } from '../../../core/http/app-error.js';
import type { TenantTx } from '../../../core/tenant/with-tenant.js';
import { countActiveAdmins } from '../roles/roles.repo.js';
import { updateUser, type UserRow } from './users.repo.js';

const ENTITY = 'user';

/** Refuses when `target` is the company's last active Admin. Caller holds the Admin role lock. */
export async function assertNotLastAdmin(
  t: TenantTx,
  target: UserRow,
  doing: string,
): Promise<void> {
  if (!target.roleIsAdmin || !target.isActive) return;
  if ((await countActiveAdmins(t, target.id)) === 0) {
    throw new AppError(
      'not_allowed',
      `${target.name} is the last active Admin, so you can't ${doing}. Give another active user the Admin role first.`,
    );
  }
}

/**
 * Switches a user on or off (`target` has the other state). The caller holds the Admin role lock and
 * then the user row; the seat lock comes last, the same order in every path.
 */
export async function changeUserActive(
  t: TenantTx,
  actor: AuditActor,
  target: UserRow,
  isActive: boolean,
): Promise<void> {
  let ended = 0;
  if (isActive) {
    await assertSeatAvailable(t, new Date());
    await updateUser(t, target.id, { isActive: true });
  } else {
    await assertNotLastAdmin(t, target, 'deactivate them');
    await updateUser(t, target.id, { isActive: false });
    ended = await endAllSessions(t.tx, target.id);
  }
  await writeAudit(t.tx, actor, {
    action: isActive ? 'settings.users.activate' : 'settings.users.deactivate',
    entityType: ENTITY,
    entityId: target.id,
    changes: {
      isActive: { from: target.isActive, to: isActive },
      ...(isActive ? {} : { sessionsEnded: ended }),
    },
  });
}

/** Stores a temporary password that must be changed at the next login. */
export async function giveTemporaryPassword(
  t: TenantTx,
  actor: AuditActor,
  target: UserRow,
  passwordHash: string,
): Promise<void> {
  await setPassword(t.tx, target.id, passwordHash, true);
  const ended = await endAllSessions(t.tx, target.id);
  await writeAudit(t.tx, actor, {
    action: 'settings.users.reset_password',
    entityType: ENTITY,
    entityId: target.id,
    changes: {
      mustChangePassword: { from: target.mustChangePassword, to: true },
      sessionsEnded: ended,
    },
  });
}

export async function endUserSessions(
  t: TenantTx,
  actor: AuditActor,
  target: UserRow,
): Promise<void> {
  const ended = await endAllSessions(t.tx, target.id);
  await writeAudit(t.tx, actor, {
    action: 'settings.users.logout',
    entityType: ENTITY,
    entityId: target.id,
    changes: { sessionsEnded: ended },
  });
}
