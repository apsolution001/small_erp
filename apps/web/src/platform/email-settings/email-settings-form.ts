/**
 * The email settings form: values from the saved settings, the fixed security list, the port
 * that follows the security choice, and the texts that depend on the saved state. Pure, so it is
 * unit-tested without a browser.
 */
import {
  SMTP_DEFAULT_PORTS,
  SMTP_SECURITY_MODES,
  smtpSecuritySchema,
  type PlatformEmailSettings,
  type SmtpSecurity,
} from '@erp/shared';
import type { ServerFormErrorOptions } from '@/core/forms/server-errors';
import { recordOptions } from '@/core/forms/select-options';
import { formatDateTime } from '@/core/page/format';

/** What the form holds: text as typed (the API trims and validates), the password always empty. */
export interface EmailSettingsFormValues {
  host: string;
  port: string;
  security: SmtpSecurity;
  username: string;
  password: string;
  fromAddress: string;
  fromName: string;
}

export const EMAIL_SETTINGS_FIELDS = [
  'host',
  'port',
  'security',
  'username',
  'password',
  'fromAddress',
  'fromName',
] as const satisfies readonly (keyof EmailSettingsFormValues)[];

export const EMAIL_SETTINGS_ERRORS: ServerFormErrorOptions = { fields: EMAIL_SETTINGS_FIELDS };

export const SECURITY_OPTIONS = recordOptions(SMTP_SECURITY_MODES);

/** The saved settings as form values; the password is never known to the browser. */
export function toEmailSettingsValues(settings: PlatformEmailSettings): EmailSettingsFormValues {
  return {
    host: settings.host,
    port: String(settings.port),
    security: settings.security,
    username: settings.username,
    password: '',
    fromAddress: settings.fromAddress,
    fromName: settings.fromName,
  };
}

/**
 * The port to switch to when the security mode changes: that mode's usual port, but only while the
 * current port is empty or one of the usual ports (a custom port the user typed is kept). `null` =
 * leave the port alone.
 */
export function portForSecurity(currentPort: string, security: string): string | null {
  const mode = smtpSecuritySchema.safeParse(security);
  if (!mode.success) return null;
  const usual = Object.values(SMTP_DEFAULT_PORTS).map(String);
  const typed = currentPort.trim();
  if (typed !== '' && !usual.includes(typed)) return null;
  const next = String(SMTP_DEFAULT_PORTS[mode.data]);
  return next === typed ? null : next;
}

/** Under the password field. */
export function passwordDescription(settings: PlatformEmailSettings): string {
  if (settings.passwordNeedsReentry)
    return 'Enter the password again: the saved one cannot be read.';
  if (settings.passwordSet) return 'Saved ✓ — leave empty to keep';
  return 'For Google: an App Password. For ZeptoMail: the SMTP token.';
}

/** Under the card title: who saved last and when, or that nothing is saved yet. */
export function lastSavedText(settings: PlatformEmailSettings): string {
  if (!settings.configured || settings.updatedAt === null) {
    return 'Not set up yet: no email is sent until these settings are saved.';
  }
  const when = formatDateTime(settings.updatedAt);
  return settings.updatedByName === null
    ? `Last saved on ${when}.`
    : `Last saved by ${settings.updatedByName} on ${when}.`;
}
