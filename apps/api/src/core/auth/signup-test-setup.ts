/**
 * Shared set-up of the public sign-up tests: an app with a recording email sender and helpers that
 * walk the steps and read or age the `signup_requests` row. No test framework imports.
 */
import { createHash } from 'node:crypto';
import { apiErrorBodySchema, signupStartedSchema, type SIGNUP_ROUTES } from '@erp/shared';
import { eq } from 'drizzle-orm';
import type { FastifyInstance, LightMyRequestResponse } from 'fastify';
import { companies, signupRequests, type SignupRequestRow } from '../../db/schema/index.js';
import { acquireTestDatabase, type TestDatabase } from '../../db/testing/test-database.js';
import type { AppDependencies } from '../../app.js';
import type { EmailMessage, EmailSender } from '../email/email.js';
import { buildTestApp } from '../testing.js';
import { Browser, nextEmail, signupUrl, TEST_PASSWORD } from './test-support.js';

export class FakeEmail implements EmailSender {
  readonly sent: EmailMessage[] = [];
  /** Set to make every send fail with this error. */
  failWith: Error | null = null;

  send(message: EmailMessage): Promise<void> {
    if (this.failWith) return Promise.reject(this.failWith);
    this.sent.push(message);
    return Promise.resolve();
  }

  to(address: string): EmailMessage[] {
    return this.sent.filter((message) => message.to.some((to) => to.address === address));
  }

  /** The code in the latest email to `address`. */
  otpFor(address: string): string {
    const code = /code is: (\d{6})/.exec(this.to(address).at(-1)?.text ?? '')?.[1];
    if (code === undefined) throw new Error(`No code was sent to ${address}`);
    return code;
  }
}

export interface SignupApp {
  tdb: TestDatabase;
  app: FastifyInstance;
  email: FakeEmail;
  close: () => Promise<void>;
}

export async function openSignupApp(
  options: { env?: Record<string, string>; deps?: AppDependencies } = {},
): Promise<SignupApp> {
  const tdb = await acquireTestDatabase();
  const email = new FakeEmail();
  const app = await buildTestApp({
    ...(options.env ? { env: options.env } : {}),
    deps: { db: tdb.handle, email, ...options.deps },
  });
  await app.ready();
  return {
    tdb,
    app,
    email,
    close: async () => {
      await app.close();
      await tdb.release();
    },
  };
}

/** One call of a sign-up step, from a new browser (the per-IP limits are not under test). */
export function call(
  app: FastifyInstance,
  step: keyof typeof SIGNUP_ROUTES,
  body: object,
  browser: Browser = new Browser(app),
): Promise<LightMyRequestResponse> {
  return browser.post(signupUrl(step), body);
}

export function errorOf(response: LightMyRequestResponse) {
  return apiErrorBodySchema.parse(response.json()).error;
}

export function fieldPaths(response: LightMyRequestResponse): string[] {
  const fields = errorOf(response).details?.fields as { path: string }[] | undefined;
  return (fields ?? []).map((field) => field.path);
}

export function startBody(overrides: Record<string, unknown> = {}) {
  return {
    name: 'Ravi Patel',
    email: nextEmail('signup'),
    mobile: '9876543210',
    password: TEST_PASSWORD,
    ...overrides,
  };
}

export function organization(token: string, overrides: Record<string, unknown> = {}) {
  return {
    token,
    companyName: `Company ${nextEmail('co')}`,
    businessType: 'TRADER',
    stateCode: '24',
    warehouses: ['Main'],
    ...overrides,
  };
}

/** Runs the real `start` step and reads the emailed code. */
export async function startByRoute(
  { app, email: mail }: Pick<SignupApp, 'app' | 'email'>,
  overrides: Record<string, unknown> = {},
): Promise<{ token: string; email: string; otp: string }> {
  const response = await call(app, 'start', startBody(overrides));
  if (response.statusCode !== 200) throw new Error(`start failed: ${response.body}`);
  const { token, email } = signupStartedSchema.parse(response.json());
  return { token, email, otp: mail.otpFor(email) };
}

export const tokenHashOf = (token: string): string =>
  createHash('sha256').update(token).digest('hex');

/** A six-digit code that is surely not `otp`. */
export const wrongOtp = (otp: string): string => (otp === '000000' ? '111111' : '000000');

export async function signupRow(tdb: TestDatabase, token: string): Promise<SignupRequestRow> {
  const [row] = await tdb.db
    .select()
    .from(signupRequests)
    .where(eq(signupRequests.tokenHash, tokenHashOf(token)));
  if (!row) throw new Error('no sign-up row');
  return row;
}

/** Changes stored times or counters, as if time had passed or sends had happened. */
export async function patchSignup(
  tdb: TestDatabase,
  token: string,
  values: Partial<typeof signupRequests.$inferInsert>,
): Promise<void> {
  await tdb.db
    .update(signupRequests)
    .set(values)
    .where(eq(signupRequests.tokenHash, tokenHashOf(token)));
}

export const secondsAgo = (seconds: number): Date => new Date(Date.now() - seconds * 1000);

export function companiesNamed(tdb: TestDatabase, name: string) {
  return tdb.db.select().from(companies).where(eq(companies.name, name));
}
