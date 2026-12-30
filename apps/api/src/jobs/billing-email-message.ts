/**
 * Turns a queued billing email into the message to send, from the facts as they are NOW: a row can
 * wait (mail server down, mailbox not set up), so a reminder that is no longer true is not sent.
 */
import { daysInclusive, indiaToday } from '@erp/shared';
import { and, eq } from 'drizzle-orm';
import type { FastifyInstance } from 'fastify';
import {
  gstInvoiceEmail,
  paymentFailedEmail,
  paymentStoppedEmail,
  trialReminderEmail,
} from '../core/billing/billing-email-templates.js';
import type { EmailMessage } from '../core/email/email.js';
import {
  companies,
  gatewayEvents,
  subscriptionPayments,
  type BillingEmailRow,
} from '../db/schema/index.js';
import { renderSubscriptionReceiptPdf } from '../modules/platform/payments/receipt/subscription-receipt.js';
import { HALTED_EVENT } from '../modules/webhooks/razorpay/gateway-event.schema.js';
import { dueTrialReminder } from './trial-reminder-days.js';
import { findTrialsToRemind } from './trial-reminders.job.js';

/** What the jobs need from the app, and the public address the email links point at. */
export interface JobContext {
  app: Pick<FastifyInstance, 'db' | 'pdf' | 'email' | 'log' | 'fileStorageDir'>;
  appUrl: string;
}

async function companyName(context: JobContext, companyId: string): Promise<string> {
  const [company] = await context.app.db
    .select({ name: companies.name })
    .from(companies)
    .where(eq(companies.id, companyId));
  if (!company) throw new Error(`Company ${companyId} of a billing email was not found`);
  return company.name;
}

/** Null when the reminder is stale: paid, trial moved or ended, or a later reminder is due. */
async function trialMessage(context: JobContext, row: BillingEmailRow, now: Date) {
  const today = indiaToday(now);
  const trialEndsOn = row.reference;
  if (dueTrialReminder(trialEndsOn, today) !== row.kind) return null;
  const [trial] = await findTrialsToRemind(
    context.app.db,
    { from: trialEndsOn, to: trialEndsOn },
    row.companyId,
  );
  if (!trial) return null;
  return trialReminderEmail({
    companyName: await companyName(context, row.companyId),
    trialEndsOn,
    daysLeft: daysInclusive(today, trialEndsOn),
    appUrl: context.appUrl,
  });
}

/** Null when the payment was cancelled: its invoice must not go out. */
async function invoiceMessage(context: JobContext, row: BillingEmailRow) {
  const target = { paymentId: row.reference, companyId: row.companyId };
  const [payment] = await context.app.db
    .select({ status: subscriptionPayments.status })
    .from(subscriptionPayments)
    .where(
      and(
        eq(subscriptionPayments.id, target.paymentId),
        eq(subscriptionPayments.companyId, target.companyId),
      ),
    );
  if (payment?.status !== 'POSTED') return null;
  const pdf = await renderSubscriptionReceiptPdf(context.app, target);
  return {
    ...gstInvoiceEmail({
      companyName: await companyName(context, row.companyId),
      fileName: pdf.fileName,
    }),
    attachments: [{ fileName: pdf.fileName, contentType: 'application/pdf', content: pdf.bytes }],
  };
}

/** Razorpay still trying, or stopped for good: told apart by the stored event the row is about. */
async function failureMessage(context: JobContext, row: BillingEmailRow) {
  const [event] = await context.app.db
    .select({ type: gatewayEvents.type })
    .from(gatewayEvents)
    .where(eq(gatewayEvents.eventId, row.reference));
  const template = event?.type === HALTED_EVENT ? paymentStoppedEmail : paymentFailedEmail;
  return template({
    companyName: await companyName(context, row.companyId),
    appUrl: context.appUrl,
  });
}

async function contentOf(context: JobContext, row: BillingEmailRow, now: Date) {
  switch (row.kind) {
    case 'TRIAL_DAY_7':
    case 'TRIAL_DAY_11':
    case 'TRIAL_DAY_13':
      return trialMessage(context, row, now);
    case 'GST_INVOICE':
      return invoiceMessage(context, row);
    case 'PAYMENT_FAILED':
      return failureMessage(context, row);
  }
}

/** The message of a queued row, or null when it should no longer be sent. */
export async function billingEmailMessage(
  context: JobContext,
  row: BillingEmailRow,
  now: Date,
): Promise<EmailMessage | null> {
  const content = await contentOf(context, row, now);
  return content === null ? null : { to: [{ address: row.toEmail }], ...content };
}
