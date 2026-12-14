/**
 * Email: the ZeptoMail request (URL, auth header, body, attachments), its error mapping
 * (retryable or not, provider code, token never in a message), the config rules and the sender
 * `app.email` gets with and without a token. No network: `fetch` is a recording fake.
 */
import { describe, expect, it } from 'vitest';
import { ConfigError, loadConfig } from '../config/env.js';
import { buildTestApp, createLogCollector, TEST_ENV } from '../testing.js';
import { EmailError, type EmailMessage, type EmailSender } from './email.js';
import { createZeptoMailSender, zeptoMailAuthorization } from './zeptomail.js';

const API_URL = 'https://api.zeptomail.in/v1.1/email';
const TOKEN = 'wSsVR61-secret-token';

const MESSAGE: EmailMessage = {
  to: [{ address: 'buyer@example.com', name: 'Asha Shah' }],
  subject: 'Invoice SIN-1226-0001',
  html: '<p>Please find the invoice attached.</p>',
  text: 'Please find the invoice attached.',
  replyTo: { address: 'accounts@example.com' },
  attachments: [
    { fileName: 'SIN-1226-0001.pdf', contentType: 'application/pdf', content: Buffer.from('%PDF') },
  ],
};

interface Call {
  url: string;
  init: RequestInit;
}

function fakeFetch(answer: () => Response | Promise<Response>) {
  const calls: Call[] = [];
  const doFetch = ((url: string, init?: RequestInit) => {
    calls.push({ url, init: init ?? {} });
    return Promise.resolve(answer());
  }) as typeof fetch;
  return { calls, doFetch };
}

function json(status: number, body: unknown): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json' },
  });
}

function sender(doFetch: typeof fetch, timeoutMs?: number): EmailSender {
  return createZeptoMailSender({
    apiUrl: API_URL,
    token: TOKEN,
    from: { address: 'noreply@erp.example.com', name: 'Small ERP' },
    fetch: doFetch,
    ...(timeoutMs === undefined ? {} : { timeoutMs }),
  });
}

async function failure(promise: Promise<void>): Promise<EmailError> {
  const error: unknown = await promise.then(
    () => null,
    (caught: unknown) => caught,
  );
  if (!(error instanceof EmailError)) throw new Error('Expected an EmailError');
  return error;
}

describe('ZeptoMail sender', () => {
  it('posts one JSON request with the token header and the mapped body', async () => {
    const { calls, doFetch } = fakeFetch(() =>
      json(201, { data: [{ code: 'EM_104', message: 'Email request received' }] }),
    );
    await sender(doFetch).send(MESSAGE);

    expect(calls).toHaveLength(1);
    const [call] = calls;
    expect(call?.url).toBe(API_URL);
    expect(call?.init.method).toBe('POST');
    expect(call?.init.headers).toMatchObject({
      authorization: `Zoho-enczapikey ${TOKEN}`,
      'content-type': 'application/json',
    });
    expect(JSON.parse(call?.init.body as string)).toEqual({
      from: { address: 'noreply@erp.example.com', name: 'Small ERP' },
      to: [{ email_address: { address: 'buyer@example.com', name: 'Asha Shah' } }],
      reply_to: [{ address: 'accounts@example.com' }],
      subject: 'Invoice SIN-1226-0001',
      htmlbody: '<p>Please find the invoice attached.</p>',
      textbody: 'Please find the invoice attached.',
      attachments: [
        {
          name: 'SIN-1226-0001.pdf',
          mime_type: 'application/pdf',
          content: Buffer.from('%PDF').toString('base64'),
        },
      ],
    });
  });

  it('leaves out reply_to, textbody and attachments when the message has none', async () => {
    const { calls, doFetch } = fakeFetch(() => json(201, {}));
    await sender(doFetch).send({
      to: [{ address: 'a@example.com' }],
      subject: 'Hi',
      html: '<p>Hi</p>',
    });
    expect(JSON.parse(calls[0]?.init.body as string)).toEqual({
      from: { address: 'noreply@erp.example.com', name: 'Small ERP' },
      to: [{ email_address: { address: 'a@example.com' } }],
      subject: 'Hi',
      htmlbody: '<p>Hi</p>',
    });
  });

  it('accepts the token with or without the Zoho-enczapikey prefix', () => {
    expect(zeptoMailAuthorization(' abc ')).toBe('Zoho-enczapikey abc');
    expect(zeptoMailAuthorization('Zoho-enczapikey abc')).toBe('Zoho-enczapikey abc');
  });

  it('a 4xx is not retryable and carries the provider code and message, never the token', async () => {
    const { doFetch } = fakeFetch(() =>
      json(401, {
        error: {
          code: 'TM_3201',
          message: 'Invalid API Token found',
          details: [{ code: 'SERR_157', message: 'Invalid API Token found' }],
        },
      }),
    );
    const error = await failure(sender(doFetch).send(MESSAGE));
    expect(error.retryable).toBe(false);
    expect(error.providerCode).toBe('TM_3201');
    expect(error.message).toContain('Invalid API Token found');
    expect(error.message).not.toContain(TOKEN);
  });

  it.each([429, 500, 503])('HTTP %i is retryable', async (status) => {
    const { doFetch } = fakeFetch(() => new Response('busy', { status }));
    const error = await failure(sender(doFetch).send(MESSAGE));
    expect(error.retryable).toBe(true);
    expect(error.message).toContain(`HTTP ${String(status)}`);
  });

  it('a network failure is retryable', async () => {
    const doFetch = (() => Promise.reject(new TypeError('fetch failed'))) as typeof fetch;
    const error = await failure(sender(doFetch).send(MESSAGE));
    expect(error).toMatchObject({ retryable: true, message: 'ZeptoMail could not be reached' });
  });

  it('a send slower than the timeout is aborted and retryable', async () => {
    const doFetch = ((_url: string | URL | Request, init?: RequestInit) =>
      new Promise<Response>((_resolve, reject) => {
        init?.signal?.addEventListener('abort', () => {
          reject(init.signal?.reason as Error);
        });
      })) as typeof fetch;
    const error = await failure(sender(doFetch, 20).send(MESSAGE));
    expect(error).toMatchObject({
      retryable: true,
      message: 'ZeptoMail did not answer within 20 ms',
    });
  });

  it.each([
    ['no recipient', { ...MESSAGE, to: [] }],
    ['a blank subject', { ...MESSAGE, subject: ' ' }],
    ['an empty body', { ...MESSAGE, html: '' }],
  ])('refuses %s without calling ZeptoMail', async (_label, message) => {
    const { calls, doFetch } = fakeFetch(() => json(201, {}));
    const error = await failure(sender(doFetch).send(message));
    expect(error.retryable).toBe(false);
    expect(calls).toHaveLength(0);
  });
});

