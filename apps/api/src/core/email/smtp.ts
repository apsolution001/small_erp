/**
 * Sends email over SMTP with nodemailer (owner decision 2026-12-16: one SMTP path for Google,
 * ZeptoMail or any provider, replacing the ZeptoMail SDK). Built from ONE set of saved settings;
 * settings-email-sender.ts builds a new one whenever the settings change.
 *
 * - Security: `ssl` = TLS from the first byte (port 465); `starttls` = plain connect, then STARTTLS
 *   is REQUIRED (port 587; refused if the server does not offer it); `none` = no TLS required
 *   (nodemailer still upgrades when the server offers STARTTLS). Certificates are always checked,
 *   TLS 1.2 at least.
 * - One connection per email (no pool): the app sends little mail, and a pool would hold
 *   connections open with credentials that may have been changed in the panel.
 * - Attachments are Buffers only; nodemailer is told never to read local files or fetch URLs.
 * - Errors become `EmailError` with a message safe for the team to read (the server's reply, never
 *   the password, never a stack).
 */
import nodemailer, {
  type NodemailerError,
  type SendMailOptions,
  type SMTPTransportOptions,
} from 'nodemailer';
import {
  assertSendable,
  EmailError,
  type EmailAddress,
  type EmailMessage,
  type EmailSender,
} from './email.js';

export type SmtpSecurity = 'starttls' | 'ssl' | 'none';

/** Everything needed to send: the saved settings with the password already opened. */
export interface SmtpSettings {
  host: string;
  port: number;
  security: SmtpSecurity;
  username: string;
  password: string;
  from: EmailAddress;
}

/** The parts of a nodemailer transporter used here (tests pass a fake). */
export interface SmtpTransport {
  sendMail(options: SendMailOptions): Promise<unknown>;
  close(): void;
}

export type SmtpTransportFactory = (options: SMTPTransportOptions) => SmtpTransport;

export interface SmtpSender extends EmailSender {
  /** Releases the transporter. */
  close(): void;
}

/** Waits of one SMTP conversation; a send that takes longer in total fails as retryable. */
export const SMTP_TIMEOUTS = {
  dnsMs: 10_000,
  connectionMs: 15_000,
  greetingMs: 15_000,
  /** Silence on an open connection. */
  socketMs: 30_000,
  /** The whole send, whatever the server does. */
  totalMs: 60_000,
} as const;

/** Longest server reply kept in an error message. */
const MAX_DETAIL_LENGTH = 300;

/** nodemailer's options for `settings`. */
export function smtpTransportOptions(settings: SmtpSettings): SMTPTransportOptions {
  return {
    host: settings.host,
    port: settings.port,
    secure: settings.security === 'ssl',
    requireTLS: settings.security === 'starttls',
    auth: { user: settings.username, pass: settings.password },
    tls: { minVersion: 'TLSv1.2', servername: settings.host },
    dnsTimeout: SMTP_TIMEOUTS.dnsMs,
    connectionTimeout: SMTP_TIMEOUTS.connectionMs,
    greetingTimeout: SMTP_TIMEOUTS.greetingMs,
    socketTimeout: SMTP_TIMEOUTS.socketMs,
    disableFileAccess: true,
    disableUrlAccess: true,
    logger: false,
    debug: false,
  };
}

function mailAddress(value: EmailAddress): { name: string; address: string } | string {
  return value.name === undefined || value.name === ''
    ? value.address
    : { name: value.name, address: value.address };
}

/** nodemailer's message for `message`, sent as `from`. */
export function smtpMailOptions(from: EmailAddress, message: EmailMessage): SendMailOptions {
  return {
    from: mailAddress(from),
    to: message.to.map(mailAddress),
    ...(message.replyTo === undefined ? {} : { replyTo: mailAddress(message.replyTo) }),
    subject: message.subject,
    html: message.html,
    ...(message.text === undefined ? {} : { text: message.text }),
    ...(message.attachments === undefined || message.attachments.length === 0
      ? {}
      : {
          attachments: message.attachments.map((file) => ({
            filename: file.fileName,
            contentType: file.contentType,
            content: file.content,
          })),
        }),
  };
}

