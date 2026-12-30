/**
 * The worker's side of `invoice_emails`, with the same rules as the billing outbox
 * (core/billing/billing-emails.ts): a row is claimed under `FOR UPDATE SKIP LOCKED` with a lease, a
 * failed try waits longer each time and is then given up, and a mailbox that is not working uses up
 * no try.
 *
 * Tenant isolation: only `companiesWithDueInvoiceEmails` looks across companies, and it returns
 * nothing but company ids. Every row is read and changed inside its own company's `withTenant`.
 */
import type { InvoiceEmailFailure } from '@erp/shared';
import { and, asc, eq, lte } from 'drizzle-orm';
import { failureOutcome } from '../../../core/billing/billing-emails.js';
import { recordSentEmail } from '../../../core/email/email-usage.js';
import { EmailError } from '../../../core/email/email.js';
import { withTenant } from '../../../core/tenant/with-tenant.js';
import type { Db } from '../../../db/client.js';
import { invoiceEmails, type InvoiceEmailRow } from '../../../db/schema/index.js';

/** How long a claimed row is hidden from other workers: longer than a PDF render plus a send. */
const LEASE_MS = 10 * 60_000;

const due = (now: Date) =>
  and(eq(invoiceEmails.status, 'PENDING'), lte(invoiceEmails.nextAttemptAt, now));

/** The companies with an email to send now. */
export async function companiesWithDueInvoiceEmails(db: Db, now: Date): Promise<string[]> {
  const rows = await db
    .selectDistinct({ companyId: invoiceEmails.companyId })
    .from(invoiceEmails)
    .where(due(now));
  return rows.map((row) => row.companyId);
}

/** Takes the company's oldest due email for this worker, or undefined when none is due. */
export function claimDueInvoiceEmail(
  db: Db,
  companyId: string,
  now: Date,
): Promise<InvoiceEmailRow | undefined> {
  return withTenant(db, companyId, async (t) => {
    const [row] = await t.tx
      .select()
      .from(invoiceEmails)
      .where(and(eq(invoiceEmails.companyId, t.companyId), due(now)))
      .orderBy(asc(invoiceEmails.nextAttemptAt))
      .limit(1)
      .for('update', { skipLocked: true });
    if (!row) return undefined;
    await t.tx
      .update(invoiceEmails)
      .set({ nextAttemptAt: new Date(now.getTime() + LEASE_MS) })
      .where(and(eq(invoiceEmails.companyId, t.companyId), eq(invoiceEmails.id, row.id)));
    return row;
  });
}

type Outcome = Partial<
  Pick<
    InvoiceEmailRow,
    'status' | 'failure' | 'attempts' | 'nextAttemptAt' | 'lastError' | 'sentAt'
  >
>;

/** Changes a waiting row; a sent one is counted in the same transaction. */
async function saveOutcome(db: Db, row: InvoiceEmailRow, outcome: Outcome): Promise<void> {
  await withTenant(db, row.companyId, async (t) => {
    const saved = await t.tx
      .update(invoiceEmails)
      .set(outcome)
      .where(
        and(
          eq(invoiceEmails.companyId, t.companyId),
          eq(invoiceEmails.id, row.id),
          eq(invoiceEmails.status, 'PENDING'),
        ),
      )
      .returning({ sentAt: invoiceEmails.sentAt });
    const sentAt = saved[0]?.sentAt;
    if (!sentAt) return;
    await recordSentEmail(t.tx, {
      companyId: t.companyId,
      userId: row.createdBy,
      kind: row.kind === 'REMINDER' ? 'PAYMENT_REMINDER' : 'INVOICE',
      sentAt,
    });
  });
}

export function markInvoiceEmailSent(db: Db, row: InvoiceEmailRow, now: Date): Promise<void> {
  return saveOutcome(db, row, { status: 'SENT', sentAt: now, lastError: null });
}

/** The invoice was cancelled, or paid before its reminder left: the email must not go out. */
export function dropInvoiceEmail(
  db: Db,
  row: InvoiceEmailRow,
  failure: InvoiceEmailFailure,
): Promise<void> {
  return saveOutcome(db, row, { status: 'FAILED', failure });
}

/** What a failed try changes on the row. Pure. */
export function invoiceEmailFailureOutcome(
  error: unknown,
  attemptsBefore: number,
  now: Date,
): Outcome {
  const { status, attempts, nextAttemptAt, lastError } = failureOutcome(error, attemptsBefore, now);
  const next: Outcome = {
    ...(attempts === undefined ? {} : { attempts }),
    ...(nextAttemptAt === undefined ? {} : { nextAttemptAt }),
    ...(lastError === undefined ? {} : { lastError }),
  };
  if (status !== 'FAILED') return next;
  const refused = error instanceof EmailError && !error.retryable;
  const failure: InvoiceEmailFailure = refused ? 'REFUSED' : 'GAVE_UP';
  return { ...next, status: 'FAILED', failure };
}

export function markInvoiceEmailFailed(
  db: Db,
  row: InvoiceEmailRow,
  error: unknown,
  now: Date,
): Promise<void> {
  return saveOutcome(db, row, invoiceEmailFailureOutcome(error, row.attempts, now));
}
