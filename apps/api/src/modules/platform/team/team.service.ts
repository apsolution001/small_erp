/**
 * Managing the Cipherverse team (contract `platform/platform-team.ts`). Every change is one
 * transaction with its platform audit row.
 *
 * Never on yourself, so the acting member stays and the team can't lock itself out. That also has
 * to hold when two members switch each other off at the same moment: each action locks the whole
 * team first and checks again that the acting member is still active, so the second one is refused.
 */
import type { IssuedPassword, TeamMemberValues } from '@erp/shared';
import { generateTemporaryPassword, hashPassword } from '../../../core/auth/password.js';
import { AppError } from '../../../core/http/app-error.js';
import { writePlatformAudit } from '../../../core/platform/platform-audit.js';
import {
  deletePlatformSessions,
  setPlatformPassword,
} from '../../../core/platform/platform-auth.repo.js';
import {
  createPlatformUser,
  PlatformEmailTakenError,
} from '../../../core/platform/platform-user-create.js';
import type { Tx } from '../../../db/client.js';
import type { PlatformServiceContext } from '../platform-common/platform-context.js';
import { lockTeam, setMemberActive, type LockedMember } from './team.repo.js';

/** The temporary password is in the answer only: never stored in plain text, logged or audited. */
export async function addTeamMember(
  ctx: PlatformServiceContext,
  input: TeamMemberValues,
): Promise<IssuedPassword> {
  try {
    const created = await createPlatformUser(ctx.db, input.email, input.name, {
      actor: ctx.actor,
    });
    return { email: created.email, temporaryPassword: created.temporaryPassword };
  } catch (error) {
    if (!(error instanceof PlatformEmailTakenError)) throw error;
    const message = 'A team member with this email already exists.';
    throw new AppError('email_taken', message, { fields: [{ path: 'email', message }] });
  }
}

/** Runs `change` on another member; what it returns goes into the audit row's `changes`. */
async function actOnMember(
  ctx: PlatformServiceContext,
  id: string,
  action: 'activate' | 'deactivate' | 'logout' | 'reset_password',
  change: (tx: Tx, member: LockedMember) => Promise<Record<string, unknown>>,
): Promise<LockedMember> {
  return ctx.db.transaction(async (tx) => {
    const team = await lockTeam(tx);
    if (team.find((member) => member.id === ctx.platformUserId)?.isActive !== true) {
      throw new AppError('unauthorized');
    }
    const member = team.find((row) => row.id === id);
    if (!member) throw new AppError('not_found', 'This team member was not found.');
    if (member.id === ctx.platformUserId) {
      throw new AppError(
        'not_allowed',
        "You can't do this to your own login. Use Change password or Log out, or ask another team member.",
      );
    }
    const changes = await change(tx, member);
    await writePlatformAudit(tx, ctx.actor, {
      action: `platform.user.${action}`,
      entityType: 'platform_user',
      entityId: id,
      changes: { name: { to: member.name }, email: { to: member.email }, ...changes },
    });
    return member;
  });
}

export async function setTeamMemberActive(
  ctx: PlatformServiceContext,
  id: string,
  isActive: boolean,
): Promise<void> {
  await actOnMember(ctx, id, isActive ? 'activate' : 'deactivate', async (tx, member) => {
    if (member.isActive === isActive) {
      const state = isActive ? 'active' : 'inactive';
      throw new AppError('not_allowed', `${member.name} is already ${state}.`);
    }
    await setMemberActive(tx, id, isActive);
    const change = { isActive: { from: member.isActive, to: isActive } };
    return isActive ? change : { ...change, sessionsEnded: await deletePlatformSessions(tx, id) };
  });
}

export async function logOutTeamMember(ctx: PlatformServiceContext, id: string): Promise<void> {
  await actOnMember(ctx, id, 'logout', async (tx) => ({
    sessionsEnded: await deletePlatformSessions(tx, id),
  }));
}

export async function resetTeamMemberPassword(
  ctx: PlatformServiceContext,
  id: string,
): Promise<IssuedPassword> {
  const temporaryPassword = generateTemporaryPassword();
  const passwordHash = await hashPassword(temporaryPassword);
  const { email } = await actOnMember(ctx, id, 'reset_password', async (tx, member) => {
    await setPlatformPassword(tx, id, passwordHash, true);
    return {
      mustChangePassword: { from: member.mustChangePassword, to: true },
      sessionsEnded: await deletePlatformSessions(tx, id),
    };
  });
  return { email, temporaryPassword };
}
