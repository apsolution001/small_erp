/**
 * Helpers for auth tests and for every future module test that needs a signed-in user: a cookie
 * jar per simulated browser, and sign-up of a fresh company. No test framework imports.
 *
 *   const browser = new Browser(app);
 *   const { session } = await signUpCompany(browser, { companyName: 'Acme' });
 */
import { AUTH_ROUTES, sessionResponseSchema, type SessionResponse } from '@erp/shared';
import type { FastifyInstance, InjectOptions, LightMyRequestResponse } from 'fastify';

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
    private readonly app: FastifyInstance,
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

/** Signs a new company up in `browser` (which then holds its session). Throws unless 201. */
export async function signUpCompany(
  browser: Browser,
  overrides: { companyName?: string; name?: string; email?: string; password?: string } = {},
): Promise<{ email: string; password: string; session: SessionResponse }> {
  const email = overrides.email ?? nextEmail();
  const password = overrides.password ?? TEST_PASSWORD;
  const response = await browser.post(authUrl('signup'), {
    companyName: overrides.companyName ?? 'Test Company',
    name: overrides.name ?? 'Test Admin',
    email,
    password,
  });
  if (response.statusCode !== 201) {
    throw new Error(`Sign-up failed: ${String(response.statusCode)} ${response.body}`);
  }
  return { email, password, session: sessionResponseSchema.parse(response.json()) };
}