/** What went wrong, in words, per nodemailer error code. */
const REASONS: Readonly<Record<string, string>> = {
  EAUTH: 'The SMTP server refused the username or password',
  ENOAUTH: 'The SMTP username or password is missing',
  ETIMEDOUT: 'The SMTP server did not answer in time',
  EDNS: 'The SMTP server name was not found',
  ECONNECTION: 'Could not connect to the SMTP server',
  ESOCKET: 'Could not connect to the SMTP server',
  ETLS: 'The secure connection (TLS) failed: check the security setting and the port',
  EENVELOPE: 'The SMTP server refused the sender or recipient address',
  EMESSAGE: 'The SMTP server refused the email',
  EPROTOCOL: 'The SMTP server gave an unexpected answer',
};

/** Network trouble that may pass: worth trying again later. */
const TRANSIENT_CODES = new Set(['ETIMEDOUT', 'EDNS', 'ECONNECTION', 'ESOCKET']);

/** `text` on one line, without any of `secrets`, cut to a readable length. */
export function safeDetail(text: string, secrets: readonly string[]): string {
  let clean = text.replace(/\s+/g, ' ').trim();
  for (const secret of secrets) {
    if (secret.length >= 4) clean = clean.split(secret).join('[hidden]');
  }
  return clean.length > MAX_DETAIL_LENGTH ? `${clean.slice(0, MAX_DETAIL_LENGTH)}…` : clean;
}

/** Maps whatever nodemailer rejected with to an `EmailError`, never leaking `secrets`. */
export function toSmtpEmailError(error: unknown, secrets: readonly string[]): EmailError {
  if (error instanceof EmailError) return error;
  const smtp = (typeof error === 'object' && error !== null ? error : {}) as NodemailerError;
  const code = typeof smtp.code === 'string' ? smtp.code : null;
  const responseCode = typeof smtp.responseCode === 'number' ? smtp.responseCode : null;

  // An SMTP reply decides by its class (4xx may pass later, 5xx will not; nodemailer's
  // `permanent` already says so); without a reply only network trouble is worth retrying.
  const retryable =
    responseCode !== null
      ? smtp.permanent === undefined
        ? responseCode < 500
        : !smtp.permanent
      : code !== null && TRANSIENT_CODES.has(code);

  const reason = (code !== null ? REASONS[code] : undefined) ?? 'The email could not be sent';
  const raw =
    typeof smtp.response === 'string' && smtp.response !== ''
      ? smtp.response
      : error instanceof Error
        ? error.message
        : '';
  const detail = safeDetail(raw, secrets);
  return new EmailError(detail === '' ? reason : `${reason} (${detail})`, retryable, code);
}

/** Rejects with a retryable `EmailError` when `promise` has not settled after `timeoutMs`. */
function withTimeout<T>(promise: Promise<T>, timeoutMs: number): Promise<T> {
  let timer: NodeJS.Timeout | undefined;
  const timeout = new Promise<never>((_resolve, reject) => {
    timer = setTimeout(() => {
      reject(new EmailError('The SMTP server did not finish the send in time', true, 'ETIMEDOUT'));
    }, timeoutMs);
  });
  return Promise.race([promise, timeout]).finally(() => {
    clearTimeout(timer);
  });
}

const defaultTransportFactory: SmtpTransportFactory = (options) =>
  nodemailer.createTransport(options);

export function createSmtpSender(
  settings: SmtpSettings,
  options: { createTransport?: SmtpTransportFactory; totalTimeoutMs?: number } = {},
): SmtpSender {
  const transport = (options.createTransport ?? defaultTransportFactory)(
    smtpTransportOptions(settings),
  );
  const timeoutMs = options.totalTimeoutMs ?? SMTP_TIMEOUTS.totalMs;
  // AUTH PLAIN / LOGIN send the password base64-encoded: hide that form too, should a reply echo it.
  const secrets = [
    settings.password,
    Buffer.from(settings.password, 'utf8').toString('base64'),
    Buffer.from(`\0${settings.username}\0${settings.password}`, 'utf8').toString('base64'),
  ];

  return {
    async send(message) {
      assertSendable(message);
      try {
        await withTimeout(transport.sendMail(smtpMailOptions(settings.from, message)), timeoutMs);
      } catch (error) {
        throw toSmtpEmailError(error, secrets);
      }
    },
    close() {
      transport.close();
    },
  };
}
