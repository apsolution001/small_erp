/**
 * Organization side of announcements on the test database: which banners a user gets (active,
 * meant for their organization, not closed by them, newest first), that nothing about other
 * organizations leaks (no audience, no chosen organizations, another organization's id is 404),
 * closing a banner for one user only (stored under the session's company), What's new, and the
 * subscription states (an expired organization can still close a banner but no other write; a
 * suspended one gets nothing).
 *
 * Needs the announcement routes registered (`platform.routes.ts`, `modules/routes.ts`) and the
 * announcement migrations applied to the test database.
 */
import { randomUUID } from 'node:crypto';
import type { FastifyInstance, LightMyRequestResponse } from 'fastify';
import { and, eq } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { authUrl, Browser } from '../../../core/auth/test-support.js';
import {
  signInPlatformUser,
  type SignedInPlatformUser,
} from '../../../core/platform/test-support.js';
import { buildTestApp } from '../../../core/testing.js';
import { withTenant } from '../../../core/tenant/with-tenant.js';
import { companySubscriptions } from '../../../db/schema/index.js';
import { announcementDismissals } from '../../../db/schema/announcements.js';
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
import {
  addDaysIso,
  apiErrorBodySchema,
  indiaToday,
  myActiveAnnouncementsSchema,
  platformAnnouncementSchema,
  sessionResponseSchema,
  whatsNewListResponseSchema,
} from '@erp/shared';

const ACTIVE = '/api/me/announcements';
const WHATS_NEW = '/api/me/announcements/whats-new';
const dismissUrl = (id: string) => `/api/me/announcements/${id}/dismiss`;
const SESSION = authUrl('session');
const DASHBOARD_LAYOUT = '/api/dashboard/layout';
const DASHBOARD_RESET = '/api/dashboard/layout/reset';
const HOUR = 60 * 60 * 1000;
const isoIn = (ms: number) => new Date(Date.now() + ms).toISOString();

