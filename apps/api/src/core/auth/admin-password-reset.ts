/**
 * Forgotten password, platform-owner side (owner decision 2026-12-09: no email yet). Run from the
 * server with `corepack pnpm --filter @erp/api admin:reset-password <email>` (src/scripts).
 *
 * In one transaction: a random temporary password is hashed (Better Auth format) and stored,
 * `must_change_password` is set and every session of the user ends. The temporary password is
 * returned to the caller to print ONCE; it is never stored or logged in plain text. At the next
 * login the user can only change the password (guard.ts) until they do.
 *
 * A login lock already running for the email (login-throttle.ts) is not lifted: it ends by itself
 * within 15 minutes.
 */
import { emailSchema } from '@erp/shared';
import type { Db } from '../../db/client.js';
import { deleteSessionsOfUser, findUserIdByEmail, setPassword } from './auth.repo.js';
import { generateTemporaryPassword, hashPassword } from './password.js';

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
  await db.transaction(async (tx) => {
    await setPassword(tx, found.id, hash, true);
    await deleteSessionsOfUser(tx, found.id);
  });
  return { userId: found.id, email, temporaryPassword, isActive: found.isActive };
}
