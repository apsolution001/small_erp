/**
 * The outbox of billing emails (`billing_emails`): trial reminders, GST invoices and failed-payment
 * notices. Callers only queue a row, in the same transaction as the fact it reports, so an email is
 * never lost when the mail server is down and never sent for a change that rolled back. The worker
 * (jobs/send-billing-emails.job.ts) sends the rows.
 *
 * - Once: (company, kind, reference) is unique, so queueing again does nothing.
 * - Several workers: a row is claimed under `FOR UPDATE SKIP LOCKED` and its `next_attempt_at` is
 *   moved forward (a lease) in the same transaction, so no other worker picks it while it is sent.
 *   A worker that dies mid-send leaves the row PENDING; it is taken again after the lease.
 * - Failures: retried with growing waits, then FAILED. A mailbox that is not working (not set up,
 *   bad login) is not the email's fault: the row stays PENDING and no try is used up.
 *
 * Platform table: the tenant role has no rights on it, so pass the API's own connection or a
 * platform transaction, never a `withTenant` one.
 */
import { and, asc, eq, lte } from 'drizzle-orm';
import type { Db, Tx } from '../../db/client.js';
import {
  billingEmails,
  type BillingEmailKind,
  type BillingEmailRow,
} from '../../db/schema/index.js';
import { EmailError, EmailNotConfiguredError } from '../email/email.js';
import { recordSentEmail } from '../email/email-usage.js';
import { PASSWORD_UNREADABLE_MESSAGE } from '../email/settings-email-sender.js';

/** How long a claimed row is hidden from other workers: longer than a PDF render plus a send. */
const LEASE_MS = 10 * 60_000;
/** A broken mailbox is tried again this often. */
const MAILBOX_RETRY_MS = 15 * 60_000;
const MINUTE_MS = 60_000;
/** Wait after the 1st, 2nd … failed try. One more failure after the last wait = FAILED. */
const RETRY_WAIT_MINUTES = [1, 5, 15, 60, 180, 360, 720] as const;
export const MAX_EMAIL_ATTEMPTS = RETRY_WAIT_MINUTES.length + 1;
const ERROR_TEXT_MAX = 500;

export interface BillingEmailInput {
  companyId: string;
  kind: BillingEmailKind;
  /** What the email is about (see the schema): it goes out once per company, kind and reference. */
  reference: string;
  toEmail: string;
}

/** Queues one billing email; does nothing when the same one is already there. */
export async function enqueueBillingEmail(tx: Db | Tx, input: BillingEmailInput): Promise<void> {
  await tx
    .insert(billingEmails)
    .values(input)
    .onConflictDoNothing({
      target: [billingEmails.companyId, billingEmails.kind, billingEmails.reference],
    });
}

/** Takes the oldest due email for this worker, or undefined when none is due. */
export function claimDueBillingEmail(db: Db, now: Date): Promise<BillingEmailRow | undefined> {
  return db.transaction(async (tx) => {
    const [due] = await tx
      .select()
      .from(billingEmails)
      .where(and(eq(billingEmails.status, 'PENDING'), lte(billingEmails.nextAttemptAt, now)))
      .orderBy(asc(billingEmails.nextAttemptAt))
      .limit(1)
      .for('update', { skipLocked: true });
    if (!due) return undefined;
    await tx
      .update(billingEmails)
      .set({ nextAttemptAt: new Date(now.getTime() + LEASE_MS) })
      .where(eq(billingEmails.id, due.id));
    return due;
  });
}

type Outcome = Partial<typeof billingEmails.$inferInsert>;

/** Changes a waiting row. Answers its company, or undefined when it was no longer waiting. */
async function saveOutcome(db: Db | Tx, id: string, outcome: Outcome): Promise<string | undefined> {
  const [saved] = await db
    .update(billingEmails)
    .set(outcome)
    .where(and(eq(billingEmails.id, id), eq(billingEmails.status, 'PENDING')))
    .returning({ companyId: billingEmails.companyId });
  return saved?.companyId;
}

/** Marks it sent and counts it (as Cipherverse's email, not the organization's use). */
export async function markBillingEmailSent(db: Db, id: string, now: Date): Promise<void> {
  await db.transaction(async (tx) => {
    const companyId = await saveOutcome(tx, id, { status: 'SENT', sentAt: now, lastError: null });
    if (companyId === undefined) return;
    await recordSentEmail(tx, { companyId, userId: null, kind: 'BILLING', sentAt: now });
  });
}

/** Gives the email up without sending it (no longer true, e.g. the trial reminder of a payer). */
export async function dropBillingEmail(db: Db, id: string, reason: string): Promise<void> {
  await saveOutcome(db, id, { status: 'FAILED', lastError: reason });
}

/** True when nothing at all can be sent until the Cipherverse team fixes the email settings. */
export function isMailboxProblem(error: unknown): boolean {
  if (error instanceof EmailNotConfiguredError) return true;
  return (
    error instanceof EmailError &&
    (error.providerCode === 'EAUTH' || error.message === PASSWORD_UNREADABLE_MESSAGE)
  );
}

/** What a failed try changes on the row. Pure. */
export function failureOutcome(error: unknown, attemptsBefore: number, now: Date): Outcome {
  const text = error instanceof Error ? error.message : String(error);
  const lastError = text.slice(0, ERROR_TEXT_MAX);
  const later = (ms: number) => new Date(now.getTime() + ms);
  if (isMailboxProblem(error)) return { lastError, nextAttemptAt: later(MAILBOX_RETRY_MS) };

  const attempts = attemptsBefore + 1;
  const wait = RETRY_WAIT_MINUTES[attemptsBefore];
  // Not retryable (bad address, refused message): the same try would fail the same way.
  const hopeless = error instanceof EmailError && !error.retryable;
  if (hopeless || wait === undefined) return { status: 'FAILED', attempts, lastError };
  return { attempts, lastError, nextAttemptAt: later(wait * MINUTE_MS) };
}

export async function markBillingEmailFailed(
  db: Db,
  row: BillingEmailRow,
  error: unknown,
  now: Date,
): Promise<void> {
  await saveOutcome(db, row.id, failureOutcome(error, row.attempts, now));
}
