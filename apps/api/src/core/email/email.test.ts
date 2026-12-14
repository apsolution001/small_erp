/**
 * Email: what the ZeptoMail SDK is asked to send (body, attachments), the URL and auth header the
 * real SDK client builds, the mapping of the SDK's errors (retryable or not, provider code, token
 * never in a message), the timeout, the config rules and the sender `app.email` gets with and
 * without a token. No network: sends go to a recording fake client.
 */
import { describe, expect, it } from 'vitest';
import {
  ApiError,
  NetworkError,
  SendMailClient,
  TimeoutError,
  ValidationError,
} from './zeptomail-sdk.js';
import { ConfigError, loadConfig } from '../config/env.js';
import { buildTestApp, createLogCollector, TEST_ENV } from '../testing.js';
import { EmailError, type EmailMessage, type EmailSender } from './email.js';
import {
  createZeptoMailSender,
  zeptoMailAuthorization,
  type ZeptoMailClient,
} from './zeptomail.js';

const TOKEN = 'wSsVR61-secret-token';
const FROM = { address: 'noreply@erp.example.com', name: 'Small ERP' };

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

/** A fake SDK client: records each `sendMail` body and answers with `answer()`. */
function fakeClient(answer: () => Promise<unknown> = () => Promise.resolve({ data: [] })) {
  const sent: unknown[] = [];
  const client: ZeptoMailClient = {
    sendMail: (options) => {
      sent.push(options);
      return answer();
    },
  };
  return { sent, client };
}

function sender(client: ZeptoMailClient, timeoutMs?: number): EmailSender {
  return createZeptoMailSender({
    url: 'api.zeptomail.in/',
    token: TOKEN,
    from: FROM,
    client,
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
  it('passes the SDK the mapped body, with attachments in base64', async () => {
    const { sent, client } = fakeClient();
    await sender(client).send(MESSAGE);
    expect(sent).toEqual([
      {
        from: FROM,
        to: [{ email_address: { address: 'buyer@example.com', name: 'Asha Shah' } }],
        reply_to: [{ address: 'accounts@example.com', name: 'accounts@example.com' }],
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
      },
    ]);
  });

  it('leaves out reply_to, textbody and attachments when the message has none', async () => {
    const { sent, client } = fakeClient();
    await sender(client).send({
      to: [{ address: 'a@example.com' }],
      subject: 'Hi',
      html: '<p>Hi</p>',
    });
    expect(sent).toEqual([
      {
        from: FROM,
        to: [{ email_address: { address: 'a@example.com', name: 'a@example.com' } }],
        subject: 'Hi',
        htmlbody: '<p>Hi</p>',
      },
    ]);
  });

  it('the real SDK client posts to {url}v1.1/email with the Zoho-enczapikey header', () => {
    const client = new SendMailClient({
      url: 'cpaas.zoho.com/',
      token: zeptoMailAuthorization(TOKEN),
    });
    expect(client.getUrl('v1.1/email')).toBe('https://cpaas.zoho.com/v1.1/email');
    expect(client.getHeader()).toMatchObject({ Authorization: `Zoho-enczapikey ${TOKEN}` });
  });

  it('accepts the token with or without the Zoho-enczapikey prefix', () => {
    expect(zeptoMailAuthorization(' abc ')).toBe('Zoho-enczapikey abc');
    expect(zeptoMailAuthorization('Zoho-enczapikey abc')).toBe('Zoho-enczapikey abc');
  });

  it('an API 4xx is not retryable and carries the provider code and message, never the token', async () => {
    const { client } = fakeClient(() =>
      Promise.reject(
        new ApiError('Invalid API Token found', 401, {
          error: {
            code: 'TM_3201',
            message: 'Invalid API Token found',
            details: [{ code: 'SERR_157', message: 'Invalid API Token found' }],
          },
        }),
      ),
    );
    const error = await failure(sender(client).send(MESSAGE));
    expect(error.retryable).toBe(false);
    expect(error.providerCode).toBe('TM_3201');
    expect(error.message).toContain('Invalid API Token found');
    expect(error.message).not.toContain(TOKEN);
  });

  it.each([429, 500, 503])('an API HTTP %i is retryable', async (status) => {
    const { client } = fakeClient(() => Promise.reject(new ApiError('busy', status, 'busy')));
    const error = await failure(sender(client).send(MESSAGE));
    expect(error.retryable).toBe(true);
    expect(error.message).toContain(`HTTP ${String(status)}`);
  });

  it('network and SDK timeout errors are retryable; an SDK validation error is not', async () => {
    const network = fakeClient(() =>
      Promise.reject(new NetworkError('socket hang up', new Error('x'))),
    );
    expect(await failure(sender(network.client).send(MESSAGE))).toMatchObject({
      retryable: true,
      message: 'ZeptoMail could not be reached',
    });
    const timeout = fakeClient(() => Promise.reject(new TimeoutError('timed out')));
    expect(await failure(sender(timeout.client).send(MESSAGE))).toMatchObject({
      retryable: true,
    });
    const invalid = fakeClient(() =>
      Promise.reject(new ValidationError('Provide a valid URL or a domain.')),
    );
    expect(await failure(sender(invalid.client).send(MESSAGE))).toMatchObject({
      retryable: false,
      message: 'ZeptoMail refused the email (Provide a valid URL or a domain.)',
    });
  });

  it('gives up as retryable when the SDK does not answer in time', async () => {
    const { client } = fakeClient(() => new Promise<never>(() => undefined));
    const error = await failure(sender(client, 20).send(MESSAGE));
    expect(error).toMatchObject({
      retryable: true,
      message: 'ZeptoMail did not answer within 20 ms',
    });
  });

  it.each([
    ['no recipient', { ...MESSAGE, to: [] }],
    ['a blank subject', { ...MESSAGE, subject: ' ' }],
    ['an empty body', { ...MESSAGE, html: '' }],
  ])('refuses %s without calling the SDK', async (_label, message) => {
    const { sent, client } = fakeClient();
    const error = await failure(sender(client).send(message));
    expect(error.retryable).toBe(false);
    expect(sent).toHaveLength(0);
  });
});

describe('email config', () => {
  it('defaults to no token, no URL and the Small ERP sender name', () => {
    expect(loadConfig({ ...TEST_ENV })).toMatchObject({
      ZEPTOMAIL_TOKEN: '',
      ZEPTOMAIL_URL: '',
      MAIL_FROM_ADDRESS: '',
      MAIL_FROM_NAME: 'Small ERP',
    });
  });

  it('a token needs the URL and a sender address', () => {
    expect(() => loadConfig({ ...TEST_ENV, ZEPTOMAIL_TOKEN: TOKEN })).toThrow(
      /ZEPTOMAIL_URL: is required when ZEPTOMAIL_TOKEN is set[\s\S]*MAIL_FROM_ADDRESS: is required/,
    );
    const config = loadConfig({
      ...TEST_ENV,
      ZEPTOMAIL_TOKEN: TOKEN,
      ZEPTOMAIL_URL: 'cpaas.zoho.com',
      MAIL_FROM_ADDRESS: 'noreply@erp.example.com',
    });
    // The SDK appends `v1.1/email`, so the trailing slash is added.
    expect(config.ZEPTOMAIL_URL).toBe('cpaas.zoho.com/');
  });

  it.each([
    ['MAIL_FROM_ADDRESS', 'not-an-email'],
    ['ZEPTOMAIL_URL', 'http://api.zeptomail.in/'],
    ['ZEPTOMAIL_URL', 'not a host'],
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
