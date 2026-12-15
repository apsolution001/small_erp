/**
 * Test helpers for every module test that needs users with a given role:
 *
 *   const admin = await signUpAdmin(app);                       // a new company + its Admin
 *   const staff = await signInWithRole(app, admin, 'Staff');    // a Staff user of that company
 *   await staff.browser.get('/api/masters/uoms');               // 200 (Staff may view UOMs)
 *
 * The user is created through the real Settings API with a temporary password, then logs in and
 * changes it, exactly as a real user would. No test framework imports.
 *
 * Seats: a new company is a 1-seat trial (owner 2026-12-15), so `signUpAdmin` gives its company
 * `TEST_SEATS` seats, the way the Cipherverse team would after a payment; tests of the seat rule
 * set their own count with `setTestSeats`.
 */
import { companyUserSchema, optionsResponseSchema, type SessionResponse } from '@erp/shared';
import type { FastifyInstance } from 'fastify';
import { eq } from 'drizzle-orm';
import { companySubscriptions } from '../../../db/schema/index.js';
import {
  authUrl,
  Browser,
  nextEmail,
  signUpCompany,
  TEST_PASSWORD,
} from '../../../core/auth/test-support.js';

export interface SignedInUser {
  browser: Browser;
  email: string;
  password: string;
  session: SessionResponse;
}

const TEMPORARY_PASSWORD = 'Temporary-pass-2026';

function expectStatus(response: { statusCode: number; body: string }, status: number): void {
  if (response.statusCode !== status) {
    throw new Error(
      `Expected ${String(status)}, got ${String(response.statusCode)} ${response.body}`,
    );
  }
}

/** Seats `signUpAdmin` gives every test company, so tests can add the users they need. */
export const TEST_SEATS = 100;

/**
 * Sets the company's seat count directly (the API's own connection: the tenant role cannot write
 * subscriptions). Test setup only; in the product only platform payments change seats.
 */
export async function setTestSeats(
  app: FastifyInstance,
  companyId: string,
  seats: number,
): Promise<void> {
  await app.db
    .update(companySubscriptions)
    .set({ seats })
    .where(eq(companySubscriptions.companyId, companyId));
}

/** Signs a new company up; returns its first (Admin) user, signed in, with `TEST_SEATS` seats. */
export async function signUpAdmin(
  app: FastifyInstance,
  companyName = 'Test Company',
): Promise<SignedInUser> {
  const browser = new Browser(app);
  const { email, password, session } = await signUpCompany(browser, { companyName });
  await setTestSeats(app, session.company.id, TEST_SEATS);
  return { browser, email, password, session };
}

/** The id of the role named `roleName` in the admin's company. */
export async function roleIdByName(admin: SignedInUser, roleName: string): Promise<string> {
  const response = await admin.browser.get(
    `/api/settings/roles/options?q=${encodeURIComponent(roleName)}`,
  );
  expectStatus(response, 200);
  const found = optionsResponseSchema
    .parse(response.json())
    .items.find((option) => option.name === roleName);
  if (!found) throw new Error(`No role named ${roleName}`);
  return found.id;
}

/** Creates a user with `roleName` in the admin's company, then signs them in (password changed). */
export async function signInWithRole(
  app: FastifyInstance,
  admin: SignedInUser,
  roleName: string,
  name = `${roleName} User`,
): Promise<SignedInUser & { id: string }> {
  const email = nextEmail(roleName.toLowerCase().replace(/\W/g, ''));
  const created = await admin.browser.post('/api/settings/users', {
    name,
    email,
    roleId: await roleIdByName(admin, roleName),
    temporaryPassword: TEMPORARY_PASSWORD,
  });
  expectStatus(created, 201);
  const { id } = companyUserSchema.parse(created.json());

  const browser = new Browser(app);
  expectStatus(await browser.post(authUrl('login'), { email, password: TEMPORARY_PASSWORD }), 200);
  const changed = await browser.post(authUrl('changePassword'), {
    currentPassword: TEMPORARY_PASSWORD,
    newPassword: TEST_PASSWORD,
  });
  expectStatus(changed, 200);
  return {
    id,
    browser,
    email,
    password: TEST_PASSWORD,
    session: changed.json<SessionResponse>(),
  };
}
