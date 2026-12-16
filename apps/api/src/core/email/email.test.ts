/**
 * Email over SMTP: the nodemailer options per security mode, what nodemailer is asked to send,
 * the mapping of its errors (retryable or not, code, password never in a message), the overall
 * timeout, the settings-driven sender (not configured, built once, rebuilt when the settings
 * change, unreadable password), the SETTINGS_ENCRYPTION_KEY config rule and what `app.email` is
 * with and without an injected sender. No network: sends go to a recording fake transport.
 */
import { randomBytes } from 'node:crypto';
import type { FastifyBaseLogger } from 'fastify';
import type { SendMailOptions } from 'nodemailer';
import { describe, expect, it } from 'vitest';
import { ConfigError, loadConfig } from '../config/env.js';
import { createSecretBox } from '../crypto/secret-box.js';
import { buildTestApp, TEST_ENV } from '../testing.js';
import type { PlatformEmailSettingsRow } from '../../db/schema/platform-settings.js';
import { EmailError, EmailNotConfiguredError, type EmailMessage } from './email.js';
import {
  createSettingsEmailSender,
  PASSWORD_UNREADABLE_MESSAGE,
  SMTP_PASSWORD_CONTEXT,
} from './settings-email-sender.js';
import {
  createSmtpSender,
  smtpMailOptions,
  smtpTransportOptions,
  toSmtpEmailError,
  type SmtpSettings,
  type SmtpTransport,
  type SmtpTransportFactory,
} from './smtp.js';

const PASSWORD = 'abcd-efgh-ijkl-mnop';
const SETTINGS: SmtpSettings = {
  host: 'smtp.gmail.com',
  port: 587,
  security: 'starttls',
  username: 'noreply@erp.example.com',
  password: PASSWORD,
  from: { address: 'noreply@erp.example.com', name: 'Small ERP' },
};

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

/** A fake nodemailer: records the options of each transport it builds and each email sent. */
function fakeNodemailer(answer: () => Promise<unknown> = () => Promise.resolve({})) {
  const built: { options: unknown; sent: SendMailOptions[]; closed: boolean }[] = [];
  const createTransport: SmtpTransportFactory = (options) => {
    const entry = { options, sent: [] as SendMailOptions[], closed: false };
    built.push(entry);
    const transport: SmtpTransport = {
      sendMail: (mail) => {
        entry.sent.push(mail);
        return answer();
      },
      close: () => {
        entry.closed = true;
      },
    };
    return transport;
  };
  return { built, createTransport };
}

/** A logger that keeps each line as `{ level, msg, ...fields }`. */
function recordingLog(): { lines: Record<string, unknown>[]; log: FastifyBaseLogger } {
  const lines: Record<string, unknown>[] = [];
  const write =
    (level: string) =>
    (first: unknown, second?: unknown): void => {
      if (typeof first === 'string') {
        lines.push({ level, msg: first });
      } else {
        lines.push({ level, ...(first as object), msg: second });
      }
    };
  const log = {
    level: 'info',
    fatal: write('fatal'),
    error: write('error'),
    warn: write('warn'),
    info: write('info'),
    debug: write('debug'),
    trace: write('trace'),
    silent: () => undefined,
    child: () => log,
  } as unknown as FastifyBaseLogger;
  return { lines, log };
}

async function failure(promise: Promise<void>): Promise<EmailError> {
  try {
    await promise;
  } catch (error) {
    if (error instanceof EmailError) return error;
    throw error;
  }
  throw new Error('expected the send to fail');
}

/** An error shaped like the ones nodemailer rejects with. */
function smtpError(fields: Record<string, unknown>, message = 'SMTP failure'): Error {
  return Object.assign(new Error(message), fields);
}

