/**
 * Every minute: sends the invoice emails users asked for (modules/sales/invoice-email). One email
 * per company in turn, so an organization that sends many never holds up the others. Rows are
 * claimed one at a time, so several workers never send the same one. Delivery is at least once: a
 * worker killed between the send and the SENT mark sends that email again after the lease.
 *
 * The invoice is read when the email leaves: one cancelled in the meantime is not sent.
 */
import { isMailboxProblem } from '../core/billing/billing-emails.js';
import type { EmailMessage } from '../core/email/email.js';
import type { InvoiceEmailRow } from '../db/schema/index.js';
import { invoiceEmailMessage } from '../modules/sales/invoice-email/invoice-email-message.js';
import {
  claimDueInvoiceEmail,
  companiesWithDueInvoiceEmails,
  dropInvoiceEmail,
  markInvoiceEmailFailed,
  markInvoiceEmailSent,
} from '../modules/sales/invoice-email/invoice-email-outbox.js';
import {
  loadSalesInvoicePrint,
  renderSalesInvoicePrint,
} from '../modules/sales/sales-invoice/sales-invoice-print.js';
import type { JobContext } from './billing-email-message.js';

/** Emails one run may send; the rest follow a minute later. */
const BATCH_SIZE = 50;

/** The message of a queued row, or null when its invoice is no longer posted. */
async function messageOf(context: JobContext, row: InvoiceEmailRow): Promise<EmailMessage | null> {
  const { app } = context;
  const print = await loadSalesInvoicePrint(
    { db: app.db, scope: { companyId: row.companyId } },
    { root: app.fileStorageDir, log: app.log },
    row.salesInvoiceId,
  );
  const { header, company } = print;
  if (header.status !== 'POSTED' || header.number === null) return null;
  return invoiceEmailMessage({
    toEmail: row.toEmail,
    customerName: header.customerName,
    number: header.number,
    documentDate: header.documentDate,
    dueDate: header.dueDate,
    grandTotal: header.grandTotal,
    company,
    pdf: await renderSalesInvoicePrint(print, app.pdf),
  });
}

/** Sends one claimed email. False when the mailbox is broken, so the run should stop. */
async function deliver(context: JobContext, row: InvoiceEmailRow): Promise<boolean> {
  const { app } = context;
  try {
    const message = await messageOf(context, row);
    if (message === null) {
      await dropInvoiceEmail(app.db, row);
      return true;
    }
    await app.email.send(message);
  } catch (error) {
    app.log.warn(
      { err: error, invoiceEmailId: row.id, companyId: row.companyId },
      'invoice email failed',
    );
    await markInvoiceEmailFailed(app.db, row, error, new Date());
    return !isMailboxProblem(error);
  }
  await markInvoiceEmailSent(app.db, row, new Date());
  return true;
}

export async function sendDueInvoiceEmails(context: JobContext): Promise<void> {
  const { db } = context.app;
  let waiting = await companiesWithDueInvoiceEmails(db, new Date());
  let sent = 0;
  while (waiting.length > 0) {
    const more: string[] = [];
    for (const companyId of waiting) {
      if (sent >= BATCH_SIZE) return;
      const row = await claimDueInvoiceEmail(db, companyId, new Date());
      if (!row) continue;
      if (!(await deliver(context, row))) return;
      sent += 1;
      more.push(companyId);
    }
    waiting = more;
  }
}
