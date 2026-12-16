/**
 * What the app sends as email, independent of the provider. `app.email` (email.plugin.ts) is the
 * process's one `EmailSender`: SMTP through the settings saved in the Cipherverse panel
 * (settings-email-sender.ts → smtp.ts). Without saved settings every send rejects with
 * `EmailNotConfiguredError`. Tests inject a recording fake.
 */

export interface EmailAddress {
  address: string;
  name?: string;
}

export interface EmailAttachment {
  /** Shown to the recipient, e.g. `SIN-1226-0001.pdf`. */
  fileName: string;
  /** MIME type, e.g. `application/pdf`. */
  contentType: string;
  content: Buffer;
}

export interface EmailMessage {
  to: readonly EmailAddress[];
  subject: string;
  /** The HTML body. Every value put into it must be escaped (core/pdf/html.ts `html```). */
  html: string;
  /** Plain-text body for mail clients that show no HTML. */
  text?: string;
  replyTo?: EmailAddress;
  attachments?: readonly EmailAttachment[];
}

export interface EmailSender {
  /** Resolves once the provider accepted the email; rejects with an `EmailError`. */
  send(message: EmailMessage): Promise<void>;
}

/**
 * A failed send. `retryable` = trying again later may work (network, timeout, server busy or
 * down); not retryable = the request itself is wrong (bad login, refused sender, bad address,
 * email not set up), so a retry would fail the same way. `message` is safe to show to the
 * Cipherverse team: it never holds a password or a stack.
 */
export class EmailError extends Error {
  override readonly name: string = 'EmailError';

  constructor(
    message: string,
    readonly retryable: boolean,
    /** The provider's error code, when there is one (nodemailer `EAUTH`, `ETIMEDOUT`, …). */
    readonly providerCode: string | null = null,
  ) {
    super(message);
  }
}

/** No SMTP settings are saved yet: nothing can be sent until the team saves them. */
export class EmailNotConfiguredError extends EmailError {
  override readonly name = 'EmailNotConfiguredError';

  constructor() {
    super(
      'Email is not set up yet. Save the SMTP settings in the Cipherverse panel (Email settings).',
      false,
    );
  }
}

/** Refuses a message that no provider could send, before any network call. */
export function assertSendable(message: EmailMessage): void {
  if (message.to.length === 0) throw new EmailError('An email needs a recipient', false);
  if (message.subject.trim() === '') throw new EmailError('An email needs a subject', false);
  if (message.html.trim() === '') throw new EmailError('An email needs a body', false);
}
