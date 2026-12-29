/**
 * Every minute: sends the due billing emails, one claimed row at a time (core/billing/
 * billing-emails.ts), so several workers never send the same one. Delivery is at least once: a
 * worker killed between the send and the SENT mark sends that email again after the lease.
 */
import {
  claimDueBillingEmail,
  dropBillingEmail,
  isMailboxProblem,
  markBillingEmailFailed,
  markBillingEmailSent,
} from '../core/billing/billing-emails.js';
import type { BillingEmailRow } from '../db/schema/index.js';
import { billingEmailMessage, type JobContext } from './billing-email-message.js';

/** Emails one run may send; the rest follow a minute later. */
const BATCH_SIZE = 50;
const STALE_REASON = 'Not sent: no longer needed.';

/** Sends one claimed email. False when the mailbox is broken, so the run should stop. */
async function deliver(context: JobContext, row: BillingEmailRow): Promise<boolean> {
  const { app } = context;
  try {
    const message = await billingEmailMessage(context, row, new Date());
    if (message === null) {
      await dropBillingEmail(app.db, row.id, STALE_REASON);
      return true;
    }
    await app.email.send(message);
  } catch (error) {
    app.log.warn({ err: error, billingEmailId: row.id, kind: row.kind }, 'billing email failed');
    await markBillingEmailFailed(app.db, row, error, new Date());
    return !isMailboxProblem(error);
  }
  await markBillingEmailSent(app.db, row.id, new Date());
  return true;
}

export async function sendDueBillingEmails(context: JobContext): Promise<void> {
  for (let sent = 0; sent < BATCH_SIZE; sent += 1) {
    const row = await claimDueBillingEmail(context.app.db, new Date());
    if (!row || !(await deliver(context, row))) return;
  }
}
