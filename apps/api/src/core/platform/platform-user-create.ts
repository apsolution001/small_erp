/**
 * Logic of the `platform:create-user` script (src/scripts/create-platform-user.ts). Platform users
 * (the Cipherverse team) have no sign-up: the owner creates each one on the server.
 *
 * In one transaction: a random temporary password is hashed (Better Auth format, shared with the
 * organization login) and the user is stored with `must_change_password`, plus a platform audit
 * row `platform.user.create` (actor: the server script, so no platform user). The temporary
 * password is returned to print ONCE; it is never stored or logged in plain text. Until it is
 * changed, only `me`, logout and change password work for that user.
 */
import { emailSchema } from '@erp/shared';
import { z } from 'zod';
import type { Db } from '../../db/client.js';
import { isUniqueViolation } from '../../db/pg-errors.js';
import { generateTemporaryPassword, hashPassword } from '../auth/password.js';
import { insertPlatformUser, PLATFORM_USER_EMAIL_UNIQUE } from './platform-auth.repo.js';
import { writePlatformAudit } from './platform-audit.js';

export class PlatformUserCreateError extends Error {
  override readonly name = 'PlatformUserCreateError';
}

export interface CreatedPlatformUser {
  id: string;
  email: string;
  name: string;
  temporaryPassword: string;
}

const nameSchema = z.string().trim().min(1).max(100);

export async function createPlatformUser(
  db: Db,
  rawEmail: string,
  rawName: string,
  options: { generatePassword?: () => string } = {},
): Promise<CreatedPlatformUser> {
  const email = emailSchema.safeParse(rawEmail);
  if (!email.success) {
    throw new PlatformUserCreateError(`"${rawEmail}" is not a valid email address.`);
  }
  const name = nameSchema.safeParse(rawName);
  if (!name.success) {
    throw new PlatformUserCreateError('The name must be 1 to 100 characters.');
  }
  const temporaryPassword = (options.generatePassword ?? generateTemporaryPassword)();
  const passwordHash = await hashPassword(temporaryPassword);
  try {
    const id = await db.transaction(async (tx) => {
      const createdId = await insertPlatformUser(tx, {
        name: name.data,
        email: email.data,
        passwordHash,
      });
      await writePlatformAudit(
        tx,
        {
          platformUserId: null,
          client: { ip: null, userAgent: 'platform:create-user script', requestId: null },
        },
        {
          action: 'platform.user.create',
          entityType: 'platform_user',
          entityId: createdId,
          changes: { email: { to: email.data }, name: { to: name.data } },
        },
      );
      return createdId;
    });
    return { id, email: email.data, name: name.data, temporaryPassword };
  } catch (error) {
    if (isUniqueViolation(error, PLATFORM_USER_EMAIL_UNIQUE)) {
      throw new PlatformUserCreateError(
        `A platform user with the email ${email.data} already exists.`,
      );
    }
    throw error;
  }
}
