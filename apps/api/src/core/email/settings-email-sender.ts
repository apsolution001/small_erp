/**
 * The `EmailSender` behind `app.email`: sends through the SMTP settings saved in the Cipherverse
 * panel (`platform_email_settings`), so changing them needs no restart.
 *
 * Before every send it reads the one settings row (a primary-key read, small next to an SMTP
 * conversation) and compares it with the row its transporter was built from; any change (another
 * team member, another API process) builds a new transporter with the newly opened password. The
 * read per send is deliberate: an in-memory "settings changed" signal would miss changes saved
 * through another process.
 *
 * - No row: rejects with `EmailNotConfiguredError` (logged as a warning); the app keeps working.
 * - A password that cannot be opened (SETTINGS_ENCRYPTION_KEY changed): rejects, not retryable,
 *   asking for the password to be saved again (logged as an error).
 * - Logs name the subject and recipient count, never addresses, bodies or secrets.
 */
import type { FastifyBaseLogger } from 'fastify';
import type { PlatformEmailSettingsRow } from '../../db/schema/platform-settings.js';
import { SecretBoxError, type SecretBox } from '../crypto/secret-box.js';
import {
  assertSendable,
  EmailError,
  EmailNotConfiguredError,
  type EmailMessage,
  type EmailSender,
} from './email.js';
import {
  createSmtpSender,
  type SmtpSender,
  type SmtpSettings,
  type SmtpTransportFactory,
} from './smtp.js';

/** What the sealed SMTP password is bound to (additional authenticated data of the seal). */
export const SMTP_PASSWORD_CONTEXT = 'platform_email_settings.password';

export const PASSWORD_UNREADABLE_MESSAGE =
  'The saved SMTP password cannot be read with the server key. Save the password again in Email settings.';

export interface SettingsEmailSenderOptions {
  /** Reads the saved row; `undefined` = no settings saved (or no database). */
  loadSettings: () => Promise<PlatformEmailSettingsRow | undefined>;
  secrets: SecretBox;
  log: FastifyBaseLogger;
  /** Tests: a fake nodemailer transport. */
  createTransport?: SmtpTransportFactory;
}

export interface SettingsEmailSender extends EmailSender {
  /** Releases the current transporter (app shutdown). */
  close(): void;
}

/** The values a transporter is built from; equal text = nothing to rebuild. */
function fingerprint(row: PlatformEmailSettingsRow): string {
  return JSON.stringify([
    row.host,
    row.port,
    row.security,
    row.username,
    row.passwordSealed,
    row.fromAddress,
    row.fromName,
  ]);
}

/** The row's settings with the password opened; throws `SecretBoxError` if it cannot be. */
export function openSmtpSettings(row: PlatformEmailSettingsRow, secrets: SecretBox): SmtpSettings {
  return {
    host: row.host,
    port: row.port,
    security: row.security,
    username: row.username,
    password: secrets.open(row.passwordSealed, SMTP_PASSWORD_CONTEXT),
    from: { address: row.fromAddress, name: row.fromName },
  };
}

export function createSettingsEmailSender(
  options: SettingsEmailSenderOptions,
): SettingsEmailSender {
  const { log } = options;
  let current: { fingerprint: string; sender: SmtpSender } | null = null;

  function logged(message: EmailMessage, error: EmailError): EmailError {
    log.warn(
      {
        subject: message.subject,
        recipients: message.to.length,
        code: error.providerCode,
        retryable: error.retryable,
      },
      `email not sent: ${error.message}`,
    );
    return error;
  }

  /** The sender for `row`, built again only when the row changed. */
  function senderFor(row: PlatformEmailSettingsRow): SmtpSender {
    const print = fingerprint(row);
    if (current?.fingerprint === print) return current.sender;
    let settings: SmtpSettings;
    try {
      settings = openSmtpSettings(row, options.secrets);
    } catch (error) {
      if (!(error instanceof SecretBoxError)) throw error;
      log.error('email settings: the saved SMTP password cannot be opened with the current key');
      throw new EmailError(PASSWORD_UNREADABLE_MESSAGE, false);
    }
    current?.sender.close();
    const built = createSmtpSender(
      settings,
      options.createTransport === undefined ? {} : { createTransport: options.createTransport },
    );
    current = { fingerprint: print, sender: built };
    return built;
  }

  return {
    async send(message) {
      assertSendable(message);
      let row: PlatformEmailSettingsRow | undefined;
      try {
        row = await options.loadSettings();
      } catch (error) {
        log.error({ err: error }, 'email settings could not be read');
        throw logged(message, new EmailError('The email settings could not be read', true));
      }
      if (row === undefined) throw logged(message, new EmailNotConfiguredError());

      try {
        await senderFor(row).send(message);
      } catch (error) {
        if (error instanceof EmailError) throw logged(message, error);
        throw error;
      }
      log.info({ subject: message.subject, recipients: message.to.length }, 'email sent');
    },
    close() {
      current?.sender.close();
      current = null;
    },
  };
}
