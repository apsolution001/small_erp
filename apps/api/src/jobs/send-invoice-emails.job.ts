/**
 * Every minute: sends the invoices and payment reminders users asked for (modules/sales/
 * invoice-email), one email per company in turn (send-by-company.ts). Rows are claimed one at a time, so several workers never send the same one. Delivery is at least once: a
 * worker killed between the send and the SENT mark sends that email again after the lease.
 *
 * The invoice is read when the email leaves: one cancelled in the meantime is not sent, nor a
 * reminder of one that was paid.
 */
import { indiaToday, type InvoiceEmailFailure } from '@erp/shared';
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
import { overdueBalance } from '../modules/sales/invoice-email/invoice-overdue.js';
import {
  loadSalesInvoicePrint,
  renderSalesInvoicePrint,
} from '../modules/sales/sales-invoice/sales-invoice-print.js';
import type { JobContext } from './billing-email-message.js';
import { sendByCompany } from './send-by-company.js';

/** The message of a queued row, or why it must not go out any more. */
async function messageOf(
  context: JobContext,
  row: InvoiceEmailRow,
): Promise<EmailMessage | InvoiceEmailFailure> {
  const { app } = context;
  const print = await loadSalesInvoicePrint(
    { db: app.db, scope: { companyId: row.companyId } },
    { root: app.fileStorageDir, log: app.log },
    row.salesInvoiceId,
  );
  const { header, company } = print;
  if (header.status !== 'POSTED' || header.number === null) return 'NOT_POSTED';
  const balance = overdueBalance(header, indiaToday(new Date()));
  if (row.kind === 'REMINDER' && balance === null) return 'NOT_OVERDUE';
  return invoiceEmailMessage({
    toEmail: row.toEmail,
    customerName: header.customerName,
    number: header.number,
    documentDate: header.documentDate,
    dueDate: header.dueDate,
    grandTotal: header.grandTotal,
    balanceDue: row.kind === 'REMINDER' ? balance : null,
    company,
    pdf: await renderSalesInvoicePrint(print, app.pdf),
  });
}

/** Sends one claimed email. False when the mailbox is broken, so the run should stop. */
async function deliver(context: JobContext, row: InvoiceEmailRow): Promise<boolean> {
  const { app } = context;
  try {
    const message = await messageOf(context, row);
    if (typeof message === 'string') {
      await dropInvoiceEmail(app.db, row, message);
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

export function sendDueInvoiceEmails(context: JobContext): Promise<void> {
  const { db } = context.app;
  return sendByCompany({
    companies: () => companiesWithDueInvoiceEmails(db, new Date()),
    claim: (companyId) => claimDueInvoiceEmail(db, companyId, new Date()),
    deliver: (row) => deliver(context, row),
  });
}
