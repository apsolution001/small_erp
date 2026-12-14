/**
 * What the app sends as email, independent of the provider. `app.email` (email.plugin.ts) is the
 * process's one `EmailSender`: ZeptoMail when configured (zeptomail.ts), else a sender that only
 * logs that the email was skipped. Tests inject a recording fake.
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
 * A failed send. `retryable` = trying again later may work (network, timeout, provider busy or
 * down); not retryable = the request itself is wrong (bad token, unverified sender, bad address),
 * so a retry would fail the same way.
 */
export class EmailError extends Error {
  override readonly name = 'EmailError';

  constructor(
    message: string,
    readonly retryable: boolean,
    /** The provider's error code, when it sent one (e.g. ZeptoMail `TM_3201`). */
    readonly providerCode: string | null = null,
  ) {
    super(message);
  }
}

/** Refuses a message that no provider could send, before any network call. */
export function assertSendable(message: EmailMessage): void {
  if (message.to.length === 0) throw new EmailError('An email needs a recipient', false);
  if (message.subject.trim() === '') throw new EmailError('An email needs a subject', false);
  if (message.html.trim() === '') throw new EmailError('An email needs a body', false);
}