describe('email config', () => {
  it('defaults to no token, the India endpoint and the Small ERP sender name', () => {
    const config = loadConfig({ ...TEST_ENV });
    expect(config).toMatchObject({
      ZEPTOMAIL_TOKEN: '',
      ZEPTOMAIL_API_URL: API_URL,
      MAIL_FROM_ADDRESS: '',
      MAIL_FROM_NAME: 'Small ERP',
    });
  });

  it('a token needs a sender address', () => {
    expect(() => loadConfig({ ...TEST_ENV, ZEPTOMAIL_TOKEN: TOKEN })).toThrow(
      /MAIL_FROM_ADDRESS: is required when ZEPTOMAIL_TOKEN is set/,
    );
    expect(
      loadConfig({
        ...TEST_ENV,
        ZEPTOMAIL_TOKEN: TOKEN,
        MAIL_FROM_ADDRESS: 'noreply@erp.example.com',
      }).MAIL_FROM_ADDRESS,
    ).toBe('noreply@erp.example.com');
  });

  it.each([
    ['MAIL_FROM_ADDRESS', 'not-an-email'],
    ['ZEPTOMAIL_API_URL', 'http://api.zeptomail.in/v1.1/email'],
  ])('rejects %s=%j', (key, value) => {
    expect(() => loadConfig({ ...TEST_ENV, [key]: value })).toThrow(ConfigError);
  });
});

describe('app.email', () => {
  it('without a token, logs the email as skipped (subject and count only) and sends nothing', async () => {
    const logs = createLogCollector();
    const app = await buildTestApp({
      env: { LOG_LEVEL: 'info' },
      deps: { logStream: logs.stream },
    });
    try {
      await app.email.send(MESSAGE);
      const line = logs.lines.find(
        (entry) => entry.msg === 'email not sent: ZEPTOMAIL_TOKEN is not set',
      );
      expect(line).toMatchObject({ subject: MESSAGE.subject, recipients: 1 });
      expect(JSON.stringify(logs.lines)).not.toContain('buyer@example.com');
    } finally {
      await app.close();
    }
  });

  it('uses an injected sender as is', async () => {
    const sent: EmailMessage[] = [];
    const app = await buildTestApp({
      deps: {
        email: {
          send: (message) => {
            sent.push(message);
            return Promise.resolve();
          },
        },
      },
    });
    try {
      await app.email.send(MESSAGE);
      expect(sent).toEqual([MESSAGE]);
    } finally {
      await app.close();
    }
  });
});
