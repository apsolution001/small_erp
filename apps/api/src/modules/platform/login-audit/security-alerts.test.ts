/**
 * Security alerts on the test database: which failed logins make an IP alert, today's lockouts, and
 * who may read them. Each scenario has its own far-away day (service level, fixed `now`), so other
 * suites' rows never mix in.
 */
import { SECURITY_ALERT_IP_FAILURES, securityAlertsSchema } from '@erp/shared';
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
import type { PlatformServiceContext } from '../platform-common/platform-context.js';
import { getSecurityAlerts } from './security-alerts.service.js';
import {
  ipOf,
  ist,
  newAccount,
  orgEvent,
  refused,
  teamEvent,
  type Account,
} from './test-support.js';

const URL = '/api/platform/login-audit/alerts';

describe.skipIf(testDatabaseUrl() === null)('security alerts (needs the test database)', () => {
  let tdb: TestDatabase;
  let app: FastifyInstance;
  let team: SignedInPlatformUser;
  let a: Account;

  beforeAll(async () => {
    tdb = await acquireTestDatabase();
    app = await buildTestApp({ env: { RATE_LIMIT_MAX: '100000' }, deps: { db: tdb.handle } });
    await app.ready();
    team = await signInPlatformUser(app, { name: 'Alerts Team Lead' });
    a = await newAccount(app, 'Alerts Co', 'Asha Alerts');
  }, DB_HOOK_TIMEOUT_MS);

  afterAll(async () => {
    await app.close();
    await tdb.release();
  });

  const alertsOn = (day: string) => {
    const ctx: PlatformServiceContext = {
      db: tdb.db,
      now: ist(day, '18:00:00'),
      today: day,
      platformUserId: team.id,
      actor: { platformUserId: team.id, client: { ip: null, userAgent: null, requestId: null } },
    };
    return getSecurityAlerts(ctx);
  };

  async function failures(
    count: number,
    ip: string,
    at: Date,
    options: { reason?: string; email?: (n: number) => string } = {},
  ) {
    const { reason = 'unknown_email', email = () => 'one@example.com' } = options;
    for (let n = 0; n < count; n += 1) {
      const changes = refused(reason, email(n));
      await orgEvent(tdb.db, null, { action: 'auth.login.failed', at, ip, changes });
    }
  }

  it('401 without a platform session and with an organization session', async () => {
    expect((await app.inject({ method: 'GET', url: URL })).statusCode).toBe(401);
    expect((await a.browser.get(URL)).statusCode).toBe(401);
    const allowed = await team.browser.get(URL);
    expect(allowed.statusCode).toBe(200);
    securityAlertsSchema.parse(allowed.json());
  });

  it('an address alerts from the limit on, counting organizations and the team together', async () => {
    const day = '2031-03-01';
    const below = ipOf('ab01', 1);
    const reached = ipOf('ab01', 2);
    await failures(SECURITY_ALERT_IP_FAILURES - 1, below, ist(day));
    await failures(SECURITY_ALERT_IP_FAILURES - 1, reached, ist(day), {
      email: (n) => `user${String(n % 3)}@example.com`,
    });
    await teamEvent(tdb.db, null, {
      action: 'platform.auth.login.failed',
      at: ist(day, '15:00:00'),
      ip: reached,
      changes: refused('wrong_password', 'team@example.com'),
    });
    const { ips } = await alertsOn(day);
    expect(ips.total).toBe(1);
    expect(ips.items).toEqual([
      {
        ip: reached,
        failed: SECURITY_ALERT_IP_FAILURES,
        emails: 4,
        lastAt: ist(day, '15:00:00').toISOString(),
      },
    ]);
  });

  it('other days (India), and right passwords that were refused, do not count', async () => {
    const day = '2031-03-10';
    const late = ipOf('ab02', 1);
    await failures(SECURITY_ALERT_IP_FAILURES - 1, late, ist(day, '00:00:00'));
    await failures(1, late, ist('2031-03-09', '23:59:59'));
    await failures(1, late, ist('2031-03-11', '00:00:00'));
    await failures(SECURITY_ALERT_IP_FAILURES, ipOf('ab02', 2), ist(day), {
      reason: 'account_disabled',
    });
    await failures(SECURITY_ALERT_IP_FAILURES, ipOf('ab02', 3), ist(day), {
      reason: 'organization_suspended',
    });
    expect((await alertsOn(day)).ips).toEqual({ total: 0, items: [] });
  });

  it('lists the lockouts of the day with their account, newest first', async () => {
    const day = '2031-03-20';
    const lockout = { action: 'auth.lockout.engaged', ip: ipOf('ab03') };
    const known = await orgEvent(tdb.db, a.companyId, {
      ...lockout,
      at: ist(day, '09:00:00'),
      entityType: 'user',
      entityId: a.userId,
      changes: refused('wrong_password', a.email),
    });
    const unknown = await orgEvent(tdb.db, null, {
      ...lockout,
      at: ist(day, '10:00:00'),
      changes: refused('unknown_email', 'nobody@example.com'),
    });
    await orgEvent(tdb.db, null, { ...lockout, at: ist('2031-03-21') });
    const { lockouts } = await alertsOn(day);
    expect(lockouts.total).toBe(2);
    expect(lockouts.items.map((row) => row.id)).toEqual([unknown, known]);
    expect(lockouts.items[0]).toMatchObject({ user: null, typedEmail: 'nobody@example.com' });
    expect(lockouts.items[1]).toMatchObject({
      user: { email: a.email },
      organization: { id: a.companyId },
    });
  });
});
