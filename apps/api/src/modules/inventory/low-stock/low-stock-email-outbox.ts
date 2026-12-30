/**
 * The worker's side of `low_stock_emails`: claim with a lease, sent, given up, or tried again, with
 * the rules of the other outboxes (core/billing/billing-emails.ts). Only
 * `companiesWithDueLowStockEmails` looks across companies, and it returns nothing but company ids.
 */
import { and, asc, eq, lte } from 'drizzle-orm';
import { failureOutcome } from '../../../core/billing/billing-emails.js';
import { recordSentEmail } from '../../../core/email/email-usage.js';
import { withTenant } from '../../../core/tenant/with-tenant.js';
import type { Db } from '../../../db/client.js';
import { lowStockEmails, type LowStockEmailRow } from '../../../db/schema/index.js';

/** How long a claimed row is hidden from other workers: longer than a send. */
const LEASE_MS = 10 * 60_000;
const NO_LONGER_NEEDED = 'Not sent: no longer needed.';

const due = (now: Date) =>
  and(eq(lowStockEmails.status, 'PENDING'), lte(lowStockEmails.nextAttemptAt, now));

/** The companies with an email to send now. */
export async function companiesWithDueLowStockEmails(db: Db, now: Date): Promise<string[]> {
  const rows = await db
    .selectDistinct({ companyId: lowStockEmails.companyId })
    .from(lowStockEmails)
    .where(due(now));
  return rows.map((row) => row.companyId);
}

/** Takes the company's oldest due email for this worker, or undefined when none is due. */
export function claimDueLowStockEmail(
  db: Db,
  companyId: string,
  now: Date,
): Promise<LowStockEmailRow | undefined> {
  return withTenant(db, companyId, async (t) => {
    const [row] = await t.tx
      .select()
      .from(lowStockEmails)
      .where(and(eq(lowStockEmails.companyId, t.companyId), due(now)))
      .orderBy(asc(lowStockEmails.nextAttemptAt))
      .limit(1)
      .for('update', { skipLocked: true });
    if (!row) return undefined;
    await t.tx
      .update(lowStockEmails)
      .set({ nextAttemptAt: new Date(now.getTime() + LEASE_MS) })
      .where(and(eq(lowStockEmails.companyId, t.companyId), eq(lowStockEmails.id, row.id)));
    return row;
  });
}

type Outcome = Partial<
  Pick<LowStockEmailRow, 'status' | 'attempts' | 'nextAttemptAt' | 'lastError' | 'sentAt'>
>;

/** Changes a waiting row; a sent one is counted in the same transaction. */
async function saveOutcome(db: Db, row: LowStockEmailRow, outcome: Outcome): Promise<void> {
  await withTenant(db, row.companyId, async (t) => {
    const saved = await t.tx
      .update(lowStockEmails)
      .set(outcome)
      .where(
        and(
          eq(lowStockEmails.companyId, t.companyId),
          eq(lowStockEmails.id, row.id),
          eq(lowStockEmails.status, 'PENDING'),
        ),
      )
      .returning({ sentAt: lowStockEmails.sentAt });
    const sentAt = saved[0]?.sentAt;
    if (!sentAt) return;
    // The app sent it by itself, so it counts for the organization and for no user.
    await recordSentEmail(t.tx, {
      companyId: t.companyId,
      userId: null,
      kind: 'LOW_STOCK_ALERT',
      sentAt,
    });
  });
}

export function markLowStockEmailSent(db: Db, row: LowStockEmailRow, now: Date): Promise<void> {
  return saveOutcome(db, row, { status: 'SENT', sentAt: now, lastError: null });
}

/** Nothing is low any more, the alert was switched off, or the user is no longer an Admin. */
export function dropLowStockEmail(db: Db, row: LowStockEmailRow): Promise<void> {
  return saveOutcome(db, row, { status: 'FAILED', lastError: NO_LONGER_NEEDED });
}

export function markLowStockEmailFailed(
  db: Db,
  row: LowStockEmailRow,
  error: unknown,
  now: Date,
): Promise<void> {
  const { status, attempts, nextAttemptAt, lastError } = failureOutcome(error, row.attempts, now);
  return saveOutcome(db, row, {
    ...(status === 'FAILED' ? { status } : {}),
    ...(attempts === undefined ? {} : { attempts }),
    ...(nextAttemptAt === undefined ? {} : { nextAttemptAt }),
    ...(lastError === undefined ? {} : { lastError }),
  });
}
