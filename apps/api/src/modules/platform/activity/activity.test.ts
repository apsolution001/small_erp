/** Team activity log on the test database: who may read it, what is left out, and every filter. */
import { platformActivityListResponseSchema } from '@erp/shared';
import type { FastifyInstance } from 'fastify';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  signInPlatformUser,
  type SignedInPlatformUser,
} from '../../../core/platform/test-support.js';
import { buildTestApp } from '../../../core/testing.js';
import {
  acquireTestDatabase,
  DB_HOOK_TIMEOUT_MS,
  testDatabaseUrl,
  type TestDatabase,
} from '../../../db/testing/test-database.js';
import { ist, newAccount, teamEvent, type Account } from '../login-audit/test-support.js';

const URL = '/api/platform/activity';

describe.skipIf(testDatabaseUrl() === null)('team activity log (needs the test database)', () => {
  let tdb: TestDatabase;
  let app: FastifyInstance;
  let asha: SignedInPlatformUser;
  let bala: SignedInPlatformUser;
  let org: Account;

  beforeAll(async () => {
    tdb = await acquireTestDatabase();
    app = await buildTestApp({ env: { RATE_LIMIT_MAX: '100000' }, deps: { db: tdb.handle } });
    await app.ready();
    asha = await signInPlatformUser(app, { name: 'Asha Activity' });
    bala = await signInPlatformUser(app, { name: 'Bala Activity' });
    org = await newAccount(app, 'Activity Co', 'Org Admin');
  }, DB_HOOK_TIMEOUT_MS);

  afterAll(async () => {
    await app.close();
    await tdb.release();
  });

  async function list(query: Record<string, string>) {
    const response = await asha.browser.get(`${URL}?${new URLSearchParams(query).toString()}`);
    expect(response.statusCode, response.body).toBe(200);
    return platformActivityListResponseSchema.parse(response.json());
  }

  it('401 without a platform session and with an organization session', async () => {
    expect((await app.inject({ method: 'GET', url: URL })).statusCode).toBe(401);
    expect((await org.browser.get(URL)).statusCode).toBe(401);
  });

  it('shows a real action with its member, organization and sentence', async () => {
    const suspended = await asha.browser.post(
      `/api/platform/organizations/${org.companyId}/suspend`,
      { reason: 'Activity test' },
    );
    expect(suspended.statusCode).toBe(200);
    const page = await list({ companyId: org.companyId });
    expect(page.items[0]).toMatchObject({
      member: { id: asha.id, name: 'Asha Activity' },
      organization: { id: org.companyId, name: 'Activity Co' },
      summary: 'Suspended: Activity test',
      outcome: 'success',
    });
  });

  it('leaves logins out, keeps password changes, and shows a system row without a member', async () => {
    const day = '2032-01-10';
    const range = { from: day, to: day };
    for (const action of ['login.success', 'login.failed', 'lockout.engaged', 'logout']) {
      await teamEvent(tdb.db, asha.id, { action: `platform.auth.${action}`, at: ist(day) });
    }
    const password = await teamEvent(tdb.db, asha.id, {
      action: 'platform.auth.password.changed',
      at: ist(day, '10:00:00'),
    });
    const system = await teamEvent(tdb.db, null, {
      action: 'platform.payment.create',
      at: ist(day, '11:00:00'),
      changes: { number: { to: 'SUB-0132-0001' }, amount: { to: '100.00' } },
    });
    const page = await list(range);
    expect(page.items.map((row) => row.id)).toEqual([system, password]);
    expect(page.total).toBe(2);
    expect(page.items[0]?.member).toBeNull();
  });

  it('filters by member, type and India day', async () => {
    const day = '2032-02-10';
    const range = { from: day, to: day };
    const add = (memberId: string, action: string, at: Date) =>
      teamEvent(tdb.db, memberId, { action, at });
    const first = await add(asha.id, 'platform.organization.unsuspend', ist(day, '00:00:00'));
    const user = await add(bala.id, 'platform.organization_user.logout', ist(day, '12:00:00'));
    const last = await add(bala.id, 'platform.user.logout', ist(day, '23:59:59'));
    await add(asha.id, 'platform.user.logout', ist('2032-02-09', '23:59:59'));
    await add(asha.id, 'platform.user.logout', ist('2032-02-11', '00:00:00'));

    const ids = async (query: Record<string, string>) =>
      (await list({ ...range, ...query })).items.map((row) => row.id);
    expect(await ids({})).toEqual([last, user, first]);
    expect(await ids({ memberId: bala.id })).toEqual([last, user]);
    expect(await ids({ type: 'organizations' })).toEqual([first]);
    expect(await ids({ type: 'users' })).toEqual([user]);
    expect(await ids({ type: 'team' })).toEqual([last]);
    expect(await ids({ page: '2', pageSize: '2' })).toEqual([first]);
  });

  it('refuses an end date before the start date', async () => {
    const response = await asha.browser.get(`${URL}?from=2032-02-10&to=2032-02-09`);
    expect(response.statusCode).toBe(400);
  });
});
