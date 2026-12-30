/**
 * One row per email sent for an organization (owner, 2026-12-30: counted per organization and per
 * user, to be charged later). Rows are only ever added, in the transaction that marks the email as
 * sent. No address and no content: the platform sees counts only.
 *
 * The tenant role may only insert rows of its own company. Row-Level Security is enabled but not
 * forced, because the platform counts on the API's own connection (as `company_subscriptions`).
 */
import { sql } from 'drizzle-orm';
import { check, index, pgTable, text, uuid } from 'drizzle-orm/pg-core';
import type { EmailUsageKind } from '@erp/shared';
import { user } from './auth.js';
import { idColumn, timestamptz } from './columns.js';
import { companies } from './companies.js';

export const emailUsage = pgTable(
  'email_usage',
  {
    id: idColumn(),
    companyId: uuid('company_id')
      .notNull()
      .references(() => companies.id),
    /** Who sent it (or asked for the code); null when the app sent it by itself. */
    userId: uuid('user_id').references(() => user.id),
    kind: text('kind').$type<EmailUsageKind>().notNull(),
    sentAt: timestamptz('sent_at').notNull(),
  },
  (t) => [
    index('email_usage_company_sent_idx').on(t.companyId, t.sentAt),
    check(
      'email_usage_kind_ck',
      sql`${t.kind} in ('INVOICE', 'PAYMENT_REMINDER', 'LOW_STOCK_ALERT', 'PASSWORD_RESET', 'BILLING')`,
    ),
  ],
);
