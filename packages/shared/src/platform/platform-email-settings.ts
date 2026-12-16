/**
 * Master admin: the app's outgoing email (SMTP) settings (owner decisions 2026-12-16). ONE
 * platform-level SMTP account for the whole app, any provider (Google, ZeptoMail, …). Routes,
 * under `/api`, every one `config.access: 'platform'`:
 *
 *   GET  /platform/email-settings        → PlatformEmailSettings (never the password)
 *   PUT  /platform/email-settings        PlatformEmailSettingsInput → PlatformEmailSettings
 *   POST /platform/email-settings/test   PlatformEmailTestInput → PlatformEmailTestResult
 *
 * Rules:
 * - The password is write-only: answers carry only `passwordSet`. Saving with an empty password
 *   keeps the saved one; the first save needs a password.
 * - The test email goes through the SAVED settings (the same path every email takes), so save
 *   first, then test. A refused send is an answer (`ok: false` + the server's message), not an
 *   API error.
 */
import { z } from 'zod';
import { PLATFORM_BASE_PATH } from './platform-auth.js';

export const PLATFORM_EMAIL_SETTINGS_ROUTES = {
  settings: `${PLATFORM_BASE_PATH}/email-settings`,
  test: `${PLATFORM_BASE_PATH}/email-settings/test`,
} as const;

/** How the SMTP connection is secured (fixed list, labels for the dropdown). */
export const SMTP_SECURITY_MODES = {
  starttls: 'STARTTLS (usually port 587)',
  ssl: 'SSL/TLS (usually port 465)',
  none: 'None (no encryption required)',
} as const;
export const smtpSecuritySchema = z.enum(['starttls', 'ssl', 'none']);
export type SmtpSecurity = z.infer<typeof smtpSecuritySchema>;

/** The port each security mode normally uses. */
export const SMTP_DEFAULT_PORTS: Readonly<Record<SmtpSecurity, number>> = {
  starttls: 587,
  ssl: 465,
  none: 25,
};

/** No line breaks or other control characters: these values end up in SMTP commands / headers. */
const NO_CONTROL_CHARACTERS = /^[^\p{Cc}]*$/u;

/** A host name (`smtp.gmail.com`) or an IPv4 address; no scheme, port or path. */
const HOST_PATTERN =
  /^(?=.{1,253}$)(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?)(?:\.[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?)*$/;

export const smtpHostSchema = z
  .string()
  .trim()
  .toLowerCase()
  .pipe(
    z
      .string()
      .min(1, 'Enter the SMTP server, e.g. smtp.gmail.com.')
      .regex(
        HOST_PATTERN,
        'Enter only the server name, e.g. smtp.gmail.com (no https:// or port).',
      ),
  );

/** A port typed in a form (text) or sent as a number. */
export const smtpPortSchema = z
  .union([
    z.number(),
    z
      .string()
      .trim()
      .regex(/^\d{1,5}$/, 'Enter a port between 1 and 65535.')
      .transform(Number),
  ])
  .pipe(
    z
      .number()
      .int('Enter a port between 1 and 65535.')
      .min(1, 'Enter a port between 1 and 65535.')
      .max(65_535, 'Enter a port between 1 and 65535.'),
  );

const emailAddressSchema = z
  .string()
  .trim()
  .toLowerCase()
  .pipe(z.email('Enter a valid email address.').max(254, 'Email address is too long.'));

export const platformEmailSettingsInputSchema = z.object({
  host: smtpHostSchema,
  port: smtpPortSchema,
  security: smtpSecuritySchema,
  username: z
    .string()
    .trim()
    .min(1, 'Enter the SMTP username.')
    .max(254, 'Username is too long.')
    .regex(NO_CONTROL_CHARACTERS, 'Remove line breaks and tabs from the username.'),
  /**
   * The SMTP password or token, exactly as typed (never trimmed: it is a secret). Empty or left
   * out = keep the saved one.
   */
  password: z
    .string()
    .max(500, 'Password is too long.')
    .regex(/^[^\0\r\n]*$/, 'Remove line breaks from the password.')
    .default(''),
  fromAddress: emailAddressSchema,
  fromName: z
    .string()
    .trim()
    .min(1, 'Enter the sender name.')
    .max(100, 'Use at most 100 characters.')
    .regex(NO_CONTROL_CHARACTERS, 'Remove line breaks and tabs from the sender name.'),
});
export type PlatformEmailSettingsInput = z.input<typeof platformEmailSettingsInputSchema>;
export type PlatformEmailSettingsValues = z.output<typeof platformEmailSettingsInputSchema>;

/**
 * The saved settings. `configured: false` = nothing saved yet (email is not sent); the other
 * fields then hold the form's starting values.
 */
export const platformEmailSettingsSchema = z.object({
  configured: z.boolean(),
  host: z.string(),
  port: z.number().int(),
  security: smtpSecuritySchema,
  username: z.string(),
  fromAddress: z.string(),
  fromName: z.string(),
  /** A password is saved (it is never sent back). */
  passwordSet: z.boolean(),
  /**
   * The saved password cannot be read with the server's current key (SETTINGS_ENCRYPTION_KEY was
   * changed): email fails until the password is saved again.
   */
  passwordNeedsReentry: z.boolean(),
  updatedAt: z.iso.datetime({ offset: true }).nullable(),
  /** Name of the team member who saved last. */
  updatedByName: z.string().nullable(),
});
export type PlatformEmailSettings = z.infer<typeof platformEmailSettingsSchema>;

export const platformEmailTestInputSchema = z.object({ to: emailAddressSchema });
export type PlatformEmailTestInput = z.input<typeof platformEmailTestInputSchema>;

/** Outcome of a test email: sent, or the reason the server (or the setup) refused it. */
export const platformEmailTestResultSchema = z.object({
  ok: z.boolean(),
  message: z.string(),
});
export type PlatformEmailTestResult = z.infer<typeof platformEmailTestResultSchema>;
