/**
 * Daily: deletes sign-ups in progress a week after they expired. They are worthless by then and
 * hold personal data (name, email, mobile) of people who may never have become customers.
 */
import { lt } from 'drizzle-orm';
import type { Db } from '../db/client.js';
import { signupRequests } from '../db/schema/index.js';

const KEEP_AFTER_EXPIRY_MS = 7 * 24 * 60 * 60_000;

export async function deleteOldSignupRequests(db: Db, now: Date): Promise<void> {
  const before = new Date(now.getTime() - KEEP_AFTER_EXPIRY_MS);
  await db.delete(signupRequests).where(lt(signupRequests.expiresAt, before));
}
