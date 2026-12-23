/**
 * `GET /api/crm/leads/:id/timeline` (owner 2026-12-23): the lead's history newest first, read from
 * the audit trail. Stage events (changed / won / lost) from the form and the board, contact person
 * and activity events only with those screens' view rights, 404 for another company's lead,
 * cursor paging with no repeats or gaps (several rows written in the same transaction share one
 * timestamp), the query contract and permissions.
 */
import {
  leadStageListResponseSchema,
  leadTimelineResponseSchema,
  type LeadStage,
  type LeadTimelineEvent,
  type LeadTimelineResponse,
} from '@erp/shared';
import { and, eq } from 'drizzle-orm';
import type { FastifyInstance } from 'fastify';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { Browser } from '../../../core/auth/test-support.js';
import { buildTestApp } from '../../../core/testing.js';
import { auditLog } from '../../../db/schema/index.js';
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
import { addLead, addRole } from './test-support.js';

const BASE = '/api/crm/leads';

describe.skipIf(testDatabaseUrl() === null)('lead timeline (needs the test database)', () => {
  let tdb: TestDatabase;
  let app: FastifyInstance;
  let admin: SignedInUser;
  let stages: LeadStage[];
  let leadId: string;

  const stage = (name: string) => {
    const found = stages.find((row) => row.name === name);
    if (!found) throw new Error(`No stage ${name}`);
    return found;
  };

  function move(id: string, stageId: string) {
    return admin.browser.request({
      method: 'PATCH',
      url: `${BASE}/${id}/stage`,
      payload: { stageId },
    });
  }

  beforeAll(async () => {
    tdb = await acquireTestDatabase();
    app = await buildTestApp({ deps: { db: tdb.handle } });
    admin = await signUpAdmin(app, 'Timeline Co');
    stages = leadStageListResponseSchema.parse(
      (await admin.browser.get('/api/crm/lead-stages')).json(),
    ).items;
    // One transaction writes the lead's row and three people's rows: one shared timestamp.
    const lead = await addLead(admin, {
      title: 'MS rods',
      personName: 'Amit Shah',
      source: 'PHONE',
      contactPersons: [{ name: 'Seema' }, { name: 'Raj' }, { name: 'Kiran' }],
    });
    leadId = lead.id;
    expect((await move(leadId, stage('Qualified').id)).statusCode).toBe(200);
    const activity = await admin.browser.post('/api/crm/follow-ups', {
      type: 'CALL',
      leadId,
      dueAt: '2026-12-24T11:00:00+05:30',
      assignedToId: admin.session.user.id,
    });
    expect(activity.statusCode, activity.body).toBe(201);
    expect((await move(leadId, stage('Won').id)).statusCode).toBe(200);
  }, DB_HOOK_TIMEOUT_MS);

  afterAll(async () => {
    await app.close();
    await tdb.release();
  });

  async function timeline(
    query = '',
    as: SignedInUser = admin,
    id: string = leadId,
  ): Promise<LeadTimelineResponse> {
    const response = await as.browser.get(`${BASE}/${id}/timeline${query}`);
    expect(response.statusCode, response.body).toBe(200);
    return leadTimelineResponseSchema.parse(response.json());
  }

  const kinds = (events: readonly LeadTimelineEvent[]) => events.map((event) => event.kind);

  it('shows the lead’s history newest first: won, activity, stage change, people, created', async () => {
    const { items, nextCursor } = await timeline();
    expect(nextCursor).toBeNull();
    expect(kinds(items.slice(0, 3))).toEqual([
      'LEAD_WON',
      'ACTIVITY_PLANNED',
      'LEAD_STAGE_CHANGED',
    ]);
    // The create and its people share one timestamp: their order is by id (stable, not fixed).
    expect(kinds(items.slice(3)).sort()).toEqual([
      'CONTACT_PERSON_ADDED',
      'CONTACT_PERSON_ADDED',
      'CONTACT_PERSON_ADDED',
      'LEAD_CREATED',
    ]);
    expect(items[0]).toMatchObject({ title: 'Marked as won', details: [], link: null });
    expect(items[2]).toMatchObject({ title: 'Stage changed from New to Qualified' });
    expect(items.find((event) => event.kind === 'LEAD_CREATED')).toMatchObject({
      title: 'Lead created',
      by: { id: admin.session.user.id, name: admin.session.user.name },
    });
    expect(
      items.filter((event) => event.kind === 'CONTACT_PERSON_ADDED').map((event) => event.title),
    ).toEqual(
      expect.arrayContaining([
        'Contact person Seema added',
        'Contact person Raj added',
        'Contact person Kiran added',
      ]),
    );
    expect(items[1]?.title).toContain('Call planned for 24 Dec 2026, 11:00');
    expect(items.map((event) => event.title).join(' ')).not.toMatch(/opportunit/i);
    const ats = items.map((event) => Date.parse(event.at));
    expect([...ats].sort((x, y) => y - x)).toEqual(ats);
  });

  it('a lost stage from the form and a move back to open show as their own events', async () => {
    const lead = await addLead(admin, { personName: 'Form Lost', source: 'PHONE' });
    const saved = await admin.browser.request({
      method: 'PATCH',
      url: `${BASE}/${lead.id}`,
      payload: { personName: 'Form Lost', source: 'PHONE', stageId: stage('Lost').id },
    });
    expect(saved.statusCode, saved.body).toBe(200);
    expect((await move(lead.id, stage('Proposal').id)).statusCode).toBe(200);
    const { items } = await timeline('', admin, lead.id);
    expect(items.map((event) => [event.kind, event.title])).toEqual([
      ['LEAD_STAGE_CHANGED', 'Stage changed from Lost to Proposal'],
      ['LEAD_LOST', 'Marked as lost'],
      ['LEAD_CREATED', 'Lead created'],
    ]);
  });

  it('pages by cursor with no repeats and no gaps, also through rows of the same timestamp', async () => {
    const all = (await timeline('?limit=100')).items.map((event) => event.id);
    // The lead row and its three people were written in one transaction: same created_at.
    const rows = await tdb.db
      .select({ createdAt: auditLog.createdAt })
      .from(auditLog)
      .where(
        and(
          eq(auditLog.action, 'crm.contact.create'),
          eq(auditLog.companyId, admin.session.company.id),
        ),
      );
    expect(new Set(rows.map((row) => row.createdAt.getTime())).size).toBe(1);

    for (const limit of [1, 2, 3]) {
      const seen: string[] = [];
      let cursor: string | null = null;
      for (let page = 0; page < 20; page += 1) {
        const query: string =
          cursor === null ? `?limit=${String(limit)}` : `?limit=${String(limit)}&cursor=${cursor}`;
        const answer = await timeline(query);
        expect(answer.items.length).toBeLessThanOrEqual(limit);
        seen.push(...answer.items.map((event) => event.id));
        cursor = answer.nextCursor;
        if (cursor === null) break;
        expect(cursor).toMatch(/^\d{1,17}\.[0-9a-f-]{36}$/);
      }
      expect(seen, `limit ${String(limit)}`).toEqual(all);
    }
  });

  it('refuses a malformed cursor and a limit outside 1…100 (400)', async () => {
    for (const query of ['?cursor=abc', '?cursor=1.2', '?limit=0', '?limit=101', '?limit=x']) {
      const response = await admin.browser.get(`${BASE}/${leadId}/timeline${query}`);
      expect(response.statusCode, query).toBe(400);
    }
  });

  it('hides contact person events without crm.contact.view and activities without crm.followUp.view', async () => {
    await addRole(admin, 'Timeline Lead Only', ['crm.lead.view']);
    const leadOnly = await signInWithRole(app, admin, 'Timeline Lead Only');
    expect(kinds((await timeline('', leadOnly)).items)).toEqual([
      'LEAD_WON',
      'LEAD_STAGE_CHANGED',
      'LEAD_CREATED',
    ]);

    await addRole(admin, 'Timeline With People', ['crm.lead.view', 'crm.contact.view']);
    const withPeople = await signInWithRole(app, admin, 'Timeline With People');
    const people = kinds((await timeline('', withPeople)).items);
    expect(people.filter((kind) => kind === 'CONTACT_PERSON_ADDED')).toHaveLength(3);
    expect(people).not.toContain('ACTIVITY_PLANNED');

    await addRole(admin, 'Timeline With Activities', ['crm.lead.view', 'crm.followUp.view']);
    const withActivities = await signInWithRole(app, admin, 'Timeline With Activities');
    const activities = kinds((await timeline('', withActivities)).items);
    expect(activities).toContain('ACTIVITY_PLANNED');
    expect(activities).not.toContain('CONTACT_PERSON_ADDED');
  });

  it('a hidden kind never fills a page: paging a lead-only user returns only lead events', async () => {
    const leadOnly = await signInWithRole(app, admin, 'Timeline Lead Only', 'Timeline Pager');
    const first = await timeline('?limit=2', leadOnly);
    expect(kinds(first.items)).toEqual(['LEAD_WON', 'LEAD_STAGE_CHANGED']);
    expect(first.nextCursor).not.toBeNull();
    const second = await timeline(`?limit=2&cursor=${first.nextCursor ?? ''}`, leadOnly);
    expect(kinds(second.items)).toEqual(['LEAD_CREATED']);
    expect(second.nextCursor).toBeNull();
  });

  it("another company's lead is 404 (and never its events); Staff 403; anonymous 401", async () => {
    const other = await signUpAdmin(app, 'Timeline Intruder Co');
    const response = await other.browser.get(`${BASE}/${leadId}/timeline`);
    expect(response.statusCode).toBe(404);
    expect(response.body).not.toContain('Amit Shah');
    // B's own lead shows only B's rows.
    const own = await addLead(other, { personName: 'B Person', source: 'PHONE' });
    expect(kinds((await timeline('', other, own.id)).items)).toEqual(['LEAD_CREATED']);

    const staff = await signInWithRole(app, admin, 'Staff');
    expect((await staff.browser.get(`${BASE}/${leadId}/timeline`)).statusCode).toBe(403);
    expect((await new Browser(app).get(`${BASE}/${leadId}/timeline`)).statusCode).toBe(401);
    expect(
      (await admin.browser.get(`${BASE}/00000000-0000-4000-8000-000000000000/timeline`)).statusCode,
    ).toBe(404);
  });
});
