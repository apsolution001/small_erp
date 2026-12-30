/**
 * Counts an email that was sent for an organization (`email_usage`; what is counted and why:
 * shared `platform/platform-email-usage.ts`). Call it in the transaction that marks the email as
 * sent, so an email is never counted twice or missed.
 */
import type { EmailUsageKind } from '@erp/shared';
import { eq } from 'drizzle-orm';
import type { Db, Tx } from '../../db/client.js';
import { emailUsage, user } from '../../db/schema/index.js';

export interface SentEmail {
  companyId: string;
  /** Who sent it; null when the app sent it by itself. */
  userId: string | null;
  kind: EmailUsageKind;
  sentAt: Date;
}

/** Works in a tenant transaction and on the API's own connection. */
export async function recordSentEmail(q: Db | Tx, sent: SentEmail): Promise<void> {
  await q.insert(emailUsage).values(sent);
}

/** The same for an email about a user's own account, when only the user is known. */
export async function recordSentUserEmail(
  db: Db,
  sent: Omit<SentEmail, 'companyId' | 'userId'> & { userId: string },
): Promise<void> {
  const [found] = await db
    .select({ companyId: user.companyId })
    .from(user)
    .where(eq(user.id, sent.userId));
  if (found) await recordSentEmail(db, { ...sent, companyId: found.companyId });
}
