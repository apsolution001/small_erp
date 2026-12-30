/**
 * Every minute: sends the queued low-stock alerts (modules/inventory/low-stock). The stock is read
 * when the email leaves: when nothing is low any more, it is not sent. Delivery is at least once,
 * like the other outboxes.
 */
import { indiaToday } from '@erp/shared';
import { eq } from 'drizzle-orm';
import { isMailboxProblem } from '../core/billing/billing-emails.js';
import type { EmailMessage } from '../core/email/email.js';
import { withTenant } from '../core/tenant/with-tenant.js';
import { companies, type LowStockEmailRow } from '../db/schema/index.js';
import { findActiveAdmins, isAlertDue } from '../modules/inventory/low-stock/low-stock-alert.js';
import { lowStockEmailMessage } from '../modules/inventory/low-stock/low-stock-email-message.js';
import {
  claimDueLowStockEmail,
  companiesWithDueLowStockEmails,
  dropLowStockEmail,
  markLowStockEmailFailed,
  markLowStockEmailSent,
} from '../modules/inventory/low-stock/low-stock-email-outbox.js';
import { allLowStock } from '../modules/inventory/low-stock/low-stock.repo.js';
import { findEmailAlerts } from '../modules/settings/company/email-alerts.repo.js';
import type { JobContext } from './billing-email-message.js';
import { sendByCompany } from './send-by-company.js';

/** The message of a queued row, or null when it is no longer needed. */
function messageOf(context: JobContext, row: LowStockEmailRow): Promise<EmailMessage | null> {
  // Waited so long (mailbox not set up) that the next alert is due: only that one goes out.
  if (isAlertDue(row.alertDate, indiaToday(new Date()))) return Promise.resolve(null);
  return withTenant(context.app.db, row.companyId, async (t) => {
    const { lowStockEmail } = await findEmailAlerts(t);
    const [admin] = await findActiveAdmins(t, row.userId);
    if (!lowStockEmail || !admin) return null;
    const items = await allLowStock(t, { dir: 'asc' });
    if (items.length === 0) return null;
    const [company] = await t.tx
      .select({ name: companies.name })
      .from(companies)
      .where(eq(companies.id, t.companyId));
    if (!company) throw new Error(`Company ${t.companyId} of a low-stock email was not found`);
    return lowStockEmailMessage({
      toEmail: row.toEmail,
      companyName: company.name,
      items,
      appUrl: context.appUrl,
    });
  });
}

async function deliver(context: JobContext, row: LowStockEmailRow): Promise<boolean> {
  const { app } = context;
  try {
    const message = await messageOf(context, row);
    if (message === null) {
      await dropLowStockEmail(app.db, row);
      return true;
    }
    await app.email.send(message);
  } catch (error) {
    app.log.warn(
      { err: error, lowStockEmailId: row.id, companyId: row.companyId },
      'low-stock email failed',
    );
    await markLowStockEmailFailed(app.db, row, error, new Date());
    return !isMailboxProblem(error);
  }
  await markLowStockEmailSent(app.db, row, new Date());
  return true;
}

export function sendDueLowStockEmails(context: JobContext): Promise<void> {
  const { db } = context.app;
  return sendByCompany({
    companies: () => companiesWithDueLowStockEmails(db, new Date()),
    claim: (companyId) => claimDueLowStockEmail(db, companyId, new Date()),
    deliver: (row) => deliver(context, row),
  });
}
