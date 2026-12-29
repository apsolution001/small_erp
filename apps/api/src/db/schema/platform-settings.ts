/**
 * Platform-level settings, saved by the Cipherverse team in the master admin panel (owner decision
 * 2026-12-16). Like the other platform tables (platform.ts) they belong to no tenant: no
 * `company_id`, and the tenant role `small_erp_app` has NO privileges on them (migration REVOKE),
 * so a company request can never read the SMTP login, even through a bug. Platform code reads and
 * writes them on the API's own connection, never inside `withTenant`.
 *
 * - `platform_email_settings`: the ONE outgoing SMTP account of the whole app (Google, ZeptoMail or
 *   any provider). A single row, enforced by `id = 1`. No row = email is not configured: every send
 *   fails with a clear error and the rest of the app keeps working (core/email/email.plugin.ts).
 *   The password is stored ONLY sealed with AES-256-GCM (core/crypto/secret-box.ts, key
 *   `SETTINGS_ENCRYPTION_KEY`) and is never returned by the API.
 */
import { sql } from 'drizzle-orm';
import { check, integer, pgTable, text, uuid } from 'drizzle-orm/pg-core';
import { timestamptz } from './columns.js';
import { platformUsers } from './platform.js';

/** How the SMTP connection is secured; the values match `@erp/shared` `SMTP_SECURITY_MODES`. */
export const SMTP_SECURITY_VALUES = ['starttls', 'ssl', 'none'] as const;

/** The id of the one email settings row. */
export const EMAIL_SETTINGS_ROW_ID = 1;

export const platformEmailSettings = pgTable(
  'platform_email_settings',
  {
    /** Always 1: the table holds at most one row. */
    id: integer('id').primaryKey().default(EMAIL_SETTINGS_ROW_ID),
    host: text('host').notNull(),
    port: integer('port').notNull(),
    security: text('security', { enum: SMTP_SECURITY_VALUES }).notNull(),
    username: text('username').notNull(),
    /** `v1.<iv>.<tag>.<ciphertext>` from `SecretBox.seal`; never the plain password. */
    passwordSealed: text('password_sealed').notNull(),
    fromAddress: text('from_address').notNull(),
    fromName: text('from_name').notNull(),
    /** The platform user who saved the settings last. */
    updatedBy: uuid('updated_by')
      .notNull()
      .references(() => platformUsers.id),
    updatedAt: timestamptz('updated_at').notNull().defaultNow(),
  },
  (t) => [
    check('platform_email_settings_single_row_ck', sql`${t.id} = 1`),
    check('platform_email_settings_port_ck', sql`${t.port} between 1 and 65535`),
    check('platform_email_settings_security_ck', sql`${t.security} in ('starttls', 'ssl', 'none')`),
    check('platform_email_settings_host_ck', sql`length(${t.host}) between 1 and 253`),
    check('platform_email_settings_username_ck', sql`length(${t.username}) between 1 and 254`),
    check('platform_email_settings_password_ck', sql`${t.passwordSealed} like 'v1.%'`),
    check('platform_email_settings_from_name_ck', sql`length(${t.fromName}) between 1 and 100`),
  ],
);

export type PlatformEmailSettingsRow = typeof platformEmailSettings.$inferSelect;

/** The id of the one billing settings row. */
export const BILLING_SETTINGS_ROW_ID = 1;

/**
 * The seller printed on every subscription GST invoice (owner 2026-12-29). One row, like the email
 * settings; no row = no subscription payment can be recorded or taken online.
 */
export const platformBillingSettings = pgTable(
  'platform_billing_settings',
  {
    id: integer('id').primaryKey().default(BILLING_SETTINGS_ROW_ID),
    legalName: text('legal_name').notNull(),
    gstin: text('gstin').notNull(),
    address: text('address').notNull(),
    city: text('city').notNull(),
    stateCode: text('state_code').notNull(),
    pincode: text('pincode').notNull(),
    email: text('email').notNull(),
    sacCode: text('sac_code').notNull(),
    updatedBy: uuid('updated_by')
      .notNull()
      .references(() => platformUsers.id),
    updatedAt: timestamptz('updated_at').notNull().defaultNow(),
  },
  (t) => [
    check('platform_billing_settings_single_row_ck', sql`${t.id} = 1`),
    check('platform_billing_settings_state_ck', sql`left(${t.gstin}, 2) = ${t.stateCode}`),
  ],
);
export type PlatformBillingSettingsRow = typeof platformBillingSettings.$inferSelect;
