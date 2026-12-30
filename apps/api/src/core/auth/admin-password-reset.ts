/**
 * Forgotten password, platform-owner side, for a user who can't use the emailed code
 * (password-reset.service.ts), e.g. because the mailbox is lost. Run from the
 * server with `corepack pnpm --filter @erp/api admin:reset-password <email>` (src/scripts).
 *
 * In one transaction: a random temporary password is hashed (Better Auth format) and stored,
 * `must_change_password` is set, every session of the user ends and an audit row
 * `auth.password.admin_reset` is written (actor: the platform owner, so no user). The temporary
 * password is
 * returned to the caller to print ONCE; it is never stored or logged in plain text. At the next
 * login the user can only change the password (guard.ts) until they do.
 *
 * A login lock already running for the email (login-throttle.ts) is not lifted: it ends by itself
 * within 15 minutes.
 */
import { emailSchema } from '@erp/shared';
import type { Db } from '../../db/client.js';
import { writeAudit } from '../audit/audit.js';
import { withTenant } from '../tenant/with-tenant.js';
import { findUserIdByEmail, setPassword } from './auth.repo.js';
import { generateTemporaryPassword, hashPassword } from './password.js';
import { endAllSessions } from './sessions.js';

export class AdminPasswordResetError extends Error {
  override readonly name = 'AdminPasswordResetError';
}

export interface AdminPasswordResetResult {
  userId: string;
  email: string;
  temporaryPassword: string;
  /** False when the user is switched off: the new password will not let them in yet. */
  isActive: boolean;
}

export async function resetUserPassword(
  db: Db,
  rawEmail: string,
  options: { generatePassword?: () => string } = {},
): Promise<AdminPasswordResetResult> {
  const parsed = emailSchema.safeParse(rawEmail);
  if (!parsed.success) {
    throw new AdminPasswordResetError(`"${rawEmail}" is not a valid email address.`);
  }
  const email = parsed.data;
  const found = await findUserIdByEmail(db, email);
  if (!found) {
    throw new AdminPasswordResetError(`No user has the email ${email}.`);
  }
  const temporaryPassword = (options.generatePassword ?? generateTemporaryPassword)();
  const hash = await hashPassword(temporaryPassword);
  await withTenant(db, found.companyId, async (t) => {
    await setPassword(t.tx, found.id, hash, true);
    const ended = await endAllSessions(t.tx, found.id);
    await writeAudit(
      t.tx,
      {
        companyId: found.companyId,
        userId: null,
        client: { ip: null, userAgent: 'admin:reset-password script', requestId: null },
      },
      {
        action: 'auth.password.admin_reset',
        entityType: 'user',
        entityId: found.id,
        changes: { sessionsEnded: ended, mustChangePassword: { to: true } },
      },
    );
  });
  return { userId: found.id, email, temporaryPassword, isActive: found.isActive };
}
