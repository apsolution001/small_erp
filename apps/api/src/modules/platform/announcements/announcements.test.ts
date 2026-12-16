/**
 * Master admin announcements on the test database: create (start defaults to now), the input
 * rules (lengths, plain text, audience, end after start, organizations that exist), edit with the
 * chosen organizations replaced, end now, delete (scheduled only), the refusals (ended = read-only,
 * a scheduled one cannot be ended, a started one cannot be deleted), the list filters, the audit
 * rows, and that an organization session cannot reach any of it.
 *
 * Needs the announcement routes registered in `platform.routes.ts` and the announcement migrations
 * applied to the test database.
 */
import { apiErrorBodySchema, validationDetailsSchema } from '@erp/shared';
import { and, eq } from 'drizzle-orm';
import type { FastifyInstance, LightMyRequestResponse } from 'fastify';
import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { Browser, signUpCompany } from '../../../core/auth/test-support.js';
import {
  signInPlatformUser,
  type SignedInPlatformUser,
} from '../../../core/platform/test-support.js';
import { buildTestApp } from '../../../core/testing.js';
import { platformAuditLog } from '../../../db/schema/index.js';
import { announcementOrganizations } from '../../../db/schema/announcements.js';
import {
  acquireTestDatabase,
  DB_HOOK_TIMEOUT_MS,
  testDatabaseUrl,
  type TestDatabase,
} from '../../../db/testing/test-database.js';
import {
  platformAnnouncementListResponseSchema,
  platformAnnouncementSchema,
  type PlatformAnnouncement,
} from '@erp/shared';

const BASE = '/api/platform/announcements';
const HOUR = 60 * 60 * 1000;

const isoIn = (ms: number) => new Date(Date.now() + ms).toISOString();

function errorOf(response: LightMyRequestResponse) {
  return apiErrorBodySchema.parse(response.json()).error;
}

function fieldPaths(response: LightMyRequestResponse): string[] {
  const details = validationDetailsSchema.parse(errorOf(response).details);
  return details.fields.map((field) => field.path);
}

