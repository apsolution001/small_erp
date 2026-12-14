/**
 * Sends email through ZeptoMail (Zoho) with its official SDK, `zeptomail` (`SendMailClient`),
 * as the owner asked (docs/TECH-STACK.md). The SDK posts to `{ZEPTOMAIL_URL}v1.1/email` with
 * `Authorization: Zoho-enczapikey <token>` and the body
 *
 *   { from, to: [{ email_address }], reply_to, subject, htmlbody, textbody, attachments }
 *
 * and rejects with its own errors (ApiError with the HTTP status and ZeptoMail's body,
 * TimeoutError, NetworkError, ValidationError), mapped here to `EmailError`. The SDK sets no
 * request timeout, so `send` gives up after ZEPTOMAIL_TIMEOUT_MS. The token is never logged or
 * put into an error message.
 */
import {
  ApiError,
  NetworkError,
  SendMailClient,
  TimeoutError,
  type ZeptoMailClient,
  type ZeptoMailSendOptions,
} from './zeptomail-sdk.js';
export type { ZeptoMailClient } from './zeptomail-sdk.js';
import {
  assertSendable,
  EmailError,
  type EmailAddress,
  type EmailMessage,
  type EmailSender,
} from './email.js';

/** A send that takes longer than this fails as retryable. */
export const ZEPTOMAIL_TIMEOUT_MS = 15_000;

const AUTH_SCHEME = 'Zoho-enczapikey';

export interface ZeptoMailOptions {
  /** `ZEPTOMAIL_URL`, e.g. `api.zeptomail.in/` (the SDK adds https:// and `v1.1/email`). */
  url: string;
  /** The Send Mail token, with or without the `Zoho-enczapikey ` prefix ZeptoMail shows. */
  token: string;
  from: EmailAddress;
  /** Defaults to the SDK's `SendMailClient`. */
  client?: ZeptoMailClient;
  timeoutMs?: number;
}

/** The token as the SDK must send it: the SDK uses it as the whole Authorization header. */
export function zeptoMailAuthorization(token: string): string {
  const trimmed = token.trim();
  return trimmed.startsWith(`${AUTH_SCHEME} `) ? trimmed : `${AUTH_SCHEME} ${trimmed}`;
}

/** The SDK requires a display name; without one the address is shown. */
function address(value: EmailAddress): { address: string; name: string } {
  return { address: value.address, name: value.name ?? value.address };
}

/** The SDK's `sendMail` options for `message`. */
export function zeptoMailBody(from: EmailAddress, message: EmailMessage): ZeptoMailSendOptions {
  return {
    from: address(from),
    to: message.to.map((to) => ({ email_address: address(to) })),
    ...(message.replyTo === undefined ? {} : { reply_to: [address(message.replyTo)] }),
    subject: message.subject,
    htmlbody: message.html,
    ...(message.text === undefined ? {} : { textbody: message.text }),
    ...(message.attachments === undefined || message.attachments.length === 0
      ? {}
      : {
          attachments: message.attachments.map((file) => ({
            name: file.fileName,
            mime_type: file.contentType,
            content: file.content.toString('base64'),
          })),
        }),
  };
}

/** ZeptoMail's `{ error: { code, message, details } }` from an SDK ApiError, read defensively. */
function providerError(error: InstanceType<typeof ApiError>): {
  code: string | null;
  text: string;
} {
  const body: unknown = error.data;
  const inner = typeof body === 'object' && body !== null && 'error' in body ? body.error : null;
  const fallback = `HTTP ${String(error.statusCode)}`;
  if (typeof inner !== 'object' || inner === null) return { code: null, text: fallback };
  const { code, message, details } = inner as {
    code?: unknown;
    message?: unknown;
    details?: unknown;
  };
  const detail = Array.isArray(details)
    ? details
        .map((item: unknown) =>
          typeof item === 'object' && item !== null && 'message' in item
            ? String(item.message)
            : '',
        )
        .filter((text) => text !== '')
        .join('; ')
    : '';
  const text = [typeof message === 'string' ? message : null, detail || null]
    .filter((part) => part !== null)
    .join(': ');
  return { code: typeof code === 'string' ? code : null, text: text === '' ? fallback : text };
}

/** Maps whatever the SDK rejected with to an `EmailError`. */
function toEmailError(error: unknown): EmailError {
  if (error instanceof EmailError) return error;
  if (error instanceof ApiError) {
    const { code, text } = providerError(error);
    // 429 (too many) and 5xx (ZeptoMail down) may pass later; other 4xx are our request's fault.
    const retryable = error.statusCode === 429 || error.statusCode >= 500;
    return new EmailError(`ZeptoMail refused the email (${text})`, retryable, code);
  }
  if (error instanceof TimeoutError) return new EmailError('ZeptoMail timed out', true);
  if (error instanceof NetworkError) return new EmailError('ZeptoMail could not be reached', true);
  // The SDK's ValidationError (missing token, URL, to, from or subject) or anything unexpected.
  const reason = error instanceof Error ? error.message : 'unknown error';
  return new EmailError(`ZeptoMail refused the email (${reason})`, false);
}

/** Rejects with a retryable `EmailError` when `promise` has not settled after `timeoutMs`. */
function withTimeout<T>(promise: Promise<T>, timeoutMs: number): Promise<T> {
  let timer: NodeJS.Timeout | undefined;
  const timeout = new Promise<never>((_resolve, reject) => {
    timer = setTimeout(() => {
      reject(new EmailError(`ZeptoMail did not answer within ${String(timeoutMs)} ms`, true));
    }, timeoutMs);
  });
  return Promise.race([promise, timeout]).finally(() => {
    clearTimeout(timer);
  });
}

export function createZeptoMailSender(options: ZeptoMailOptions): EmailSender {
  const timeoutMs = options.timeoutMs ?? ZEPTOMAIL_TIMEOUT_MS;
  const client =
    options.client ??
    new SendMailClient({ url: options.url, token: zeptoMailAuthorization(options.token) });

  return {
    async send(message) {
      assertSendable(message);
      try {
        await withTimeout(client.sendMail(zeptoMailBody(options.from, message)), timeoutMs);
      } catch (error) {
        throw toEmailError(error);
      }
    },
  };
}