describe.skipIf(testDatabaseUrl() === null)('my announcements (needs the test database)', () => {
  let tdb: TestDatabase;
  let app: FastifyInstance;
  let team: SignedInPlatformUser;
  let adminA: SignedInUser;
  let staffA: SignedInUser;
  let adminB: SignedInUser;
  const ids: Record<string, string> = {};

  async function announce(key: string, body: Record<string, unknown>): Promise<void> {
    const response = await team.browser.post('/api/platform/announcements', {
      title: key,
      message: `${key} message`,
      type: 'INFO',
      audience: 'ALL',
      ...body,
    });
    if (response.statusCode !== 201) throw new Error(`${key}: ${response.body}`);
    ids[key] = platformAnnouncementSchema.parse(response.json()).id;
  }

  const idOf = (key: string): string => {
    const id = ids[key];
    if (id === undefined) throw new Error(`No announcement ${key}`);
    return id;
  };

  async function bannerIds(user: SignedInUser): Promise<string[]> {
    const response = await user.browser.get(ACTIVE);
    expect(response.statusCode, response.body).toBe(200);
    return myActiveAnnouncementsSchema.parse(response.json()).items.map((item) => item.id);
  }

  beforeAll(async () => {
    tdb = await acquireTestDatabase();
    app = await buildTestApp({ env: { RATE_LIMIT_MAX: '100000' }, deps: { db: tdb.handle } });
    await app.ready();
    team = await signInPlatformUser(app);
    adminA = await signUpAdmin(app, 'Banner A');
    staffA = await signInWithRole(app, adminA, 'Staff');
    adminB = await signUpAdmin(app, 'Banner B');
    const a = adminA.session.company.id;
    const b = adminB.session.company.id;

    // Created oldest first, so "newest first" is the reverse of this order among active ones.
    await announce('everyone', { type: 'UPDATE', startsAt: isoIn(-3 * HOUR) });
    await announce('onlyA', {
      audience: 'SELECTED',
      organizationIds: [a],
      startsAt: isoIn(-2 * HOUR),
    });
    await announce('onlyB', {
      type: 'UPDATE',
      audience: 'SELECTED',
      organizationIds: [b],
      startsAt: isoIn(-2 * HOUR),
    });
    await announce('maintenance', { type: 'MAINTENANCE', startsAt: isoIn(-HOUR) });
    await announce('scheduled', { type: 'UPDATE', startsAt: isoIn(24 * HOUR) });
    await announce('ended', {
      type: 'UPDATE',
      startsAt: isoIn(-48 * HOUR),
      endsAt: isoIn(-24 * HOUR),
    });
  }, DB_HOOK_TIMEOUT_MS);

  afterAll(async () => {
    await app.close();
    await tdb.release();
  });

  it('shows each organization only its active announcements, newest first', async () => {
    const seenByA = await bannerIds(adminA);
    expect(seenByA).toEqual(
      expect.arrayContaining([idOf('maintenance'), idOf('onlyA'), idOf('everyone')]),
    );
    expect(seenByA).not.toContain(idOf('onlyB'));
    expect(seenByA).not.toContain(idOf('scheduled'));
    expect(seenByA).not.toContain(idOf('ended'));
    const ours = seenByA.filter((id) =>
      [idOf('maintenance'), idOf('onlyA'), idOf('everyone')].includes(id),
    );
    expect(ours).toEqual([idOf('maintenance'), idOf('onlyA'), idOf('everyone')]);

    const seenByB = await bannerIds(adminB);
    expect(seenByB).toContain(idOf('onlyB'));
    expect(seenByB).not.toContain(idOf('onlyA'));
  });

  it('never sends the audience or the chosen organizations', async () => {
    const response = await adminA.browser.get(ACTIVE);
    const raw = response.json<{ items: Record<string, unknown>[] }>();
    for (const item of raw.items) {
      expect(Object.keys(item).sort()).toEqual(
        ['endsAt', 'id', 'message', 'startsAt', 'title', 'type'].sort(),
      );
    }
    expect(response.body).not.toContain(adminB.session.company.id);
  });

  it('ignores a company id sent by the browser', async () => {
    const response = await adminA.browser.get(`${ACTIVE}?companyId=${adminB.session.company.id}`);
    expect(response.statusCode).toBe(200);
    const items = myActiveAnnouncementsSchema.parse(response.json()).items;
    expect(items.map((item) => item.id)).not.toContain(idOf('onlyB'));
  });

  it('closes a banner for that user only, stored under the session company', async () => {
    const id = idOf('everyone');
    const first = await staffA.browser.post(dismissUrl(id));
    expect(first.statusCode, first.body).toBe(204);
    // Closing twice changes nothing.
    expect((await staffA.browser.post(dismissUrl(id))).statusCode).toBe(204);

    expect(await bannerIds(staffA)).not.toContain(id);
    expect(await bannerIds(adminA)).toContain(id);
    expect(await bannerIds(adminB)).toContain(id);

    const rows = await withTenant(app.db, adminA.session.company.id, (t) =>
      t.tx
        .select()
        .from(announcementDismissals)
        .where(
          and(
            eq(announcementDismissals.companyId, t.companyId),
            eq(announcementDismissals.announcementId, id),
          ),
        ),
    );
    expect(rows).toHaveLength(1);
    expect(rows[0]?.userId).toBe(staffA.session.user.id);

    // The other organization cannot see A's dismissals through its own tenant.
    const seenFromB = await withTenant(app.db, adminB.session.company.id, (t) =>
      t.tx
        .select()
        .from(announcementDismissals)
        .where(eq(announcementDismissals.announcementId, id)),
    );
    expect(seenFromB).toHaveLength(0);
  });

  it("answers 404 when closing another organization's, a scheduled or an unknown announcement", async () => {
    expect((await adminA.browser.post(dismissUrl(idOf('onlyB')))).statusCode).toBe(404);
    expect((await adminA.browser.post(dismissUrl(idOf('scheduled')))).statusCode).toBe(404);
    expect((await adminA.browser.post(dismissUrl(randomUUID()))).statusCode).toBe(404);
    // A malformed id is 404 like an unknown one (same rule as every other module).
    expect((await adminA.browser.post(dismissUrl('not-a-uuid'))).statusCode).toBe(404);
  });

  it("lists What's new: started Update announcements for the organization, newest first", async () => {
    const response = await adminA.browser.get(`${WHATS_NEW}?page=1&pageSize=50`);
    expect(response.statusCode, response.body).toBe(200);
    const page = whatsNewListResponseSchema.parse(response.json());
    const listed = page.items.map((item) => item.id);
    expect(listed).toContain(idOf('everyone'));
    expect(listed).toContain(idOf('ended'));
    expect(listed).not.toContain(idOf('onlyB'));
    expect(listed).not.toContain(idOf('scheduled'));
    expect(listed).not.toContain(idOf('maintenance'));
    expect(listed).not.toContain(idOf('onlyA'));
    expect(page.items.every((item) => item.type === 'UPDATE')).toBe(true);
    expect(listed.indexOf(idOf('everyone'))).toBeLessThan(listed.indexOf(idOf('ended')));

    // Closing a banner does not hide it from What's new.
    const staffPage = whatsNewListResponseSchema.parse(
      (await staffA.browser.get(`${WHATS_NEW}?page=1&pageSize=50`)).json(),
    );
    expect(staffPage.items.map((item) => item.id)).toContain(idOf('everyone'));
  });

  it("pages What's new", async () => {
    const first = whatsNewListResponseSchema.parse(
      (await adminA.browser.get(`${WHATS_NEW}?page=1&pageSize=1`)).json(),
    );
    expect(first.items).toHaveLength(1);
    expect(first.total).toBeGreaterThanOrEqual(2);
    const second = whatsNewListResponseSchema.parse(
      (await adminA.browser.get(`${WHATS_NEW}?page=2&pageSize=1`)).json(),
    );
    expect(second.items[0]?.id).not.toBe(first.items[0]?.id);
  });

  describe('subscription states (owner decision 2026-12-16)', () => {
    /** Expired after grace (read-only): paid until 8 days ago, trial long over. */
    async function expire(companyId: string): Promise<void> {
      const today = indiaToday(new Date());
      await tdb.db
        .update(companySubscriptions)
        .set({
          trialEndsOn: addDaysIso(today, -60),
          paidUntil: addDaysIso(today, -8),
          billingAnchorDay: 1,
        })
        .where(eq(companySubscriptions.companyId, companyId));
    }

    function errorCode(response: LightMyRequestResponse): string {
      return apiErrorBodySchema.parse(response.json()).error.code;
    }

    it('an expired (read-only) organization can still close a banner', async () => {
      const admin = await signUpAdmin(app, 'Banner Expired');
      await expire(admin.session.company.id);

      // Read-only indeed: the session says so, and a business write is refused.
      const session = sessionResponseSchema.parse((await admin.browser.get(SESSION)).json());
      expect(session.subscription?.access).toBe('read_only');

      const id = idOf('maintenance');
      expect(await bannerIds(admin)).toContain(id);
      const response = await admin.browser.post(dismissUrl(id));
      expect(response.statusCode, response.body).toBe(204);
      expect(await bannerIds(admin)).not.toContain(id);

      // The usual checks still apply: another organization's announcement is 404, not a write.
      expect((await admin.browser.post(dismissUrl(idOf('onlyB')))).statusCode).toBe(404);
    });

    it("an expired organization's other writes on 'authenticated' routes stay refused", async () => {
      const admin = await signUpAdmin(app, 'Banner Expired Writes');
      await expire(admin.session.company.id);

      // POST and PUT on the dashboard layout ('authenticated', no allowWhenReadOnly).
      const reset = await admin.browser.post(DASHBOARD_RESET, { preset: 'default' });
      expect(reset.statusCode).toBe(403);
      expect(errorCode(reset)).toBe('subscription_read_only');
      const save = await admin.browser.request({
        method: 'PUT',
        url: DASHBOARD_LAYOUT,
        payload: { items: [] },
      });
      expect(save.statusCode).toBe(403);
      expect(errorCode(save)).toBe('subscription_read_only');

      // Reads keep working.
      expect((await admin.browser.get(ACTIVE)).statusCode).toBe(200);
      expect((await admin.browser.get(`${WHATS_NEW}?page=1&pageSize=10`)).statusCode).toBe(200);
    });

    it('a suspended organization cannot close a banner (or read them)', async () => {
      const admin = await signUpAdmin(app, 'Banner Suspended');
      const id = idOf('maintenance');
      expect(await bannerIds(admin)).toContain(id);

      const suspend = await team.browser.post(
        `/api/platform/organizations/${admin.session.company.id}/suspend`,
        { reason: 'Unpaid for two months' },
      );
      expect(suspend.statusCode, suspend.body).toBe(200);

      const dismiss = await admin.browser.post(dismissUrl(id));
      expect(dismiss.statusCode).toBe(403);
      expect(errorCode(dismiss)).toBe('organization_suspended');
      const read = await admin.browser.get(ACTIVE);
      expect(read.statusCode).toBe(403);
      expect(errorCode(read)).toBe('organization_suspended');

      // Nothing was stored for that user.
      const rows = await withTenant(app.db, admin.session.company.id, (t) =>
        t.tx
          .select()
          .from(announcementDismissals)
          .where(
            and(
              eq(announcementDismissals.companyId, t.companyId),
              eq(announcementDismissals.userId, admin.session.user.id),
            ),
          ),
      );
      expect(rows).toHaveLength(0);
    });
  });

  it('needs a signed-in organization user', async () => {
    const anonymous = new Browser(app);
    expect((await anonymous.get(ACTIVE)).statusCode).toBe(401);
    expect((await anonymous.get(WHATS_NEW)).statusCode).toBe(401);
    expect((await anonymous.post(dismissUrl(idOf('everyone')))).statusCode).toBe(401);
    // A platform session is not an organization session.
    expect((await team.browser.get(ACTIVE)).statusCode).toBe(401);
  });
});
