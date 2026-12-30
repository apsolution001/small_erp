/**
 * Better Auth core tables (better-auth 1.7 core schema, Drizzle adapter, provider "pg").
 *
 * Table names and TS keys are the Better Auth model names (`user`, `session`, `account`,
 * `verification`) and the TS property names are its field names, so
 * `drizzleAdapter(db, { provider: 'pg', schema })` needs no `modelName` / `fields` mapping. SQL
 * columns are snake_case. Ids are `uuid`; Better Auth generates them with `crypto.randomUUID()`.
 *
 * Better Auth owns sessions and the scrypt password hash (`account.password`, provider
 * `credential`). Users are created by our own sign-up (core/auth/auth.service.ts), never by Better
 * Auth, so the extra `user` columns below are ours and Better Auth never writes them:
 * - `company_id`: the one company the user belongs to (the tenant of every request);
 * - `mobile`: optional 10-digit Indian mobile;
 * - `must_change_password`: set by the admin password reset; blocks the app until changed;
 * - `is_active`: false = the user cannot log in and existing sessions stop working;
 * - `role_id`: the user's role in their company (`roles`, settings.ts); Admin has every permission.
 *
 * Emails are stored lower-case (the shared contract lower-cases them); the check constraint keeps
 * it that way, so the plain unique key is also unique regardless of case.
 */
import { sql } from 'drizzle-orm';
import { boolean, check, index, pgTable, text, uniqueIndex, uuid } from 'drizzle-orm/pg-core';
import { auditTimestamps, idColumn, timestamptz } from './columns.js';
import { companies } from './companies.js';
import { roles } from './settings.js';

export const user = pgTable(
  'user',
  {
    id: idColumn(),
    name: text('name').notNull(),
    email: text('email').notNull().unique(),
    emailVerified: boolean('email_verified').notNull().default(false),
    image: text('image'),
    companyId: uuid('company_id')
      .notNull()
      .references(() => companies.id),
    mobile: text('mobile'),
    mustChangePassword: boolean('must_change_password').notNull().default(false),
    isActive: boolean('is_active').notNull().default(true),
    roleId: uuid('role_id')
      .notNull()
      .references(() => roles.id),
    /**
     * Last use of the app (core/auth/session-activity.ts). Kept here too, because a session row is
     * deleted at logout and expiry. Null = never.
     */
    lastSeenAt: timestamptz('last_seen_at'),
    ...auditTimestamps(),
  },
  (t) => [
    index('user_company_id_idx').on(t.companyId),
    index('user_role_id_idx').on(t.roleId),
    index('user_name_trgm_idx').using('gin', t.name.op('gin_trgm_ops')),
    index('user_email_trgm_idx').using('gin', t.email.op('gin_trgm_ops')),
    check('user_email_lower_ck', sql`${t.email} = lower(${t.email})`),
  ],
);

export const session = pgTable(
  'session',
  {
    id: idColumn(),
    expiresAt: timestamptz('expires_at').notNull(),
    token: text('token').notNull().unique(),
    ...auditTimestamps(),
    ipAddress: text('ip_address'),
    userAgent: text('user_agent'),
    /** Last request of this session, written at most once a minute (core/auth/session-activity.ts). */
    lastSeenAt: timestamptz('last_seen_at').notNull().defaultNow(),
    userId: uuid('user_id')
      .notNull()
      .references(() => user.id, { onDelete: 'cascade' }),
  },
  (t) => [index('session_user_id_idx').on(t.userId)],
);

export const account = pgTable(
  'account',
  {
    id: idColumn(),
    accountId: text('account_id').notNull(),
    providerId: text('provider_id').notNull(),
    userId: uuid('user_id')
      .notNull()
      .references(() => user.id, { onDelete: 'cascade' }),
    accessToken: text('access_token'),
    refreshToken: text('refresh_token'),
    idToken: text('id_token'),
    accessTokenExpiresAt: timestamptz('access_token_expires_at'),
    refreshTokenExpiresAt: timestamptz('refresh_token_expires_at'),
    scope: text('scope'),
    /** Better Auth scrypt hash `saltHex:keyHex` for the `credential` provider. */
    password: text('password'),
    ...auditTimestamps(),
  },
  (t) => [
    index('account_user_id_idx').on(t.userId),
    // Better Auth looks accounts up by these two; one login method per provider account.
    uniqueIndex('account_provider_account_uq').on(t.providerId, t.accountId),
  ],
);

/** Unused for now (no email links yet); part of the Better Auth core schema. */
export const verification = pgTable(
  'verification',
  {
    id: idColumn(),
    identifier: text('identifier').notNull(),
    value: text('value').notNull(),
    expiresAt: timestamptz('expires_at').notNull(),
    ...auditTimestamps(),
  },
  (t) => [index('verification_identifier_idx').on(t.identifier)],
);
