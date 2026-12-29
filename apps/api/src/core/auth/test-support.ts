/**
 * Helpers for auth tests and for every future module test that needs a signed-in user: a cookie
 * jar per simulated browser, and sign-up of a fresh company. No test framework imports.
 *
 *   const browser = new Browser(app);
 *   const { session } = await signUpCompany(browser, { companyName: 'Acme' });
 */
import {
  AUTH_ROUTES,
  sessionResponseSchema,
  SIGNUP_ROUTES,
  type SessionResponse,
} from '@erp/shared';
import { eq } from 'drizzle-orm';
import type { FastifyInstance, InjectOptions, LightMyRequestResponse } from 'fastify';
import { companies, signupRequests, user, warehouses } from '../../db/schema/index.js';
import { hashPassword } from './password.js';
import { generateOtp, generateSignupToken, hashOtp, hashSignupToken } from './signup-otp.js';

let ipCounter = 0;
let emailCounter = 0;

/** A fresh client IP, so the per-IP route limits of one test do not affect the next. */
export function nextIp(): string {
  ipCounter += 1;
  return `10.${String((ipCounter >> 16) & 255)}.${String((ipCounter >> 8) & 255)}.${String(ipCounter & 255)}`;
}

/** A fresh, unique email address. */
export function nextEmail(label = 'user'): string {
  emailCounter += 1;
  return `${label}.${String(emailCounter)}.${String(process.pid)}@example.com`;
}

export const TEST_PASSWORD = 'Strong-pass-2026';

/** One browser: keeps the cookies the API sets and sends them back. */
export class Browser {
  readonly cookies = new Map<string, string>();

  constructor(
    readonly app: FastifyInstance,
    readonly ip: string = nextIp(),
  ) {}

  cookieHeader(): string {
    return [...this.cookies].map(([name, value]) => `${name}=${value}`).join('; ');
  }

  private store(response: LightMyRequestResponse): void {
    const raw = response.headers['set-cookie'];
    const lines = raw === undefined ? [] : Array.isArray(raw) ? raw : [raw];
    for (const line of lines) {
      const [pair = '', ...attributes] = line.split(';');
      const index = pair.indexOf('=');
      const name = pair.slice(0, index).trim();
      const value = pair.slice(index + 1).trim();
      const expired = attributes.some((a) => /^\s*max-age=0\s*$/i.test(a)) || value === '';
      if (expired) this.cookies.delete(name);
      else this.cookies.set(name, value);
    }
  }

  async request(options: {
    method: InjectOptions['method'];
    url: string;
    payload?: InjectOptions['payload'];
    headers?: Record<string, string>;
  }): Promise<LightMyRequestResponse> {
    const response = await this.app.inject({
      method: options.method,
      url: options.url,
      remoteAddress: this.ip,
      headers: {
        ...(this.cookies.size > 0 ? { cookie: this.cookieHeader() } : {}),
        ...options.headers,
      },
      ...(options.payload === undefined ? {} : { payload: options.payload }),
    });
    this.store(response);
    return response;
  }

  post(url: string, payload?: object): Promise<LightMyRequestResponse> {
    return this.request({ method: 'POST', url, ...(payload ? { payload } : {}) });
  }

  get(url: string): Promise<LightMyRequestResponse> {
    return this.request({ method: 'GET', url });
  }
}

export const authUrl = (route: keyof typeof AUTH_ROUTES): string => `/api${AUTH_ROUTES[route]}`;

export const signupUrl = (step: keyof typeof SIGNUP_ROUTES): string => `/api${SIGNUP_ROUTES[step]}`;

const HOUR_MS = 3_600_000;

/**
 * Puts a sign-up straight into the database (no email) and returns its token. Verified unless
 * `verified: false`; then use the returned `otp`. The public routes have no such shortcut.
 */
export async function insertTestSignup(
  app: FastifyInstance,
  overrides: { name?: string; email?: string; password?: string; verified?: boolean } = {},
): Promise<{ token: string; otp: string }> {
  const token = generateSignupToken();
  const otp = generateOtp();
  const now = new Date();
  await app.db.insert(signupRequests).values({
    tokenHash: hashSignupToken(token),
    name: overrides.name ?? 'Test Admin',
    email: (overrides.email ?? nextEmail()).trim().toLowerCase(),
    mobile: '9876543210',
    passwordHash: await hashPassword(overrides.password ?? TEST_PASSWORD),
    otpHash: hashOtp(token, otp),
    otpExpiresAt: new Date(now.getTime() + HOUR_MS),
    otpSentAt: now,
    verifiedAt: overrides.verified === false ? null : now,
    expiresAt: new Date(now.getTime() + HOUR_MS),
  });
  return { token, otp };
}

/** Replaces the code of a sign-up made through the real `start` route with a known one. */
export async function setSignupOtp(
  app: FastifyInstance,
  token: string,
  otp: string,
): Promise<void> {
  await app.db
    .update(signupRequests)
    .set({ otpHash: hashOtp(token, otp) })
    .where(eq(signupRequests.tokenHash, hashSignupToken(token)));
}

/**
 * Module tests start from a BLANK company: no warehouses, no business type, state or GSTIN, and an
 * Admin without a mobile number. The real sign-up fills all of these, so they are cleared again.
 */
async function clearSignupDetails(app: FastifyInstance, session: SessionResponse): Promise<void> {
  await app.db.transaction(async (tx) => {
    await tx.delete(warehouses).where(eq(warehouses.companyId, session.company.id));
    await tx
      .update(companies)
      .set({ businessType: null, stateCode: null, gstin: null })
      .where(eq(companies.id, session.company.id));
    await tx.update(user).set({ mobile: null }).where(eq(user.id, session.user.id));
  });
}

/**
 * Signs a new company up in `browser` (which then holds its session). Throws unless 201.
 *
 * Skips only the email steps: a verified sign-up row is inserted, then the REAL `complete` route
 * creates the company and the session. The company is then made blank (`clearSignupDetails`); tests
 * of the sign-up itself call the routes (`signupUrl`) instead.
 */
export async function signUpCompany(
  browser: Browser,
  overrides: { companyName?: string; name?: string; email?: string; password?: string } = {},
): Promise<{ email: string; password: string; session: SessionResponse }> {
  const email = overrides.email ?? nextEmail();
  const password = overrides.password ?? TEST_PASSWORD;
  const { token } = await insertTestSignup(browser.app, { ...overrides, email, password });
  const response = await browser.post(signupUrl('complete'), {
    token,
    companyName: overrides.companyName ?? 'Test Company',
    businessType: 'TRADER',
    stateCode: '24',
    warehouses: ['Main'],
  });
  if (response.statusCode !== 201) {
    throw new Error(`Sign-up failed: ${String(response.statusCode)} ${response.body}`);
  }
  const session = sessionResponseSchema.parse(response.json());
  await clearSignupDetails(browser.app, session);
  return { email, password, session: { ...session, user: { ...session.user, mobile: null } } };
}
