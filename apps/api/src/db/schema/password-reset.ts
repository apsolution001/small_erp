/**
 * Forgotten-password requests (owner 2026-12-30). They are made before login, so there is no
 * `company_id`, and the tenant role has NO privileges on the table.
 *
 * A row is written for EVERY email asked for. `user_id` is null when no code was sent (no account,
 * switched off, organization suspended): such a row can never be verified, but it answers and
 * counts like any other, so nobody can find out which emails have an account.
 *
 * Secrets are hashed as in `signup_requests`: the token as SHA-256, the OTP as an HMAC.
 */
import { sql } from 'drizzle-orm';
import { check, index, integer, pgTable, text, uniqueIndex, uuid } from 'drizzle-orm/pg-core';
import { user } from './auth.js';
import { auditTimestamps, idColumn, timestamptz } from './columns.js';

export const passwordResetRequests = pgTable(
  'password_reset_requests',
  {
    id: idColumn(),
    tokenHash: text('token_hash').notNull(),
    email: text('email').notNull(),
    userId: uuid('user_id').references(() => user.id, { onDelete: 'cascade' }),
    otpHash: text('otp_hash').notNull(),
    otpExpiresAt: timestamptz('otp_expires_at').notNull(),
    /** Wrong tries of the current OTP (reset when a new one is sent). */
    otpAttempts: integer('otp_attempts').notNull().default(0),
    otpSentAt: timestamptz('otp_sent_at').notNull(),
    otpSendCount: integer('otp_send_count').notNull().default(1),
    verifiedAt: timestamptz('verified_at'),
    completedAt: timestamptz('completed_at'),
    expiresAt: timestamptz('expires_at').notNull(),
    ...auditTimestamps(),
  },
  (t) => [
    uniqueIndex('password_reset_requests_token_uq').on(t.tokenHash),
    index('password_reset_requests_email_idx').on(t.email, t.createdAt.desc()),
    index('password_reset_requests_user_idx').on(t.userId),
    index('password_reset_requests_expires_idx').on(t.expiresAt),
    check('password_reset_requests_email_lower_ck', sql`${t.email} = lower(${t.email})`),
    check(
      'password_reset_requests_verified_ck',
      sql`${t.verifiedAt} is null or ${t.userId} is not null`,
    ),
    check(
      'password_reset_requests_completed_ck',
      sql`${t.completedAt} is null or ${t.verifiedAt} is not null`,
    ),
  ],
);

export type PasswordResetRequestRow = typeof passwordResetRequests.$inferSelect;