describe('smtpTransportOptions', () => {
  it('STARTTLS requires the upgrade, SSL connects with TLS, none requires nothing', () => {
    expect(smtpTransportOptions(SETTINGS)).toMatchObject({
      host: 'smtp.gmail.com',
      port: 587,
      secure: false,
      requireTLS: true,
      auth: { user: SETTINGS.username, pass: PASSWORD },
      tls: { minVersion: 'TLSv1.2', servername: 'smtp.gmail.com' },
      disableFileAccess: true,
      disableUrlAccess: true,
    });
    expect(smtpTransportOptions({ ...SETTINGS, security: 'ssl', port: 465 })).toMatchObject({
      secure: true,
      requireTLS: false,
    });
    expect(smtpTransportOptions({ ...SETTINGS, security: 'none', port: 25 })).toMatchObject({
      secure: false,
      requireTLS: false,
    });
  });

  it('sets every timeout, so a silent server cannot hang a send', () => {
    const options = smtpTransportOptions(SETTINGS);
    for (const key of ['dnsTimeout', 'connectionTimeout', 'greetingTimeout', 'socketTimeout']) {
      expect(options[key as keyof typeof options]).toEqual(expect.any(Number));
    }
  });
});

describe('smtpMailOptions', () => {
  it('maps the message: sender, named recipients, reply-to, bodies and Buffer attachments', () => {
    expect(smtpMailOptions(SETTINGS.from, MESSAGE)).toEqual({
      from: { name: 'Small ERP', address: 'noreply@erp.example.com' },
      to: [{ name: 'Asha Shah', address: 'buyer@example.com' }],
      replyTo: 'accounts@example.com',
      subject: MESSAGE.subject,
      html: MESSAGE.html,
      text: MESSAGE.text,
      attachments: [
        {
          filename: 'SIN-1226-0001.pdf',
          contentType: 'application/pdf',
          content: Buffer.from('%PDF'),
        },
      ],
    });
  });

  it('leaves out what the message does not have', () => {
    const options = smtpMailOptions(
      { address: 'noreply@erp.example.com' },
      { to: [{ address: 'a@example.com' }], subject: 'Hi', html: '<p>Hi</p>' },
    );
    expect(options).toEqual({
      from: 'noreply@erp.example.com',
      to: ['a@example.com'],
      subject: 'Hi',
      html: '<p>Hi</p>',
    });
  });
});

describe('toSmtpEmailError', () => {
  it.each([
    ['a refused login (535) is not retryable', { code: 'EAUTH', responseCode: 535 }, false],
    ['a busy server (421) is retryable', { code: 'ECONNECTION', responseCode: 421 }, true],
    [
      'nodemailer`s permanent flag wins',
      { code: 'EMESSAGE', responseCode: 503, permanent: false },
      true,
    ],
    ['a refused recipient (550) is not retryable', { code: 'EENVELOPE', responseCode: 550 }, false],
    ['a timeout is retryable', { code: 'ETIMEDOUT' }, true],
    ['an unknown host is retryable (DNS may recover)', { code: 'EDNS' }, true],
    ['a TLS failure is not retryable (wrong port / security)', { code: 'ETLS' }, false],
    ['an unknown error is not retryable', {}, false],
  ])('%s', (_label, fields, retryable) => {
    const error = toSmtpEmailError(smtpError(fields), []);
    expect(error).toBeInstanceOf(EmailError);
    expect(error.retryable).toBe(retryable);
  });

  it('names the reason and quotes the server reply on one line', () => {
    const error = toSmtpEmailError(
      smtpError({
        code: 'EAUTH',
        responseCode: 535,
        response: '535-5.7.8 Username and Password not accepted.\r\n535 5.7.8 Learn more',
      }),
      [],
    );
    expect(error.providerCode).toBe('EAUTH');
    expect(error.message).toBe(
      'The SMTP server refused the username or password (535-5.7.8 Username and Password not accepted. 535 5.7.8 Learn more)',
    );
  });

  it('never puts the password (or its base64) into the message', () => {
    const base64 = Buffer.from(PASSWORD).toString('base64');
    const error = toSmtpEmailError(
      smtpError({ code: 'EAUTH', response: `535 rejected ${PASSWORD} / ${base64}` }),
      [PASSWORD, base64],
    );
    expect(error.message).not.toContain(PASSWORD);
    expect(error.message).not.toContain(base64);
    expect(error.message).toContain('[hidden]');
  });

  it('cuts a very long reply', () => {
    const error = toSmtpEmailError(smtpError({ code: 'EMESSAGE', response: 'x'.repeat(5000) }), []);
    expect(error.message.length).toBeLessThan(400);
  });
});

