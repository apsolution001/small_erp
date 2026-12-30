/**
 * Emails of sales invoices and payment reminders to customers: the outbox the worker sends from and, at the same time, the
 * log the company reads (Sent emails). A company table with Row-Level Security. Unlike
 * `billing_emails` (Cipherverse → organization), these belong to the organization.
 *
 * The security migration adds a second, SELECT-only policy for connections that are not the tenant
 * role, so the worker can find which companies have an email due (it then enters each
 * company with `withTenant` before it reads or changes a row).
 */
import { sql } from 'drizzle-orm';
import { check, index, integer, pgTable, text, uniqueIndex, uuid } from 'drizzle-orm/pg-core';
import type { InvoiceEmailFailure, InvoiceEmailKind, InvoiceEmailStatus } from '@erp/shared';
import { user } from './auth.js';
import { auditTimestamps, idColumn, timestamptz } from './columns.js';
import { companies } from './companies.js';
import { salesInvoices } from './sales.js';

export const invoiceEmails = pgTable(
  'invoice_emails',
  {
    id: idColumn(),
    companyId: uuid('company_id')
      .notNull()
      .references(() => companies.id),
    salesInvoiceId: uuid('sales_invoice_id')
      .notNull()
      .references(() => salesInvoices.id),
    /** INVOICE, or REMINDER (payment reminder of an overdue invoice). */
    kind: text('kind').$type<InvoiceEmailKind>().notNull().default('INVOICE'),
    toEmail: text('to_email').notNull(),
    /** PENDING (to send, or to try again) / SENT / FAILED (given up). */
    status: text('status').$type<InvoiceEmailStatus>().notNull().default('PENDING'),
    /** Why it was given up, for the user. Set exactly when FAILED. */
    failure: text('failure').$type<InvoiceEmailFailure>(),
    attempts: integer('attempts').notNull().default(0),
    nextAttemptAt: timestamptz('next_attempt_at').notNull().defaultNow(),
    /** The mail server's own words, for support. Never sent to the browser. */
    lastError: text('last_error'),
    sentAt: timestamptz('sent_at'),
    createdBy: uuid('created_by')
      .notNull()
      .references(() => user.id),
    ...auditTimestamps(),
  },
  (t) => [
    // A second click cannot queue the same email again while the first is waiting.
    uniqueIndex('invoice_emails_waiting_uq')
      .on(t.companyId, t.salesInvoiceId, t.kind, t.toEmail)
      .where(sql`${t.status} = 'PENDING'`),
    index('invoice_emails_company_created_idx').on(t.companyId, t.createdAt),
    index('invoice_emails_invoice_idx').on(t.salesInvoiceId),
    index('invoice_emails_due_idx')
      .on(t.nextAttemptAt)
      .where(sql`${t.status} = 'PENDING'`),
    check('invoice_emails_kind_ck', sql`${t.kind} in ('INVOICE', 'REMINDER')`),
    check('invoice_emails_status_ck', sql`${t.status} in ('PENDING', 'SENT', 'FAILED')`),
    check(
      'invoice_emails_failure_ck',
      sql`(${t.status} = 'FAILED') = (${t.failure} is not null) and (${t.failure} is null or ${t.failure} in ('REFUSED', 'GAVE_UP', 'NOT_POSTED', 'NOT_OVERDUE'))`,
    ),
    check('invoice_emails_sent_ck', sql`(${t.status} = 'SENT') = (${t.sentAt} is not null)`),
  ],
);
export type InvoiceEmailRow = typeof invoiceEmails.$inferSelect;
