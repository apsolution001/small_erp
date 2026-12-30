/**
 * Low-stock alert emails to an organization's Admins (owner, 2026-12-30): the outbox the worker
 * sends from, and which items the Admins were already told about. Company tables with Row-Level
 * Security; `low_stock_emails` has the same extra worker policy as `invoice_emails`.
 */
import { sql } from 'drizzle-orm';
import {
  check,
  date,
  index,
  integer,
  pgTable,
  primaryKey,
  text,
  uniqueIndex,
  uuid,
} from 'drizzle-orm/pg-core';
import { user } from './auth.js';
import { auditTimestamps, idColumn, timestamptz } from './columns.js';
import { companies } from './companies.js';
import { items } from './masters.js';

export const lowStockEmails = pgTable(
  'low_stock_emails',
  {
    id: idColumn(),
    companyId: uuid('company_id')
      .notNull()
      .references(() => companies.id),
    /** The Admin it goes to. */
    userId: uuid('user_id')
      .notNull()
      .references(() => user.id),
    toEmail: text('to_email').notNull(),
    /** The India day of the check that queued it. */
    alertDate: date('alert_date', { mode: 'string' }).notNull(),
    /** PENDING (to send, or to try again) / SENT / FAILED (given up, or no longer needed). */
    status: text('status').$type<'PENDING' | 'SENT' | 'FAILED'>().notNull().default('PENDING'),
    attempts: integer('attempts').notNull().default(0),
    nextAttemptAt: timestamptz('next_attempt_at').notNull().defaultNow(),
    lastError: text('last_error'),
    sentAt: timestamptz('sent_at'),
    ...auditTimestamps(),
  },
  (t) => [
    // At most one alert per Admin and day, however often the check runs.
    uniqueIndex('low_stock_emails_day_uq').on(t.companyId, t.alertDate, t.userId),
    index('low_stock_emails_due_idx')
      .on(t.nextAttemptAt)
      .where(sql`${t.status} = 'PENDING'`),
    check('low_stock_emails_status_ck', sql`${t.status} in ('PENDING', 'SENT', 'FAILED')`),
    check('low_stock_emails_sent_ck', sql`(${t.status} = 'SENT') = (${t.sentAt} is not null)`),
  ],
);
export type LowStockEmailRow = typeof lowStockEmails.$inferSelect;

/** An item the Admins were told is low. The row goes away when the item is no longer low. */
export const lowStockAlertItems = pgTable(
  'low_stock_alert_items',
  {
    companyId: uuid('company_id')
      .notNull()
      .references(() => companies.id),
    itemId: uuid('item_id')
      .notNull()
      .references(() => items.id, { onDelete: 'cascade' }),
    /** The India day of the last alert that listed it. */
    alertedOn: date('alerted_on', { mode: 'string' }).notNull(),
  },
  (t) => [
    primaryKey({ name: 'low_stock_alert_items_pk', columns: [t.companyId, t.itemId] }),
    index('low_stock_alert_items_item_idx').on(t.itemId),
  ],
);
