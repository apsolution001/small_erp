/**
 * Sign-ups in progress (owner 2026-12-29: OTP before the organization is created). A row belongs to
 * no company yet, so there is no `company_id`, and the tenant role has NO privileges on it.
 *
 * Secrets are stored hashed only: the browser's token as SHA-256, the OTP as an HMAC (keyed with that
 * token, which is never stored), the password as Better Auth's scrypt hash. A row is single-use
 * (`completed_at`) and worthless after `expires_at`; the worker deletes old rows.
 */
import { sql } from 'drizzle-orm';
import { check, index, integer, pgTable, text, uniqueIndex } from 'drizzle-orm/pg-core';
import { auditTimestamps, idColumn, timestamptz } from './columns.js';

export const signupRequests = pgTable(
  'signup_requests',
  {
    id: idColumn(),
    tokenHash: text('token_hash').notNull(),
    name: text('name').notNull(),
    email: text('email').notNull(),
    mobile: text('mobile').notNull(),
    passwordHash: text('password_hash').notNull(),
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
    uniqueIndex('signup_requests_token_uq').on(t.tokenHash),
    index('signup_requests_email_idx').on(t.email, t.createdAt.desc()),
    index('signup_requests_expires_idx').on(t.expiresAt),
    check('signup_requests_email_lower_ck', sql`${t.email} = lower(${t.email})`),
    check(
      'signup_requests_completed_ck',
      sql`${t.completedAt} is null or ${t.verifiedAt} is not null`,
    ),
  ],
);

export type SignupRequestRow = typeof signupRequests.$inferSelect;
