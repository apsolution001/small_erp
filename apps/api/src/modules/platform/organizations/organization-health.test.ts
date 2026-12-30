/**
 * Usage and health on the test database: "at risk" from the last use of any user, the list filter
 * and sort, the dashboard count, the organization page, and what keeps the last use.
 */
import {
  AT_RISK_DAYS,
  organizationDetailSchema,
  organizationListResponseSchema,
  platformDashboardSchema,
} from '@erp/shared';
import { eq } from 'drizzle-orm';
import type { FastifyInstance } from 'fastify';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { authUrl } from '../../../core/auth/test-support.js';
import {
  signInPlatformUser,
  type SignedInPlatformUser,
} from '../../../core/platform/test-support.js';
import { buildTestApp } from '../../../core/testing.js';
import { companies, companySubscriptions, session, user } from '../../../db/schema/index.js';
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

const ORGS = '/api/platform/organizations';
const daysAgo = (days: number) => new Date(Date.now() - days * 24 * 60 * 60_000);

describe.skipIf(testDatabaseUrl() === null)('organization health (needs the test database)', () => {
  let tdb: TestDatabase;
  let app: FastifyInstance;
  let team: SignedInPlatformUser;
  let a: SignedInUser;
  let aStaff: SignedInUser & { id: string };
  let b: SignedInUser;

  beforeAll(async () => {
    tdb = await acquireTestDatabase();
    app = await buildTestApp({ env: { RATE_LIMIT_MAX: '100000' }, deps: { db: tdb.handle } });
    await app.ready();
    team = await signInPlatformUser(app);
    a = await signUpAdmin(app, 'Health A Steel');
    aStaff = await signInWithRole(app, a, 'Staff', 'Health Staff');
    b = await signUpAdmin(app, 'Health B Plastics');
  }, DB_HOOK_TIMEOUT_MS);

  afterAll(async () => {
    await app.close();
    await tdb.release();
  });

  const seen = (userId: string, at: Date | null) =>
    tdb.db.update(user).set({ lastSeenAt: at }).where(eq(user.id, userId));
  async function lastSeen(userId: string): Promise<Date | null> {
    const [row] = await tdb.db
      .select({ at: user.lastSeenAt })
      .from(user)
      .where(eq(user.id, userId));
    return row?.at ?? null;
  }
  const list = async (query: string) =>
    organizationListResponseSchema.parse((await team.browser.get(`${ORGS}?${query}`)).json()).items;
  const healthOf = async (id: string) =>
    (await list('q=Health&pageSize=100')).find((row) => row.id === id)?.health;
  const atRisk = async () =>
    platformDashboardSchema.parse((await team.browser.get('/api/platform/dashboard')).json())
      .atRisk;

  beforeEach(async () => {
    for (const id of [a.session.user.id, aStaff.id, b.session.user.id]) await seen(id, new Date());
  });

  it('a login records the use', async () => {
    const fresh = await signUpAdmin(app, 'Fresh Works');
    const at = await lastSeen(fresh.session.user.id);
    expect(Date.now() - (at?.getTime() ?? 0)).toBeLessThan(60_000);
  });

  it('using the app records it again, and it survives a logout', async () => {
    await seen(aStaff.id, daysAgo(20));
    await tdb.db
      .update(session)
      .set({ lastSeenAt: daysAgo(1) })
      .where(eq(session.userId, aStaff.id));
    expect((await aStaff.browser.get(authUrl('session'))).statusCode).toBe(200);
    const used = await lastSeen(aStaff.id);
    expect(used?.getTime()).toBeGreaterThan(Date.now() - 60_000);
    await tdb.db.delete(session).where(eq(session.userId, aStaff.id));
    const row = (await list('q=Health A')).find((r) => r.id === a.session.company.id);
    expect(row?.lastUsedAt).not.toBeNull();
  });

  it('at risk only when no user used it for the whole period; filter, sort and dashboard agree', async () => {
    const before = await atRisk();
    await seen(b.session.user.id, daysAgo(AT_RISK_DAYS + 1));
    await seen(a.session.user.id, daysAgo(AT_RISK_DAYS + 5));
    expect(await healthOf(b.session.company.id)).toBe('at_risk');
    // A's staff member used it today.
    expect(await healthOf(a.session.company.id)).toBe('healthy');
    expect((await list('q=Health&health=at_risk')).map((row) => row.id)).toEqual([
      b.session.company.id,
    ]);
    expect((await list('q=Health&sort=lastUsedAt')).map((row) => row.id)).toEqual([
      b.session.company.id,
      a.session.company.id,
    ]);
    expect(await atRisk()).toBe(before + 1);
    await seen(b.session.user.id, daysAgo(AT_RISK_DAYS - 1));
    expect(await healthOf(b.session.company.id)).toBe('healthy');
  });

  it('never used: counted from the day the organization was created', async () => {
    const id = b.session.company.id;
    await seen(b.session.user.id, null);
    expect(await healthOf(id)).toBe('healthy');
    await tdb.db
      .update(companies)
      .set({ createdAt: daysAgo(AT_RISK_DAYS + 1) })
      .where(eq(companies.id, id));
    expect(await healthOf(id)).toBe('at_risk');
    await tdb.db.update(companies).set({ createdAt: new Date() }).where(eq(companies.id, id));
  });

  it('a suspended organization has no health', async () => {
    const suspend = (at: Date | null) =>
      tdb.db
        .update(companySubscriptions)
        .set({ suspendedAt: at, suspendedReason: at === null ? null : 'test' })
        .where(eq(companySubscriptions.companyId, b.session.company.id));
    await seen(b.session.user.id, daysAgo(AT_RISK_DAYS + 1));
    await suspend(new Date());
    try {
      expect(await healthOf(b.session.company.id)).toBeNull();
    } finally {
      await suspend(null);
    }
  });

  it('organization page: active users and recent records', async () => {
    await seen(a.session.user.id, daysAgo(40));
    const customer = await a.browser.post('/api/masters/customers', {
      code: 'HLT-1',
      name: 'Health Customer',
      billing: { address: '1 Main Road', city: 'Pune', stateCode: '27', pincode: '411001' },
    });
    expect(customer.statusCode).toBe(201);
    const detail = organizationDetailSchema.parse(
      (await team.browser.get(`${ORGS}/${a.session.company.id}`)).json(),
    );
    expect(detail.usage).toMatchObject({ health: 'healthy', activeUsers: 1 });
    expect(detail.recordCounts.find((c) => c.key === 'customers')).toMatchObject({
      count: 1,
      recent: 1,
    });
  });
});