describe('createSmtpSender', () => {
  it('sends the mapped message through the transport built from the settings', async () => {
    const mailer = fakeNodemailer();
    const sender = createSmtpSender(SETTINGS, { createTransport: mailer.createTransport });
    await sender.send(MESSAGE);
    expect(mailer.built).toHaveLength(1);
    expect(mailer.built[0]?.options).toMatchObject({ host: 'smtp.gmail.com', port: 587 });
    expect(mailer.built[0]?.sent).toEqual([smtpMailOptions(SETTINGS.from, MESSAGE)]);
  });

  it('refuses an unsendable message before any network call', async () => {
    const mailer = fakeNodemailer();
    const sender = createSmtpSender(SETTINGS, { createTransport: mailer.createTransport });
    const error = await failure(sender.send({ ...MESSAGE, to: [] }));
    expect(error.retryable).toBe(false);
    expect(mailer.built[0]?.sent).toHaveLength(0);
  });

  it('gives up after the total timeout, as retryable', async () => {
    const mailer = fakeNodemailer(() => new Promise<never>(() => undefined));
    const sender = createSmtpSender(SETTINGS, {
      createTransport: mailer.createTransport,
      totalTimeoutMs: 20,
    });
    const error = await failure(sender.send(MESSAGE));
    expect(error.retryable).toBe(true);
    expect(error.providerCode).toBe('ETIMEDOUT');
  });

  it('maps a rejection without leaking the password', async () => {
    const mailer = fakeNodemailer(() =>
      Promise.reject(smtpError({ code: 'EAUTH', responseCode: 535, response: `bad ${PASSWORD}` })),
    );
    const sender = createSmtpSender(SETTINGS, { createTransport: mailer.createTransport });
    const error = await failure(sender.send(MESSAGE));
    expect(error.retryable).toBe(false);
    expect(error.message).not.toContain(PASSWORD);
  });
});

