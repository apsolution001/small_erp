/**
 * Emails sent per organization and user, as the Cipherverse team sees them: only the
 * organization's own rows, India months, Cipherverse's emails apart, and platform access only.
 */
import { emailUsageSchema, organizationListResponseSchema, type EmailUsageKind } from '@erp/shared';
import type { FastifyInstance } from 'fastify';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  signInPlatformUser,
  type SignedInPlatformUser,
} from '../../../core/platform/test-support.js';
import { buildTestApp } from '../../../core/testing.js';
import { emailUsage } from '../../../db/schema/index.js';
import {
  acquireTestDatabase,
  DB_HOOK_TIMEOUT_MS,
  testDatabaseUrl,
  type TestDatabase,
} from '../../../db/testing/test-database.js';
import {
  signInWithRole,
  signUpAdmin,
  type SignedInUser,
} from '../../settings/users/test-support.js';
import { addMonths, monthStart } from './email-usage.repo.js';
import { toUsageUsers } from './email-usage.service.js';

const UNKNOWN_ID = '0b9a4c8e-6c2f-4f7e-9d43-0f6a3c1d2e5b';
const usageUrl = (id: string) => `/api/platform/organizations/${id}/email-usage`;

describe('months', () => {
  it('start at midnight in India and roll over the year', () => {
    expect(monthStart('2026-12')).toEqual(new Date('2026-11-30T18:30:00Z'));
    expect(addMonths('2026-12', 1)).toBe('2027-01');
    expect(addMonths('2027-01', -11)).toBe('2026-02');
  });
});

describe('senders', () => {
  it('one row per user, most emails first, automatic last', () => {
    const users = toUsageUsers([
      { userId: null, name: null, kind: 'LOW_STOCK_ALERT', count: 9 },
      { userId: 'u1', name: 'Asha', kind: 'INVOICE', count: 1 },
      { userId: 'u2', name: 'Ravi', kind: 'INVOICE', count: 2 },
      { userId: 'u2', name: 'Ravi', kind: 'PAYMENT_REMINDER', count: 3 },
    ]);
    expect(users.map((user) => [user.name, user.total])).toEqual([
      ['Ravi', 5],
      ['Asha', 1],
      [null, 9],
    ]);
    expect(users[0]?.counts).toEqual({ INVOICE: 2, PAYMENT_REMINDER: 3, LOW_STOCK_ALERT: 0 });
  });
});

describe.skipIf(testDatabaseUrl() === null)('email usage (needs the test database)', () => {
  let tdb: TestDatabase;
  let app: FastifyInstance;
  let team: SignedInPlatformUser;
  let a: SignedInUser;
  let b: SignedInUser;
  let staff: SignedInUser & { id: string };

  beforeAll(async () => {
    tdb = await acquireTestDatabase();
    app = await buildTestApp({ env: { RATE_LIMIT_MAX: '100000' }, deps: { db: tdb.handle } });
    await app.ready();
    team = await signInPlatformUser(app);
    a = await signUpAdmin(app, 'Usage Company A');
    b = await signUpAdmin(app, 'Usage Company B');
    staff = await signInWithRole(app, a, 'Staff', 'Usage Staff');
    const now = new Date();
    await count(a, 'INVOICE', staff.id, now);
    await count(a, 'PAYMENT_REMINDER', staff.id, now);
    await count(a, 'LOW_STOCK_ALERT', null, now);
    await count(a, 'PASSWORD_RESET', staff.id, now);
    await count(a, 'BILLING', null, now);
    await count(b, 'INVOICE', null, now);
  }, DB_HOOK_TIMEOUT_MS);

  afterAll(async () => {
    await app.close();
    await tdb.release();
  });

  async function count(
    of: SignedInUser,
    kind: EmailUsageKind,
    userId: string | null,
    sentAt: Date,
  ): Promise<void> {
    await tdb.db
      .insert(emailUsage)
      .values({ companyId: of.session.company.id, kind, userId, sentAt });
  }

  async function usage(of: SignedInUser, query = '') {
    const response = await team.browser.get(`${usageUrl(of.session.company.id)}${query}`);
    expect(response.statusCode, response.body).toBe(200);
    return emailUsageSchema.parse(response.json());
  }

  it('counts the own emails per user and keeps the Cipherverse ones apart', async () => {
    const answer = await usage(a);
    expect(answer.users).toEqual([
      {
        userId: staff.id,
        name: 'Usage Staff',
        counts: { INVOICE: 1, PAYMENT_REMINDER: 1, LOW_STOCK_ALERT: 0 },
        total: 2,
      },
      {
        userId: null,
        name: null,
        counts: { INVOICE: 0, PAYMENT_REMINDER: 0, LOW_STOCK_ALERT: 1 },
        total: 1,
      },
    ]);
    expect(answer.months).toHaveLength(12);
    expect(answer.months[0]).toEqual({ month: answer.month, organization: 3, cipherverse: 2 });
    expect(answer.months[1]).toMatchObject({ organization: 0, cipherverse: 0 });
  });

  it('puts an email in its India month', async () => {
    const { month } = await usage(a);
    const last = addMonths(month, -1);
    await count(a, 'INVOICE', staff.id, new Date(monthStart(month).getTime() - 1000));
    const answer = await usage(a, `?month=${last}`);
    expect(answer.month).toBe(last);
    expect(answer.users.map((user) => user.total)).toEqual([1]);
    expect(answer.months[1]).toEqual({ month: last, organization: 1, cipherverse: 0 });
  });

  it("the organization list shows each organization's own count of this month", async () => {
    const response = await team.browser.get('/api/platform/organizations?q=Usage&pageSize=100');
    const { items } = organizationListResponseSchema.parse(response.json());
    const counts = new Map(items.map((row) => [row.name, row.emailsThisMonth]));
    expect(counts.get('Usage Company A')).toBe(3);
    expect(counts.get('Usage Company B')).toBe(1);
  });

  it('refuses an organization user, an unknown organization and a wrong month', async () => {
    const own = usageUrl(a.session.company.id);
    expect((await a.browser.get(own)).statusCode).toBe(401);
    expect((await app.inject({ method: 'GET', url: own })).statusCode).toBe(401);
    expect((await team.browser.get(usageUrl(UNKNOWN_ID))).statusCode).toBe(404);
    expect((await team.browser.get(`${own}?month=2026-13`)).statusCode).toBe(400);
  });
});
