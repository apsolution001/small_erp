/**
 * Master admin email (SMTP) settings on the test database: the not-configured answer, the first
 * save (password required), the password sealed at rest and never returned, saving without a
 * password keeping it, the validation rules, the audit rows (never the password), the test email
 * (sent / refused, through an injected recording sender), the rate limit of the test route, the
 * platform-only access and the tenant role having no rights on the table. The settings-driven
 * sender is checked against the saved row with a fake nodemailer (no network).
 */
import { apiErrorBodySchema, validationDetailsSchema } from '@erp/shared';
import { desc, eq, sql } from 'drizzle-orm';
import type { FastifyInstance, LightMyRequestResponse } from 'fastify';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import {
  platformEmailSettingsSchema,
  platformEmailTestResultSchema,
  type PlatformEmailSettingsInput,
} from '@erp/shared';
import { Browser, signUpCompany } from '../../../core/auth/test-support.js';
import { EmailError, type EmailMessage, type EmailSender } from '../../../core/email/email.js';
import { findEmailSettingsRow } from '../../../core/email/email-settings.repo.js';
import {
  createSettingsEmailSender,
  SMTP_PASSWORD_CONTEXT,
} from '../../../core/email/settings-email-sender.js';
import type { SmtpTransportFactory } from '../../../core/email/smtp.js';
import {
  signInPlatformUser,
  type SignedInPlatformUser,
} from '../../../core/platform/test-support.js';
import { withTenant } from '../../../core/tenant/with-tenant.js';
import { buildTestApp } from '../../../core/testing.js';
import { pgErrorOf } from '../../../db/pg-errors.js';
import { platformAuditLog } from '../../../db/schema/platform.js';
import { platformEmailSettings } from '../../../db/schema/platform-settings.js';
import {
  acquireTestDatabase,
  DB_HOOK_TIMEOUT_MS,
  testDatabaseUrl,
  type TestDatabase,
} from '../../../db/testing/test-database.js';
import { PASSWORD_REQUIRED } from './email-settings.service.js';

const SETTINGS_URL = '/api/platform/email-settings';
const TEST_URL = '/api/platform/email-settings/test';
const PASSWORD = 'abcd efgh ijkl mnop';

const GOOGLE: PlatformEmailSettingsInput = {
  host: ' SMTP.Gmail.com ',
  port: '587',
  security: 'starttls',
  username: 'noreply@erp.example.com',
  password: PASSWORD,
  fromAddress: 'NoReply@ERP.example.com',
  fromName: 'Small ERP',
};

/** The injected `app.email`: records, or fails with `failWith` when it is set. */
function recordingSender(): EmailSender & { sent: EmailMessage[]; failWith: EmailError | null } {
  const sender = {
    sent: [] as EmailMessage[],
    failWith: null as EmailError | null,
    send(message: EmailMessage) {
      if (sender.failWith) return Promise.reject(sender.failWith);
      sender.sent.push(message);
      return Promise.resolve();
    },
  };
  return sender;
}

function errorOf(response: LightMyRequestResponse) {
  return apiErrorBodySchema.parse(response.json()).error;
}

function fieldPaths(response: LightMyRequestResponse): string[] {
  return validationDetailsSchema.parse(errorOf(response).details).fields.map((f) => f.path);
}

