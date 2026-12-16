/**
 * Master admin login audit list (`GET /api/platform/login-audit`) on the test database: newest
 * first with an id tie-break, paging across the organization + team union, the India-day range and
 * its defaults, every filter (organization, source, result, search, IP) and the row shapes.
 *
 * Every scenario writes its rows on its own 2029 date with its own IP tag (test-support.ts), far
 * from the rows the sign-ups write today, so scenarios never see each other's rows.
 */
import { addDaysIso, indiaToday, type PlatformLoginAuditListResponse } from '@erp/shared';
import type { FastifyInstance } from 'fastify';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { emailFingerprint } from '../../../core/audit/audit.js';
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
import {
  CHROME_WINDOWS_UA,
  errorCode,
  fetchLoginAudit,
  idsOf,
  ipOf,
  ipTag,
  ist,
  LOGIN_AUDIT_URL,
  newAccount,
  orgEvent,
  refused,
  sorted,
  teamEvent,
  type Account,
  type EventInput,
} from './test-support.js';

describe.skipIf(testDatabaseUrl() === null)(
  'platform login audit list (needs the test database)',
  () => {
    let tdb: TestDatabase;
    let app: FastifyInstance;
    let team: SignedInPlatformUser;
    let a: Account;
    let b: Account;

    beforeAll(async () => {
      tdb = await acquireTestDatabase();
      app = await buildTestApp({ env: { RATE_LIMIT_MAX: '100000' }, deps: { db: tdb.handle } });
      await app.ready();
      team = await signInPlatformUser(app, { name: 'Audit Team Lead' });
      a = await newAccount(app, 'Login Audit A', 'Asha Loginaudit');
      b = await newAccount(app, 'Login Audit B', 'Bala Loginaudit');
    }, DB_HOOK_TIMEOUT_MS);

    afterAll(async () => {
      await app.close();
      await tdb.release();
    });

    const org = (companyId: string | null, input: EventInput) => orgEvent(tdb.db, companyId, input);
    const teamRow = (platformUserId: string | null, input: EventInput) =>
      teamEvent(tdb.db, platformUserId, input);
    const list = (query: Record<string, string | number>) => fetchLoginAudit(team.browser, query);

    it('newest first, id breaking ties, pages without overlap or gap across org + team', async () => {
      const day = '2029-01-10';
      const tag = 'pa01';
      const same = ist(day, '10:00:00');
      const written: { id: string; at: Date }[] = [];
      const orgTimes = [same, same, ist(day, '08:00:00'), ist(day, '23:00:00')];
      for (const [n, at] of orgTimes.entries()) {
        const id = await org(a.companyId, {
          action: 'auth.login.success',
          at,
          userId: a.userId,
          ip: ipOf(tag, n),
        });
        written.push({ id, at });
      }
      const teamTimes = [same, ist(day, '09:00:00'), ist(day, '00:00:00')];
      for (const [n, at] of teamTimes.entries()) {
        const id = await teamRow(team.id, {
          action: 'platform.auth.login.success',
          at,
          ip: ipOf(tag, 10 + n),
        });
        written.push({ id, at });
      }
      const expected = [...written]
        .sort((x, y) => y.at.getTime() - x.at.getTime() || (x.id > y.id ? -1 : 1))
        .map((row) => row.id);

      const query = { from: day, to: day, ip: ipTag(tag) };
      const all = await list({ ...query, pageSize: 100 });
      expect(all.total).toBe(7);
      expect(idsOf(all)).toEqual(expected);
      expect(all.items.filter((row) => row.source === 'team')).toHaveLength(3);

      const pages: PlatformLoginAuditListResponse[] = [];
      for (const page of [1, 2, 3]) pages.push(await list({ ...query, page, pageSize: 3 }));
      expect(pages.map((p) => p.items.length)).toEqual([3, 3, 1]);
      expect(pages.every((p) => p.total === 7)).toBe(true);
      expect(pages.flatMap(idsOf)).toEqual(expected);
      expect((await list({ ...query, page: 4, pageSize: 3 })).items).toEqual([]);
    });

    it('range: default today and the 6 days before (India); only `to`; only `from`; from > to', async () => {
      const today = indiaToday(new Date());
      const plain = await list({});
      expect({ from: plain.from, to: plain.to }).toEqual({
        from: addDaysIso(today, -6),
        to: today,
      });

      const onlyTo = await list({ to: '2029-02-20' });
      expect({ from: onlyTo.from, to: onlyTo.to }).toEqual({
        from: '2029-02-14',
        to: '2029-02-20',
      });

      const onlyFrom = await list({ from: '2026-01-01' });
      expect({ from: onlyFrom.from, to: onlyFrom.to }).toEqual({ from: '2026-01-01', to: today });

      const reversed = await team.browser.get(`${LOGIN_AUDIT_URL}?from=2029-02-10&to=2029-02-09`);
      expect(reversed.statusCode).toBe(400);
      expect(errorCode(reversed)).toBe('validation_failed');
      const badOrg = await team.browser.get(`${LOGIN_AUDIT_URL}?companyId=not-a-uuid`);
      expect(badOrg.statusCode).toBe(400);
    });

    it('a day runs from 00:00 to 23:59:59.999 India time, both ends', async () => {
      const day = '2029-03-10';
      const tag = 'da01';
      const event = (at: Date, n: number) =>
        org(a.companyId, { action: 'auth.login.success', at, userId: a.userId, ip: ipOf(tag, n) });
      await event(new Date('2029-03-09T18:29:59.999Z'), 1); // 23:59:59.999 IST on the 9th
      const first = await event(new Date('2029-03-09T18:30:00.000Z'), 2); // 00:00 IST on the 10th
      const last = await event(ist(day, '23:59:00'), 3);
      await event(new Date('2029-03-10T18:30:00.000Z'), 4); // 00:00 IST on the 11th
      const lastTeam = await teamRow(team.id, {
        action: 'platform.auth.login.success',
        at: ist(day, '23:59:59'),
        ip: ipOf(tag, 5),
      });

      const page = await list({ from: day, to: day, ip: ipTag(tag) });
      expect(sorted(idsOf(page))).toEqual(sorted([first, last, lastTeam]));
      expect(page.total).toBe(3);
    });

    describe('filters', () => {
      const day = '2029-04-05';
      const tag = 'fa01';
      const ids: Record<string, string> = {};

      beforeAll(async () => {
        const at = (time: string) => ist(day, time);
        const ip = ipOf(tag);
        const byA = { userId: a.userId, ip };
        const onA = { entityType: 'user', entityId: a.userId, ip };
        const aFailed = refused('wrong_password', a.email);
        const ghost = refused('unknown_email', 'ghost.fa01@example.com');
        ids.aSuccess = await org(a.companyId, {
          action: 'auth.login.success',
          at: at('09:00:00'),
          ...byA,
        });
        ids.aSignup = await org(a.companyId, {
          action: 'auth.signup',
          at: at('08:00:00'),
          ...byA,
          entityType: 'company',
          entityId: a.companyId,
        });
        ids.aFailed = await org(a.companyId, {
          action: 'auth.login.failed',
          at: at('10:00:00'),
          outcome: 'failed',
          changes: aFailed,
          ...onA,
        });
        ids.aLocked = await org(a.companyId, {
          action: 'auth.lockout.engaged',
          at: at('10:00:01'),
          changes: aFailed,
          ...onA,
        });
        ids.aLogout = await org(a.companyId, { action: 'auth.logout', at: at('11:00:00'), ...byA });
        ids.bSuccess = await org(b.companyId, {
          action: 'auth.login.success',
          at: at('09:30:00'),
          userId: b.userId,
          ip,
        });
        ids.bFailed = await org(b.companyId, {
          action: 'auth.login.failed',
          at: at('09:40:00'),
          outcome: 'failed',
          changes: refused('wrong_password', b.email),
          entityType: 'user',
          entityId: b.userId,
          ip,
        });
        ids.anonFailed = await org(null, {
          action: 'auth.login.failed',
          at: at('12:00:00'),
          outcome: 'failed',
          changes: refused('unknown_email', 'nobody.fa01@example.com'),
          ip,
        });
        ids.teamSuccess = await teamRow(team.id, {
          action: 'platform.auth.login.success',
          at: at('07:00:00'),
          ip,
        });
        ids.teamFailed = await teamRow(null, {
          action: 'platform.auth.login.failed',
          at: at('07:10:00'),
          outcome: 'failed',
          changes: ghost,
          ip,
        });
        ids.teamLocked = await teamRow(null, {
          action: 'platform.auth.lockout.engaged',
          at: at('07:10:01'),
          changes: ghost,
          ip,
        });
        ids.teamLogout = await teamRow(team.id, {
          action: 'platform.auth.logout',
          at: at('13:00:00'),
          ip,
        });
      });

      const pick = (...keys: string[]) => sorted(keys.map((key) => ids[key] ?? key));
      const filtered = (query: Record<string, string>) =>
        list({ from: day, to: day, ip: ipTag(tag), pageSize: 100, ...query });

      it('no filter: every event, logouts included', async () => {
        const page = await filtered({});
        expect(page.total).toBe(Object.keys(ids).length);
        expect(page.items.filter((row) => row.result === 'logout')).toHaveLength(2);
      });

      it('companyId: that organization only (no team, no anonymous, no other one)', async () => {
        const page = await filtered({ companyId: a.companyId });
        expect(sorted(idsOf(page))).toEqual(
          pick('aSuccess', 'aSignup', 'aFailed', 'aLocked', 'aLogout'),
        );
        expect(page.items.every((row) => row.organization?.id === a.companyId)).toBe(true);
      });

      it('source: team rows only, or organization rows only', async () => {
        const teamOnly = await filtered({ source: 'team' });
        expect(sorted(idsOf(teamOnly))).toEqual(
          pick('teamSuccess', 'teamFailed', 'teamLocked', 'teamLogout'),
        );
        expect(
          teamOnly.items.every((row) => row.source === 'team' && row.organization === null),
        ).toBe(true);
        const orgOnly = await filtered({ source: 'organization' });
        expect(sorted(idsOf(orgOnly))).toEqual(
          pick(
            'aSuccess',
            'aSignup',
            'aFailed',
            'aLocked',
            'aLogout',
            'bSuccess',
            'bFailed',
            'anonFailed',
          ),
        );
        expect(orgOnly.items.every((row) => row.source === 'organization')).toBe(true);
      });

      it('source=team with a companyId: nothing', async () => {
        const page = await filtered({ source: 'team', companyId: a.companyId });
        expect(page.items).toEqual([]);
        expect(page.total).toBe(0);
      });

      it('result: success includes sign-ups; failed; locked; logouts only without one', async () => {
        const success = await filtered({ result: 'success' });
        expect(sorted(idsOf(success))).toEqual(
          pick('aSuccess', 'aSignup', 'bSuccess', 'teamSuccess'),
        );
        expect(success.items.find((row) => row.id === ids.aSignup)?.reasonLabel).toBe(
          'Signed up (new organization)',
        );
        const failed = await filtered({ result: 'failed' });
        expect(sorted(idsOf(failed))).toEqual(
          pick('aFailed', 'bFailed', 'anonFailed', 'teamFailed'),
        );
        const locked = await filtered({ result: 'locked' });
        expect(sorted(idsOf(locked))).toEqual(pick('aLocked', 'teamLocked'));
        for (const page of [success, failed, locked]) {
          expect(page.items.some((row) => row.result === 'logout')).toBe(false);
        }
        const logoutFilter = await team.browser.get(`${LOGIN_AUDIT_URL}?result=logout`);
        expect(logoutFilter.statusCode).toBe(400);
      });
    });

    describe('search and IP', () => {
      const day = '2029-05-05';
      const tag = 'sa01';
      const ids: Record<string, string> = {};

      beforeAll(async () => {
        const at = ist(day);
        const ip = ipOf(tag);
        ids.a = await org(a.companyId, {
          action: 'auth.login.success',
          at,
          userId: a.userId,
          ip,
        });
        ids.b = await org(b.companyId, {
          action: 'auth.login.success',
          at,
          userId: b.userId,
          ip,
        });
        ids.team = await teamRow(team.id, { action: 'platform.auth.login.success', at, ip });
        const anonymous = (email: string) =>
          org(null, {
            action: 'auth.login.failed',
            at,
            outcome: 'failed',
            changes: refused('unknown_email', email),
            ip,
          });
        ids.underscore = await anonymous('under_score.sa01@example.com');
        ids.underscoreLookalike = await anonymous('underXscore.sa01@example.com');
        ids.percent = await anonymous('per%cent.sa01@example.com');
        ids.percentLookalike = await anonymous('perXXcent.sa01@example.com');
      });

      const searched = async (search: string) =>
        sorted(idsOf(await list({ from: day, to: day, ip: ipTag(tag), search })));
      const pick = (...keys: string[]) => sorted(keys.map((key) => ids[key] ?? key));

      it('by the user’s name and email, case-insensitive', async () => {
        expect(await searched('ASHA loginAUDIT')).toEqual(pick('a'));
        expect(await searched(a.email.toUpperCase())).toEqual(pick('a'));
        expect(await searched('bala')).toEqual(pick('b'));
        expect(await searched('audit team lead')).toEqual(pick('team'));
        expect(await searched(team.email.toUpperCase())).toEqual(pick('team'));
      });

      it('by the typed email; % and _ are matched literally', async () => {
        expect(await searched('UNDER_SCORE.SA01')).toEqual(pick('underscore'));
        expect(await searched('per%cent')).toEqual(pick('percent'));
        expect(await searched('%')).toEqual(pick('percent'));
        expect(await searched('sa01@example.com')).toEqual(
          pick('underscore', 'underscoreLookalike', 'percent', 'percentLookalike'),
        );
        expect(await searched('no-such-person')).toEqual([]);
      });

      it('by part of the IP address, case-insensitive', async () => {
        const ipDay = '2029-05-06';
        const ipTagged = 'ia01';
        const at = ist(ipDay);
        const first = await org(a.companyId, {
          action: 'auth.login.success',
          at,
          userId: a.userId,
          ip: `${ipTag(ipTagged)}15`,
        });
        const second = await org(a.companyId, {
          action: 'auth.login.success',
          at,
          userId: a.userId,
          ip: `${ipTag(ipTagged)}25`,
        });
        const byIp = (ip: string) => list({ from: ipDay, to: ipDay, ip });
        expect(idsOf(await byIp(`${ipTag(ipTagged)}1`))).toEqual([first]);
        expect(sorted(idsOf(await byIp(`DB8:${ipTagged.toUpperCase()}::`)))).toEqual(
          sorted([first, second]),
        );
        expect(idsOf(await byIp('198.51.100.'))).toEqual([]);
      });
    });

    it('row shapes', async () => {
      const day = '2029-06-06';
      const tag = 'ra01';
      const ip = ipOf(tag);
      const known = await org(a.companyId, {
        action: 'auth.login.failed',
        at: ist(day, '10:00:00'),
        outcome: 'failed',
        entityType: 'user',
        entityId: a.userId,
        changes: refused('wrong_password', 'Typed.By.Hand@example.com'),
        ip,
        userAgent: CHROME_WINDOWS_UA,
      });
      const unknown = await org(null, {
        action: 'auth.login.failed',
        at: ist(day, '10:01:00'),
        outcome: 'failed',
        changes: refused('unknown_email', 'stranger.ra01@example.com'),
        ip,
      });
      // Written before 2026-12-16: only the fingerprint of the email.
      const old = await org(null, {
        action: 'auth.login.failed',
        at: ist(day, '10:02:00'),
        outcome: 'failed',
        changes: { reason: 'unknown_email', emailSha256: emailFingerprint('old.ra01@example.com') },
        ip,
      });
      const teamLogin = await teamRow(team.id, {
        action: 'platform.auth.login.success',
        at: ist(day, '10:03:00'),
        ip,
        userAgent: CHROME_WINDOWS_UA,
      });
      const logout = await org(a.companyId, {
        action: 'auth.logout',
        at: ist(day, '10:04:00'),
        userId: a.userId,
        // Not a refused login: an email in the details is never shown.
        changes: { email: 'should.not.show@example.com' },
        ip,
      });

      const page = await list({ from: day, to: day, ip: ipTag(tag) });
      expect(page.total).toBe(5);
      const row = (id: string) => page.items.find((item) => item.id === id);
      expect(row(known)).toEqual({
        id: known,
        createdAt: ist(day, '10:00:00').toISOString(),
        source: 'organization',
        organization: { id: a.companyId, name: a.companyName },
        user: { id: a.userId, name: a.name, email: a.email },
        typedEmail: 'Typed.By.Hand@example.com',
        result: 'failed',
        reason: 'wrong_password',
        reasonLabel: 'Wrong password',
        ip,
        device: 'Chrome on Windows · desktop',
      });
      expect(row(unknown)).toMatchObject({
        source: 'organization',
        organization: null,
        user: null,
        typedEmail: 'stranger.ra01@example.com',
        reason: 'unknown_email',
        reasonLabel: 'Unknown email',
        // No user agent on the row.
        device: null,
      });
      expect(row(old)).toMatchObject({ user: null, typedEmail: null, reason: 'unknown_email' });
      expect(row(teamLogin)).toEqual({
        id: teamLogin,
        createdAt: ist(day, '10:03:00').toISOString(),
        source: 'team',
        organization: null,
        user: { id: team.id, name: team.name, email: team.email },
        typedEmail: null,
        result: 'success',
        reason: null,
        reasonLabel: 'Logged in',
        ip,
        device: 'Chrome on Windows · desktop',
      });
      expect(row(logout)).toMatchObject({
        result: 'logout',
        typedEmail: null,
        reason: null,
        reasonLabel: 'Logged out',
        device: null,
      });
    });
  },
);