describe('createSettingsEmailSender', () => {
  const secrets = createSecretBox(randomBytes(32).toString('base64'));

  function row(overrides: Partial<PlatformEmailSettingsRow> = {}): PlatformEmailSettingsRow {
    return {
      id: 1,
      host: SETTINGS.host,
      port: SETTINGS.port,
      security: SETTINGS.security,
      username: SETTINGS.username,
      passwordSealed: secrets.seal(PASSWORD, SMTP_PASSWORD_CONTEXT),
      fromAddress: SETTINGS.from.address,
      fromName: SETTINGS.from.name ?? 'Small ERP',
      updatedBy: '00000000-0000-4000-8000-000000000001',
      updatedAt: new Date('2026-12-16T10:00:00Z'),
      ...overrides,
    };
  }

  function setup(initial: PlatformEmailSettingsRow | undefined) {
    const logs = recordingLog();
    const mailer = fakeNodemailer();
    let saved = initial;
    const sender = createSettingsEmailSender({
      loadSettings: () => Promise.resolve(saved),
      secrets,
      log: logs.log,
      createTransport: mailer.createTransport,
    });
    return {
      sender,
      mailer,
      logs,
      save: (next: PlatformEmailSettingsRow | undefined) => {
        saved = next;
      },
    };
  }

  it('without settings, rejects as not configured and logs subject + count only', async () => {
    const { sender, mailer, logs } = setup(undefined);
    const error = await failure(sender.send(MESSAGE));
    expect(error).toBeInstanceOf(EmailNotConfiguredError);
    expect(error.retryable).toBe(false);
    expect(mailer.built).toHaveLength(0);
    const line = logs.lines.find((entry) => String(entry.msg).startsWith('email not sent'));
    expect(line).toMatchObject({ subject: MESSAGE.subject, recipients: 1 });
    expect(JSON.stringify(logs.lines)).not.toContain('buyer@example.com');
  });

  it('opens the saved password, builds the transport once and reuses it', async () => {
    const { sender, mailer } = setup(row());
    await sender.send(MESSAGE);
    await sender.send(MESSAGE);
    expect(mailer.built).toHaveLength(1);
    expect(mailer.built[0]?.options).toMatchObject({ auth: { pass: PASSWORD } });
    expect(mailer.built[0]?.sent).toHaveLength(2);
  });

  it('builds a new transport when the settings change, and closes the old one', async () => {
    const { sender, mailer, save } = setup(row());
    await sender.send(MESSAGE);
    save(row({ host: 'smtp.zeptomail.in', username: 'emailapikey' }));
    await sender.send(MESSAGE);
    expect(mailer.built).toHaveLength(2);
    expect(mailer.built[0]?.closed).toBe(true);
    expect(mailer.built[1]?.options).toMatchObject({
      host: 'smtp.zeptomail.in',
      auth: { user: 'emailapikey' },
    });
  });

  it('a password sealed with another key asks for it to be saved again', async () => {
    const otherBox = createSecretBox(randomBytes(32).toString('base64'));
    const { sender, mailer, logs } = setup(
      row({ passwordSealed: otherBox.seal(PASSWORD, SMTP_PASSWORD_CONTEXT) }),
    );
    const error = await failure(sender.send(MESSAGE));
    expect(error.message).toBe(PASSWORD_UNREADABLE_MESSAGE);
    expect(error.retryable).toBe(false);
    expect(mailer.built).toHaveLength(0);
    expect(JSON.stringify(logs.lines)).not.toContain(PASSWORD);
  });

  it('a settings read failure is retryable and logged', async () => {
    const logs = recordingLog();
    const sender = createSettingsEmailSender({
      loadSettings: () => Promise.reject(new Error('connection refused')),
      secrets,
      log: logs.log,
    });
    const error = await failure(sender.send(MESSAGE));
    expect(error.retryable).toBe(true);
    expect(logs.lines.some((entry) => entry.msg === 'email settings could not be read')).toBe(true);
  });
});

describe('SETTINGS_ENCRYPTION_KEY', () => {
  const withoutKey = Object.fromEntries(
    Object.entries(TEST_ENV).filter(([key]) => key !== 'SETTINGS_ENCRYPTION_KEY'),
  );

  it('is required', () => {
    expect(() => loadConfig({ ...withoutKey })).toThrow(/SETTINGS_ENCRYPTION_KEY: is required/);
  });

  it.each([
    ['a placeholder', 'replace-with-32-random-bytes-in-base64'],
    ['16 bytes', randomBytes(16).toString('base64')],
  ])('refuses %s', (_label, value) => {
    expect(() => loadConfig({ ...withoutKey, SETTINGS_ENCRYPTION_KEY: value })).toThrow(
      ConfigError,
    );
  });

  it('accepts 32 random bytes in base64', () => {
    const key = randomBytes(32).toString('base64');
    expect(
      loadConfig({ ...withoutKey, SETTINGS_ENCRYPTION_KEY: key }).SETTINGS_ENCRYPTION_KEY,
    ).toBe(key);
  });
});

describe('app.email', () => {
  it('without a database (no saved settings), a send rejects as not configured', async () => {
    const app = await buildTestApp();
    try {
      await expect(app.email.send(MESSAGE)).rejects.toBeInstanceOf(EmailNotConfiguredError);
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

  it('decorates the settings secret box with the configured key', async () => {
    const app = await buildTestApp();
    try {
      const sealed = app.settingsSecrets.seal('x-secret', SMTP_PASSWORD_CONTEXT);
      expect(app.settingsSecrets.open(sealed, SMTP_PASSWORD_CONTEXT)).toBe('x-secret');
    } finally {
      await app.close();
    }
  });
});
