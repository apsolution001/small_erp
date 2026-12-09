/**
 * Password hashing in Better Auth's format (scrypt, `saltHex:keyHex`), so every hash we store is
 * one Better Auth can verify, plus the random temporary password of the admin reset.
 */
import { randomInt } from 'node:crypto';
import { PASSWORD_MIN_LENGTH } from '@erp/shared';
import { hashPassword as betterAuthHash, verifyPassword } from 'better-auth/crypto';

export function hashPassword(password: string): Promise<string> {
  return betterAuthHash(password);
}

/** A hash to compare against when the email is unknown, so both answers take the same time. */
let timingHash: Promise<string> | null = null;
function equaliserHash(): Promise<string> {
  timingHash ??= betterAuthHash('small-erp-timing-equaliser-not-a-password');
  return timingHash;
}

/**
 * True when `password` matches `hash`. A missing hash (unknown email, no credential row) is checked
 * against a fixed dummy hash and always answers false, so "no such user" and "wrong password" take
 * the same time and cannot be told apart.
 */
export async function passwordMatches(hash: string | null, password: string): Promise<boolean> {
  if (hash === null) {
    await verifyPassword({ hash: await equaliserHash(), password });
    return false;
  }
  try {
    return await verifyPassword({ hash, password });
  } catch {
    // A malformed stored hash is "no match", never a 500 that tells the account exists.
    return false;
  }
}

/** Letters and digits that cannot be misread when read out or copied (no 0/O, 1/l/I). */
const TEMPORARY_PASSWORD_ALPHABET = 'abcdefghijkmnpqrstuvwxyzABCDEFGHJKLMNPQRSTUVWXYZ23456789';
const TEMPORARY_PASSWORD_GROUPS = 4;
const TEMPORARY_PASSWORD_GROUP_LENGTH = 5;

/**
 * A random temporary password like `Xk7pq-M3vTa-9hRwe-b2NcY`: 20 characters from a 56-character
 * alphabet (about 116 bits) drawn with the CSPRNG, in dash-separated groups for easy copying.
 */
export function generateTemporaryPassword(): string {
  const groups: string[] = [];
  for (let g = 0; g < TEMPORARY_PASSWORD_GROUPS; g += 1) {
    let group = '';
    for (let i = 0; i < TEMPORARY_PASSWORD_GROUP_LENGTH; i += 1) {
      group += TEMPORARY_PASSWORD_ALPHABET.charAt(randomInt(TEMPORARY_PASSWORD_ALPHABET.length));
    }
    groups.push(group);
  }
  const password = groups.join('-');
  if (password.length < PASSWORD_MIN_LENGTH) {
    throw new Error('Temporary password is shorter than the password rule');
  }
  return password;
}
