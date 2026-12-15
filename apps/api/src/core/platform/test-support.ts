/**
 * Helpers for platform (Cipherverse master admin) tests: a platform user created the way the
 * `platform:create-user` script does it, then signed in through the real login and change-password
 * routes. No test framework imports.
 *
 *   const team = await signInPlatformUser(app);                 // ready for every platform route
 *   const fresh = await createPlatformTestUser(app.db);        // must still change its password
 */
import { API_BASE_PATH, PLATFORM_AUTH_ROUTES } from '@erp/shared';
import type { FastifyInstance } from 'fastify';
import type { Db } from '../../db/client.js';
import { Browser, nextEmail, TEST_PASSWORD } from '../auth/test-support.js';
import { createPlatformUser } from './platform-user-create.js';

export const PLATFORM_TEMPORARY_PASSWORD = 'Platform-temp-2026';

export const platformAuthUrl = (route: keyof typeof PLATFORM_AUTH_ROUTES): string =>
  `${API_BASE_PATH}${PLATFORM_AUTH_ROUTES[route]}`;

export interface PlatformTestUser {
  id: string;
  email: string;
  name: string;
}

/** A platform user with `PLATFORM_TEMPORARY_PASSWORD` and `must_change_password` set. */
export async function createPlatformTestUser(
  db: Db,
  overrides: { email?: string; name?: string } = {},
): Promise<PlatformTestUser> {
  const created = await createPlatformUser(
    db,
    overrides.email ?? nextEmail('platform'),
    overrides.name ?? 'Team Member',
    { generatePassword: () => PLATFORM_TEMPORARY_PASSWORD },
  );
  return { id: created.id, email: created.email, name: created.name };
}

export interface SignedInPlatformUser extends PlatformTestUser {
  browser: Browser;
  password: string;
}

function expectStatus(response: { statusCode: number; body: string }, status: number): void {
  if (response.statusCode !== status) {
    throw new Error(
      `Expected ${String(status)}, got ${String(response.statusCode)} ${response.body}`,
    );
  }
}

/** A new platform user, signed in with its password already changed to `TEST_PASSWORD`. */
export async function signInPlatformUser(
  app: FastifyInstance,
  overrides: { email?: string; name?: string } = {},
): Promise<SignedInPlatformUser> {
  const created = await createPlatformTestUser(app.db, overrides);
  const browser = new Browser(app);
  expectStatus(
    await browser.post(platformAuthUrl('login'), {
      email: created.email,
      password: PLATFORM_TEMPORARY_PASSWORD,
    }),
    200,
  );
  expectStatus(
    await browser.post(platformAuthUrl('changePassword'), {
      currentPassword: PLATFORM_TEMPORARY_PASSWORD,
      newPassword: TEST_PASSWORD,
    }),
    200,
  );
  return { ...created, browser, password: TEST_PASSWORD };
}
