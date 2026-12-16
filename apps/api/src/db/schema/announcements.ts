/**
 * Announcements (owner approval 2026-12-16, features C1 update banner + C2 What's new): notices the
 * Cipherverse team writes in the platform panel and organization users see at the top of the app.
 *
 * - `announcements`: a PLATFORM table (no tenant). Written only by platform code on the API's own
 *   connection; the tenant role `small_erp_app` has NO privileges on it (migration REVOKE, like
 *   0035), so an organization request can never read another organization's notice or the list of
 *   target organizations, even through a bug. The organization-facing reads (`modules/me/
 *   announcements`) run on the API's own connection, always filtered by the SESSION's company.
 *   `type` is the fixed list `ANNOUNCEMENT_TYPES` (shared contract), mirrored by the CHECK.
 *   `audience` ALL = every organization, SELECTED = only the rows in `announcement_organizations`.
 *   `ends_at` null = no end; when set it is after `starts_at` (CHECK).
 * - `announcement_organizations`: the chosen organizations of a SELECTED announcement. Platform
 *   table too (its `company_id` is a TARGET, not a tenant), same REVOKE.
 * - `announcement_dismissals`: a COMPANY table: one row per (company, user, announcement) a user
 *   closed. `company_id` + index + FORCE RLS (custom migration), written and read only inside
 *   `withTenant`. The foreign key to `announcements` is checked by PostgreSQL as the table owner,
 *   so the tenant role needs no right on the platform table to insert a dismissal.
 */
import { sql } from 'drizzle-orm';
import { check, index, pgTable, primaryKey, text, uniqueIndex, uuid } from 'drizzle-orm/pg-core';
import { user } from './auth.js';
import { auditTimestamps, idColumn, timestamptz } from './columns.js';
import { companies } from './companies.js';
import { platformUsers } from './platform.js';

/** Mirrors `ANNOUNCEMENT_TYPE_KEYS` / `ANNOUNCEMENT_AUDIENCE_KEYS` of the shared contract. */
export const ANNOUNCEMENT_TYPE_VALUES = ['INFO', 'UPDATE', 'WARNING', 'MAINTENANCE'] as const;
export const ANNOUNCEMENT_AUDIENCE_VALUES = ['ALL', 'SELECTED'] as const;

export const announcements = pgTable(
  'announcements',
  {
    id: idColumn(),
    title: text('title').notNull(),
    /** Plain text, shown as text (never HTML). */
    message: text('message').notNull(),
    type: text('type', { enum: ANNOUNCEMENT_TYPE_VALUES }).notNull(),
    audience: text('audience', { enum: ANNOUNCEMENT_AUDIENCE_VALUES }).notNull(),
    startsAt: timestamptz('starts_at').notNull(),
    /** Null = shown until ended by hand. */
    endsAt: timestamptz('ends_at'),
    createdBy: uuid('created_by')
      .notNull()
      .references(() => platformUsers.id),
    updatedBy: uuid('updated_by')
      .notNull()
      .references(() => platformUsers.id),
    ...auditTimestamps(),
  },
  (t) => [
    index('announcements_starts_at_idx').on(t.startsAt.desc()),
    check('announcements_type_ck', sql`${t.type} in ('INFO', 'UPDATE', 'WARNING', 'MAINTENANCE')`),
    check('announcements_audience_ck', sql`${t.audience} in ('ALL', 'SELECTED')`),
    check('announcements_title_ck', sql`char_length(${t.title}) between 1 and 120`),
    check('announcements_message_ck', sql`char_length(${t.message}) between 1 and 1000`),
    check('announcements_window_ck', sql`${t.endsAt} is null or ${t.endsAt} > ${t.startsAt}`),
  ],
);

export const announcementOrganizations = pgTable(
  'announcement_organizations',
  {
    announcementId: uuid('announcement_id')
      .notNull()
      .references(() => announcements.id, { onDelete: 'cascade' }),
    /** The TARGET organization (not a tenant column: this is a platform table). */
    companyId: uuid('company_id')
      .notNull()
      .references(() => companies.id),
  },
  (t) => [
    primaryKey({ columns: [t.announcementId, t.companyId] }),
    index('announcement_organizations_company_idx').on(t.companyId),
  ],
);

export const announcementDismissals = pgTable(
  'announcement_dismissals',
  {
    id: idColumn(),
    companyId: uuid('company_id')
      .notNull()
      .references(() => companies.id),
    userId: uuid('user_id')
      .notNull()
      .references(() => user.id, { onDelete: 'cascade' }),
    announcementId: uuid('announcement_id')
      .notNull()
      .references(() => announcements.id, { onDelete: 'cascade' }),
    createdAt: timestamptz('created_at').notNull().defaultNow(),
  },
  (t) => [
    index('announcement_dismissals_company_id_idx').on(t.companyId),
    uniqueIndex('announcement_dismissals_company_user_announcement_uq').on(
      t.companyId,
      t.userId,
      t.announcementId,
    ),
    index('announcement_dismissals_announcement_idx').on(t.announcementId),
  ],
);