describe.skipIf(testDatabaseUrl() === null)(
  'platform email settings (needs the test database)',
  () => {
    let tdb: TestDatabase;
    let app: FastifyInstance;
    let team: SignedInPlatformUser;
    const email = recordingSender();

    beforeAll(async () => {
      tdb = await acquireTestDatabase();
      app = await buildTestApp({
        env: { RATE_LIMIT_MAX: '100000' },
        deps: { db: tdb.handle, email },
      });
      await app.ready();
      team = await signInPlatformUser(app, { name: 'Mail Admin' });
      await tdb.db.delete(platformEmailSettings);
    }, DB_HOOK_TIMEOUT_MS);

    afterAll(async () => {
      await app.close();
      await tdb.release();
    });

    beforeEach(() => {
      email.sent.length = 0;
      email.failWith = null;
    });

    const put = (body: object) =>
      team.browser.request({ method: 'PUT', url: SETTINGS_URL, payload: body });

    async function latestAudit(action: string) {
      const [row] = await tdb.db
        .select()
        .from(platformAuditLog)
        .where(eq(platformAuditLog.action, action))
        .orderBy(desc(platformAuditLog.createdAt))
        .limit(1);
      return row;
    }

    it('answers "not configured" with the form starting values before any save', async () => {
      const response = await team.browser.get(SETTINGS_URL);
      expect(response.statusCode).toBe(200);
      expect(platformEmailSettingsSchema.parse(response.json())).toMatchObject({
        configured: false,
        port: 587,
        security: 'starttls',
        passwordSet: false,
        updatedAt: null,
      });
    });

    it('the first save needs a password', async () => {
      const response = await put({ ...GOOGLE, password: '' });
      expect(response.statusCode).toBe(400);
      expect(validationDetailsSchema.parse(errorOf(response).details).fields).toEqual([
        { path: 'password', message: PASSWORD_REQUIRED },
      ]);
      expect(await findEmailSettingsRow(tdb.db)).toBeUndefined();
    });

    it('saves (normalised), seals the password and never returns it', async () => {
      const response = await put(GOOGLE);
      expect(response.statusCode).toBe(200);
      expect(response.body).not.toContain(PASSWORD);
      expect(platformEmailSettingsSchema.parse(response.json())).toMatchObject({
        configured: true,
        host: 'smtp.gmail.com',
        port: 587,
        fromAddress: 'noreply@erp.example.com',
        passwordSet: true,
        passwordNeedsReentry: false,
        updatedByName: 'Mail Admin',
      });

      const row = await findEmailSettingsRow(tdb.db);
      expect(row?.passwordSealed).toMatch(/^v1\./);
      expect(row?.passwordSealed).not.toContain(PASSWORD);
      expect(app.settingsSecrets.open(row?.passwordSealed ?? '', SMTP_PASSWORD_CONTEXT)).toBe(
        PASSWORD,
      );
      expect(row?.updatedBy).toBe(team.id);

      const read = await team.browser.get(SETTINGS_URL);
      expect(read.body).not.toContain(PASSWORD);
      expect(read.body).not.toContain(row?.passwordSealed ?? 'v1.');
    });

    it('a save without a password keeps the saved one; the audit names changes, not the password', async () => {
      await put(GOOGLE);
      const before = await findEmailSettingsRow(tdb.db);
      const response = await put({ ...GOOGLE, password: '', fromName: 'Small ERP Mailer' });
      expect(response.statusCode).toBe(200);
      const after = await findEmailSettingsRow(tdb.db);
      expect(after?.passwordSealed).toBe(before?.passwordSealed);
      expect(after?.fromName).toBe('Small ERP Mailer');

      const audit = await latestAudit('platform.email_settings.update');
      expect(audit).toMatchObject({ platformUserId: team.id, outcome: 'success' });
      expect(audit?.changes).toEqual({
        fromName: { from: 'Small ERP', to: 'Small ERP Mailer' },
        credentialReplaced: { to: false },
      });
      expect(JSON.stringify(audit)).not.toContain(PASSWORD);
    });

    it('a new password replaces the old one and is recorded as replaced', async () => {
      const response = await put({ ...GOOGLE, password: 'a-new-app-password' });
      expect(response.statusCode).toBe(200);
      const row = await findEmailSettingsRow(tdb.db);
      expect(app.settingsSecrets.open(row?.passwordSealed ?? '', SMTP_PASSWORD_CONTEXT)).toBe(
        'a-new-app-password',
      );
      const audit = await latestAudit('platform.email_settings.update');
      expect(audit?.changes).toMatchObject({ credentialReplaced: { to: true } });
      expect(JSON.stringify(audit)).not.toContain('a-new-app-password');
    });

    it.each([
      ['host', { host: 'https://smtp.gmail.com' }],
      ['host', { host: 'smtp.gmail.com:587' }],
      ['port', { port: '0' }],
      ['port', { port: '65536' }],
      ['port', { port: 'abc' }],
      ['security', { security: 'tls' }],
      ['username', { username: '  ' }],
      ['fromAddress', { fromAddress: 'not-an-email' }],
      ['fromName', { fromName: 'Small\r\nBcc: victim@example.com' }],
      ['password', { password: 'line\r\nbreak' }],
    ])('refuses a bad %s (%j)', async (path, change) => {
      const response = await put({ ...GOOGLE, ...change });
      expect(response.statusCode).toBe(400);
      expect(fieldPaths(response)).toContain(path);
    });

    it('sends a test email through app.email and audits it', async () => {
      const response = await team.browser.post(TEST_URL, { to: 'Owner@Example.com' });
      expect(response.statusCode).toBe(200);
      expect(platformEmailTestResultSchema.parse(response.json())).toMatchObject({ ok: true });
      expect(email.sent).toHaveLength(1);
      expect(email.sent[0]?.to).toEqual([{ address: 'owner@example.com' }]);

      const audit = await latestAudit('platform.email_settings.test');
      expect(audit).toMatchObject({ outcome: 'success', platformUserId: team.id });
      expect(audit?.changes).toEqual({ to: { to: 'owner@example.com' } });
    });

    it('a refused test email answers ok: false with the server message, audited as failed', async () => {
      email.failWith = new EmailError(
        'The SMTP server refused the username or password (535 5.7.8)',
        false,
        'EAUTH',
      );
      const response = await team.browser.post(TEST_URL, { to: 'owner@example.com' });
      expect(response.statusCode).toBe(200);
      expect(platformEmailTestResultSchema.parse(response.json())).toEqual({
        ok: false,
        message: 'The SMTP server refused the username or password (535 5.7.8)',
      });
      const audit = await latestAudit('platform.email_settings.test');
      expect(audit).toMatchObject({ outcome: 'failed' });
      expect(audit?.changes).toMatchObject({ code: { to: 'EAUTH' } });
    });

    it('refuses a test without a valid address', async () => {
      const response = await team.browser.post(TEST_URL, { to: 'nope' });
      expect(response.statusCode).toBe(400);
      expect(fieldPaths(response)).toContain('to');
      expect(email.sent).toHaveLength(0);
    });

    it('limits test emails per minute', async () => {
      // A fresh client (own IP in the Browser helper) so earlier tests do not count.
      const other = await signInPlatformUser(app);
      const answers: number[] = [];
      for (let i = 0; i < 7; i += 1) {
        answers.push((await other.browser.post(TEST_URL, { to: 'owner@example.com' })).statusCode);
      }
      expect(answers.slice(0, 5)).toEqual([200, 200, 200, 200, 200]);
      expect(answers.slice(5)).toEqual([429, 429]);
    });

    it('is platform only: no session is 401, an organization session gets nothing', async () => {
      const anonymous = new Browser(app);
      expect((await anonymous.get(SETTINGS_URL)).statusCode).toBe(401);
      const organization = new Browser(app);
      await signUpCompany(organization, { companyName: 'Mail Snoop Ltd' });
      const asOrganization = await organization.get(SETTINGS_URL);
      expect(asOrganization.statusCode).toBe(401);
      expect(asOrganization.body).not.toContain('smtp.gmail.com');
    });

    it('the tenant role has no rights on the table', async () => {
      const organization = new Browser(app);
      const { session } = await signUpCompany(organization, { companyName: 'Tenant Probe Ltd' });
      const attempt = withTenant(tdb.db, session.company.id, (t) =>
        t.tx.execute(sql`select host from platform_email_settings`),
      );
      const error = await attempt.then(
        () => null,
        (failure: unknown) => failure,
      );
      expect(pgErrorOf(error)?.code).toBe('42501');
    });

    it('the settings sender sends with the saved row and picks up a change without restart', async () => {
      await put(GOOGLE);
      const built: { options: Record<string, unknown>; sent: number }[] = [];
      const createTransport: SmtpTransportFactory = (options) => {
        const entry = { options: options as Record<string, unknown>, sent: 0 };
        built.push(entry);
        return {
          sendMail: () => {
            entry.sent += 1;
            return Promise.resolve({});
          },
          close: () => undefined,
        };
      };
      const sender = createSettingsEmailSender({
        loadSettings: () => findEmailSettingsRow(tdb.db),
        secrets: app.settingsSecrets,
        log: app.log,
        createTransport,
      });
      const message: EmailMessage = {
        to: [{ address: 'owner@example.com' }],
        subject: 'Hello',
        html: '<p>Hello</p>',
      };

      await sender.send(message);
      expect(built[0]?.options).toMatchObject({
        host: 'smtp.gmail.com',
        auth: { user: GOOGLE.username, pass: PASSWORD },
      });

      await put({
        ...GOOGLE,
        host: 'smtp.zeptomail.in',
        username: 'emailapikey',
        password: 'zepto-smtp-token',
      });
      await sender.send(message);
      expect(built).toHaveLength(2);
      expect(built[1]?.options).toMatchObject({
        host: 'smtp.zeptomail.in',
        auth: { user: 'emailapikey', pass: 'zepto-smtp-token' },
      });
      sender.close();
    });
  },
);
