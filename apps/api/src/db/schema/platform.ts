/**
 * The Cipherverse platform (master admin) tables: the team's own users, their sessions, their
 * audit trail and the platform-level number series (`SUB-MMYY-NNNN`). Owner decision 2026-12-15
 * (SecondBrain `projects/SmallERP/decisions/2026-12-15-master-admin-billing`): a SEPARATE login with
 * its own user table, fully apart from organization users.
 *
 * None of these tables has a `company_id`: they belong to no tenant. The tenant role
 * `small_erp_app` has NO privileges on them (migration `0035`), so a company request can never
 * read a platform user, session or audit row, even through a bug. Platform code runs on the API's
 * own connection (never inside `withTenant`).
 *
 * - `platform_users`: email (lower-case, unique) + password hash in Better Auth's scrypt format
 *   (`core/auth/password.ts`, shared hashing). Created by the `platform:create-user` script
 *   or the panel's Team screen; there is no sign-up. `must_change_password` is set on creation and
 *   after a reset (the password is temporary).
 * - `platform_sessions`: an opaque random token in an HTTP-only cookie; only its SHA-256 is stored,
 *   so a database leak does not hand out live sessions. Absolute expiry, no sliding.
 * - `platform_audit_log`: write-only (trigger, like `audit_log`). `company_id` here is the TARGET
 *   organization of a platform action (null for login / logout), not a tenant. A refused team
 *   login stores the email as typed plus its SHA-256 (owner decision 2026-12-16, same as
 *   `audit_log`).
 * - `platform_document_series`: counter per series + month, same rules as `document_series`
 *   (first number 0000, monthly reset, blocked at 9999), but not per company.
 */
import { sql } from 'drizzle-orm';
import {
  boolean,
  check,
  index,
  integer,
  jsonb,
  pgTable,
  primaryKey,
  text,
  uniqueIndex,
  uuid,
} from 'drizzle-orm/pg-core';
import { AUDIT_OUTCOMES } from './audit.js';
import { auditTimestamps, idColumn, timestamptz } from './columns.js';
import { companies } from './companies.js';

export const platformUsers = pgTable(
  'platform_users',
  {
    id: idColumn(),
    name: text('name').notNull(),
    email: text('email').notNull(),
    /** Better Auth scrypt hash `saltHex:keyHex` (core/auth/password.ts). */
    passwordHash: text('password_hash').notNull(),
    /** False = cannot log in, and every session stops working at once. */
    isActive: boolean('is_active').notNull().default(true),
    /** True while the password is temporary: only `me`, logout and change password work until changed. */
    mustChangePassword: boolean('must_change_password').notNull().default(true),
    lastLoginAt: timestamptz('last_login_at'),
    ...auditTimestamps(),
  },
  (t) => [
    uniqueIndex('platform_users_email_uq').on(t.email),
    check('platform_users_email_lower_ck', sql`${t.email} = lower(${t.email})`),
  ],
);

export const platformSessions = pgTable(
  'platform_sessions',
  {
    id: idColumn(),
    platformUserId: uuid('platform_user_id')
      .notNull()
      .references(() => platformUsers.id, { onDelete: 'cascade' }),
    /** SHA-256 (hex) of the cookie token; the token itself is never stored. */
    tokenHash: text('token_hash').notNull().unique(),
    expiresAt: timestamptz('expires_at').notNull(),
    ipAddress: text('ip_address'),
    userAgent: text('user_agent'),
    createdAt: timestamptz('created_at').notNull().defaultNow(),
  },
  (t) => [
    index('platform_sessions_user_idx').on(t.platformUserId),
    index('platform_sessions_expires_idx').on(t.expiresAt),
  ],
);

export const platformAuditLog = pgTable(
  'platform_audit_log',
  {
    id: idColumn(),
    /** The acting platform user; null for an anonymous event (login with an unknown email). */
    platformUserId: uuid('platform_user_id').references(() => platformUsers.id),
    /** The organization the action was about (payment, suspend …); null for login / logout. */
    companyId: uuid('company_id').references(() => companies.id),
    action: text('action').notNull(),
    entityType: text('entity_type'),
    entityId: uuid('entity_id'),
    changes: jsonb('changes').$type<Record<string, unknown>>(),
    outcome: text('outcome', { enum: AUDIT_OUTCOMES }).notNull(),
    ip: text('ip'),
    userAgent: text('user_agent'),
    requestId: text('request_id'),
    createdAt: timestamptz('created_at').notNull().defaultNow(),
  },
  (t) => [
    index('platform_audit_log_created_idx').on(t.createdAt.desc()),
    index('platform_audit_log_company_idx').on(t.companyId, t.createdAt.desc()),
    index('platform_audit_log_user_idx').on(t.platformUserId),
    index('platform_audit_log_entity_idx').on(t.entityType, t.entityId),
    check('platform_audit_log_outcome_ck', sql`${t.outcome} in ('success', 'denied', 'failed')`),
  ],
);

export const platformDocumentSeries = pgTable(
  'platform_document_series',
  {
    /** The 3-letter platform prefix, e.g. `SUB` (fixed in code, not set by anyone). */
    series: text('series').notNull(),
    /** `MMYY` of the document date. */
    periodMmyy: text('period_mmyy').notNull(),
    lastNo: integer('last_no').notNull(),
  },
  (t) => [
    primaryKey({ columns: [t.series, t.periodMmyy] }),
    check('platform_document_series_series_ck', sql`${t.series} ~ '^[A-Z]{3}$'`),
    check('platform_document_series_last_no_ck', sql`${t.lastNo} between 0 and 9999`),
    check('platform_document_series_period_ck', sql`${t.periodMmyy} ~ '^(0[1-9]|1[0-2])[0-9]{2}$'`),
  ],
);