describe.skipIf(testDatabaseUrl() === null)(
  'platform announcements (needs the test database)',
  () => {
    let tdb: TestDatabase;
    let app: FastifyInstance;
    let team: SignedInPlatformUser;
    let orgA: { id: string; browser: Browser };
    let orgB: { id: string; browser: Browser };

    beforeAll(async () => {
      tdb = await acquireTestDatabase();
      app = await buildTestApp({ env: { RATE_LIMIT_MAX: '100000' }, deps: { db: tdb.handle } });
      await app.ready();
      team = await signInPlatformUser(app);
      orgA = await newOrganization('Announce A');
      orgB = await newOrganization('Announce B');
    }, DB_HOOK_TIMEOUT_MS);

    afterAll(async () => {
      await app.close();
      await tdb.release();
    });

    async function newOrganization(name: string): Promise<{ id: string; browser: Browser }> {
      const browser = new Browser(app);
      const { session } = await signUpCompany(browser, { companyName: name });
      return { id: session.company.id, browser };
    }

    function input(overrides: Record<string, unknown> = {}) {
      return {
        title: 'New invoice layout',
        message: 'Invoices now show the HSN summary.',
        type: 'UPDATE',
        audience: 'ALL',
        organizationIds: [],
        ...overrides,
      };
    }

    async function create(overrides: Record<string, unknown> = {}): Promise<PlatformAnnouncement> {
      const response = await team.browser.post(BASE, input(overrides));
      expect(response.statusCode, response.body).toBe(201);
      return platformAnnouncementSchema.parse(response.json());
    }

    const put = (id: string, payload: object) =>
      team.browser.request({ method: 'PUT', url: `${BASE}/${id}`, payload });

    const remove = (id: string) => team.browser.request({ method: 'DELETE', url: `${BASE}/${id}` });

    async function auditRows(id: string, action: string) {
      return app.db
        .select()
        .from(platformAuditLog)
        .where(and(eq(platformAuditLog.entityId, id), eq(platformAuditLog.action, action)));
    }

    it('creates an announcement for every organization, starting now when no start is given', async () => {
      const before = Date.now();
      const created = await create();
      expect(created.status).toBe('ACTIVE');
      expect(created.audience).toBe('ALL');
      expect(created.organizations).toEqual([]);
      expect(created.endsAt).toBeNull();
      expect(Date.parse(created.startsAt)).toBeGreaterThanOrEqual(before - 1000);

      const rows = await auditRows(created.id, 'platform.announcement.create');
      expect(rows).toHaveLength(1);
      expect(rows[0]?.platformUserId).toBe(team.id);
      expect(rows[0]?.changes).toMatchObject({ title: { to: 'New invoice layout' } });
    });

    it('stores HTML-looking text as plain text, unchanged', async () => {
      const created = await create({ message: '<script>alert(1)</script> & <b>bold</b>' });
      expect(created.message).toBe('<script>alert(1)</script> & <b>bold</b>');
    });

    it('creates an announcement for chosen organizations, listed by name', async () => {
      const created = await create({
        audience: 'SELECTED',
        organizationIds: [orgB.id, orgA.id, orgA.id],
      });
      expect(created.organizations.map((org) => org.name)).toEqual(['Announce A', 'Announce B']);
      expect(created.organizationCount).toBe(2);
    });

    it('refuses invalid input with field errors', async () => {
      const longTitle = await team.browser.post(BASE, input({ title: 'x'.repeat(121) }));
      expect(longTitle.statusCode).toBe(400);
      expect(fieldPaths(longTitle)).toContain('title');

      const longMessage = await team.browser.post(BASE, input({ message: 'x'.repeat(1001) }));
      expect(fieldPaths(longMessage)).toContain('message');

      const twoLines = await team.browser.post(BASE, input({ title: 'one\ntwo' }));
      expect(fieldPaths(twoLines)).toContain('title');

      const badType = await team.browser.post(BASE, input({ type: 'PROMO' }));
      expect(fieldPaths(badType)).toContain('type');

      const noOrganizations = await team.browser.post(BASE, input({ audience: 'SELECTED' }));
      expect(fieldPaths(noOrganizations)).toContain('organizationIds');

      const endBeforeStart = await team.browser.post(
        BASE,
        input({ startsAt: isoIn(2 * HOUR), endsAt: isoIn(HOUR) }),
      );
      expect(fieldPaths(endBeforeStart)).toContain('endsAt');

      // No start: the end is checked against now.
      const endInPast = await team.browser.post(BASE, input({ endsAt: isoIn(-HOUR) }));
      expect(endInPast.statusCode).toBe(400);
      expect(fieldPaths(endInPast)).toContain('endsAt');

      const unknownOrganization = await team.browser.post(
        BASE,
        input({ audience: 'SELECTED', organizationIds: [randomUUID()] }),
      );
      expect(unknownOrganization.statusCode).toBe(400);
      expect(fieldPaths(unknownOrganization)).toContain('organizationIds');
    });

    it('edits an announcement and replaces its chosen organizations', async () => {
      const created = await create({ audience: 'SELECTED', organizationIds: [orgA.id] });
      const response = await put(
        created.id,
        input({
          title: 'Changed title',
          audience: 'SELECTED',
          organizationIds: [orgB.id],
          startsAt: created.startsAt,
        }),
      );
      expect(response.statusCode, response.body).toBe(200);
      const updated = platformAnnouncementSchema.parse(response.json());
      expect(updated.title).toBe('Changed title');
      expect(updated.organizations.map((org) => org.id)).toEqual([orgB.id]);

      const targets = await app.db
        .select()
        .from(announcementOrganizations)
        .where(eq(announcementOrganizations.announcementId, created.id));
      expect(targets.map((row) => row.companyId)).toEqual([orgB.id]);

      const rows = await auditRows(created.id, 'platform.announcement.update');
      expect(rows).toHaveLength(1);
      expect(rows[0]?.changes).toMatchObject({
        title: { from: 'New invoice layout', to: 'Changed title' },
        organizationIds: { from: [orgA.id], to: [orgB.id] },
      });
    });

    it('switching to all organizations drops the chosen ones', async () => {
      const created = await create({ audience: 'SELECTED', organizationIds: [orgA.id] });
      const response = await put(created.id, input({ organizationIds: [orgA.id] }));
      const updated = platformAnnouncementSchema.parse(response.json());
      expect(updated.audience).toBe('ALL');
      expect(updated.organizations).toEqual([]);
    });

    it('ends an announcement now; an ended one can no longer be edited or ended', async () => {
      const created = await create();
      const ended = await team.browser.post(`${BASE}/${created.id}/end`);
      expect(ended.statusCode, ended.body).toBe(200);
      const body = platformAnnouncementSchema.parse(ended.json());
      expect(body.status).toBe('ENDED');
      expect(body.endsAt).not.toBeNull();
      expect(await auditRows(created.id, 'platform.announcement.end')).toHaveLength(1);

      const again = await team.browser.post(`${BASE}/${created.id}/end`);
      expect(again.statusCode).toBe(409);
      expect(errorOf(again).code).toBe('not_allowed');

      const edit = await put(created.id, input());
      expect(edit.statusCode).toBe(409);
    });

    it('refuses to end a scheduled announcement', async () => {
      const created = await create({ startsAt: isoIn(24 * HOUR) });
      expect(created.status).toBe('SCHEDULED');
      const response = await team.browser.post(`${BASE}/${created.id}/end`);
      expect(response.statusCode).toBe(409);
      expect(errorOf(response).code).toBe('not_allowed');
    });

    it('answers 404 for an unknown announcement', async () => {
      const id = randomUUID();
      expect((await team.browser.get(`${BASE}/${id}`)).statusCode).toBe(404);
      expect((await put(id, input())).statusCode).toBe(404);
      expect((await team.browser.post(`${BASE}/${id}/end`)).statusCode).toBe(404);
      const removed = await remove(id);
      expect(removed.statusCode).toBe(404);
      expect(errorOf(removed).code).toBe('not_found');
      expect(await auditRows(id, 'platform.announcement.delete')).toHaveLength(0);
    });

    it('deletes a scheduled announcement: 204, its organizations gone, one audit row, off the list', async () => {
      const tag = `Del${randomUUID().slice(0, 8)}`;
      const startsAt = isoIn(24 * HOUR);
      const created = await create({
        title: `${tag} scheduled`,
        type: 'MAINTENANCE',
        audience: 'SELECTED',
        organizationIds: [orgA.id, orgB.id],
        startsAt,
      });
      expect(created.status).toBe('SCHEDULED');

      const response = await remove(created.id);
      expect(response.statusCode, response.body).toBe(204);
      expect(response.body).toBe('');

      expect((await team.browser.get(`${BASE}/${created.id}`)).statusCode).toBe(404);
      const list = platformAnnouncementListResponseSchema.parse(
        (await team.browser.get(`${BASE}?q=${tag}`)).json(),
      );
      expect(list.items).toEqual([]);
      expect(list.total).toBe(0);

      const targets = await app.db
        .select()
        .from(announcementOrganizations)
        .where(eq(announcementOrganizations.announcementId, created.id));
      expect(targets).toHaveLength(0);

      // The audit row outlives the announcement (entity_id has no foreign key).
      const rows = await auditRows(created.id, 'platform.announcement.delete');
      expect(rows).toHaveLength(1);
      expect(rows[0]).toMatchObject({
        platformUserId: team.id,
        entityType: 'announcement',
        outcome: 'success',
        companyId: null,
      });
      expect(rows[0]?.changes).toMatchObject({
        title: { from: `${tag} scheduled` },
        type: { from: 'MAINTENANCE' },
        startsAt: { from: created.startsAt },
        audience: { from: 'SELECTED' },
        organizationIds: { from: [orgA.id, orgB.id].sort() },
      });

      // Deleting again: it is gone.
      expect((await remove(created.id)).statusCode).toBe(404);
    });

    it('refuses to delete an announcement that has started or ended (409, nothing removed)', async () => {
      const active = await create({ startsAt: isoIn(-HOUR) });
      expect(active.status).toBe('ACTIVE');
      const activeResponse = await remove(active.id);
      expect(activeResponse.statusCode).toBe(409);
      expect(errorOf(activeResponse)).toMatchObject({ code: 'not_allowed' });
      expect(errorOf(activeResponse).message).toMatch(/already been shown.*End it instead/);

      const ended = await create({ startsAt: isoIn(-48 * HOUR), endsAt: isoIn(-24 * HOUR) });
      expect(ended.status).toBe('ENDED');
      const endedResponse = await remove(ended.id);
      expect(endedResponse.statusCode).toBe(409);
      expect(errorOf(endedResponse).code).toBe('not_allowed');
      expect(errorOf(endedResponse).message).toMatch(/already been shown/);

      for (const id of [active.id, ended.id]) {
        expect((await team.browser.get(`${BASE}/${id}`)).statusCode).toBe(200);
        expect(await auditRows(id, 'platform.announcement.delete')).toHaveLength(0);
      }
    });

    it('refuses to delete for an organization session or an anonymous caller', async () => {
      const scheduled = await create({ startsAt: isoIn(24 * HOUR) });
      expect(
        (await orgA.browser.request({ method: 'DELETE', url: `${BASE}/${scheduled.id}` }))
          .statusCode,
      ).toBe(401);
      expect(
        (await new Browser(app).request({ method: 'DELETE', url: `${BASE}/${scheduled.id}` }))
          .statusCode,
      ).toBe(401);
      expect((await team.browser.get(`${BASE}/${scheduled.id}`)).statusCode).toBe(200);
    });

    it('answers 404 for a malformed id on delete, like an unknown one', async () => {
      expect((await remove('not-a-uuid')).statusCode).toBe(404);
    });

    it('lists with search, type and status filters, latest start first', async () => {
      const tag = `Tag${randomUUID().slice(0, 8)}`;
      const older = await create({ title: `${tag} older`, startsAt: isoIn(-2 * HOUR) });
      const newer = await create({ title: `${tag} newer`, type: 'WARNING' });
      const scheduled = await create({ title: `${tag} later`, startsAt: isoIn(HOUR) });

      const all = platformAnnouncementListResponseSchema.parse(
        (await team.browser.get(`${BASE}?q=${tag}`)).json(),
      );
      expect(all.items.map((row) => row.id)).toEqual([scheduled.id, newer.id, older.id]);
      expect(all.total).toBe(3);

      const warnings = platformAnnouncementListResponseSchema.parse(
        (await team.browser.get(`${BASE}?q=${tag}&type=WARNING`)).json(),
      );
      expect(warnings.items.map((row) => row.id)).toEqual([newer.id]);

      const upcoming = platformAnnouncementListResponseSchema.parse(
        (await team.browser.get(`${BASE}?q=${tag}&status=SCHEDULED`)).json(),
      );
      expect(upcoming.items.map((row) => row.id)).toEqual([scheduled.id]);
    });

    it('is closed to organization sessions and to anonymous callers', async () => {
      expect((await orgA.browser.get(BASE)).statusCode).toBe(401);
      expect((await orgA.browser.post(BASE, input())).statusCode).toBe(401);
      expect((await new Browser(app).get(BASE)).statusCode).toBe(401);
    });
  },
);
