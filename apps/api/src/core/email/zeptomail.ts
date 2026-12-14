/**
 * Sends email through the ZeptoMail (Zoho) REST API with plain `fetch`: no SDK and no SMTP
 * library (docs/TECH-STACK.md). One POST per email:
 *
 *   POST {ZEPTOMAIL_API_URL}   Authorization: Zoho-enczapikey <token>
 *   { from, to: [{ email_address }], reply_to, subject, htmlbody, textbody, attachments }
 *
 * Any 2xx means ZeptoMail accepted it (201 "Email request received"). The token is never logged
 * or put into an error message.
 */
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
  apiUrl: string;
  /** The Send Mail token, with or without the `Zoho-enczapikey ` prefix ZeptoMail shows. */
  token: string;
  from: EmailAddress;
  fetch?: typeof fetch;
  timeoutMs?: number;
}

/** The Authorization header value; ZeptoMail's UI copies the token with or without its scheme. */
export function zeptoMailAuthorization(token: string): string {
  const trimmed = token.trim();
  return trimmed.startsWith(`${AUTH_SCHEME} `) ? trimmed : `${AUTH_SCHEME} ${trimmed}`;
}

function address(value: EmailAddress) {
  return value.name === undefined ? { address: value.address } : value;
}

/** The ZeptoMail request body for `message`. */
export function zeptoMailBody(from: EmailAddress, message: EmailMessage) {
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

/** ZeptoMail's `{ error: { code, message, details } }`, read defensively. */
async function providerError(response: Response): Promise<{ code: string | null; text: string }> {
  const payload: unknown = await response.json().catch(() => null);
  const error =
    typeof payload === 'object' && payload !== null && 'error' in payload ? payload.error : null;
  if (typeof error !== 'object' || error === null) {
    return { code: null, text: `HTTP ${String(response.status)}` };
  }
  const { code, message, details } = error as {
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
  return {
    code: typeof code === 'string' ? code : null,
    text: text === '' ? `HTTP ${String(response.status)}` : text,
  };
}

export function createZeptoMailSender(options: ZeptoMailOptions): EmailSender {
  const doFetch = options.fetch ?? fetch;
  const timeoutMs = options.timeoutMs ?? ZEPTOMAIL_TIMEOUT_MS;
  const authorization = zeptoMailAuthorization(options.token);

  return {
    async send(message) {
      assertSendable(message);
      let response: Response;
      try {
        response = await doFetch(options.apiUrl, {
          method: 'POST',
          headers: {
            accept: 'application/json',
            'content-type': 'application/json',
            authorization,
          },
          body: JSON.stringify(zeptoMailBody(options.from, message)),
          signal: AbortSignal.timeout(timeoutMs),
        });
      } catch (error) {
        const timedOut = error instanceof DOMException && error.name === 'TimeoutError';
        throw new EmailError(
          timedOut
            ? `ZeptoMail did not answer within ${String(timeoutMs)} ms`
            : 'ZeptoMail could not be reached',
          true,
        );
      }
      if (response.ok) return;

      const { code, text } = await providerError(response);
      // 429 (too many) and 5xx (ZeptoMail down) may pass later; other 4xx are our request's fault.
      const retryable = response.status === 429 || response.status >= 500;
      throw new EmailError(`ZeptoMail refused the email (${text})`, retryable, code);
    },
  };
}
