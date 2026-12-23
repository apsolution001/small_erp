/**
 * Quotation events on the lead timeline (owner 2026-12-23): created, changed, sent, cancelled and
 * deleted, linked to the quotation (no link once a draft is deleted), only for a user with
 * `sales.quotation.view`, only while the quotation belonged to the lead, and never another
 * company's. A quotation and the stage move it causes are ONE transaction (one timestamp), so
 * their order on the timeline is by id: the tests never rely on it.
 */
import {
  leadTimelineResponseSchema,
  type LeadTimelineEvent,
  type LeadTimelineEventKind,
} from '@erp/shared';
import type { FastifyInstance } from 'fastify';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { buildTestApp } from '../../../core/testing.js';
import {
  acquireTestDatabase,
  DB_HOOK_TIMEOUT_MS,
  testDatabaseUrl,
  type TestDatabase,
} from '../../../db/testing/test-database.js';
import {
  actOnQuotation,
  addCustomerLead,
  createQuotation,
  deleteQuotation,
  editQuotation,
  quotationInput,
  QUOTATIONS_URL,
} from '../../sales/quotation/test-support.js';
import { setUpSalesCompany, type SalesCompany } from '../../sales/sales-common/test-support.js';
import { signInWithRole, type SignedInUser } from '../../settings/users/test-support.js';
import { addRole } from './test-support.js';

const RAW_ID = /[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/;

describe.skipIf(testDatabaseUrl() === null)(
  'lead timeline: quotations (needs the test database)',
  () => {
    let tdb: TestDatabase;
    let app: FastifyInstance;
    let a: SalesCompany;
    let b: SalesCompany;

    beforeAll(async () => {
      tdb = await acquireTestDatabase();
      app = await buildTestApp({
        env: { RATE_LIMIT_MAX: '100000' },
        deps: { db: tdb.handle },
      });
      a = await setUpSalesCompany(app, tdb.db, 'Timeline Quotation A');
      b = await setUpSalesCompany(app, tdb.db, 'Timeline Quotation B');
    }, DB_HOOK_TIMEOUT_MS);

    afterAll(async () => {
      await app.close();
      await tdb.release();
    });

    async function timeline(leadId: string, as: SignedInUser): Promise<LeadTimelineEvent[]> {
      const response = await as.browser.get(`/api/crm/leads/${leadId}/timeline?limit=100`);
      expect(response.statusCode, response.body).toBe(200);
      return leadTimelineResponseSchema.parse(response.json()).items;
    }

    const kinds = (events: readonly LeadTimelineEvent[]) => events.map((event) => event.kind);

    const quotationEvents = (events: readonly LeadTimelineEvent[]) =>
      events.filter((event) => event.kind.startsWith('QUOTATION_'));

    function only(events: readonly LeadTimelineEvent[], kind: LeadTimelineEventKind) {
      const found = events.filter((event) => event.kind === kind);
      expect(found, kind).toHaveLength(1);
      const [event] = found;
      if (!event) throw new Error(`No ${kind} event`);
      return event;
    }

    /** Everything the user reads in an event. */
    const textOf = (event: LeadTimelineEvent) =>
      [event.title, ...event.details.flatMap((d) => [d.label, d.from, d.to])].join(' ');

    it('created, changed, sent and cancelled, newest first, each linked to the quotation', async () => {
      const lead = await addCustomerLead(a, 'Life Cycle');
      const quotation = await createQuotation(a, { leadId: lead.id });
      await editQuotation(a, quotation.id, { leadId: lead.id, notes: 'Rate held' });
      const sent = await actOnQuotation(a, quotation.id, 'post');
      await actOnQuotation(a, quotation.id, 'cancel');

      const events = await timeline(lead.id, a.admin);
      const own = quotationEvents(events);
      expect(kinds(own)).toEqual([
        'QUOTATION_CANCELLED',
        'QUOTATION_SENT',
        'QUOTATION_UPDATED',
        'QUOTATION_CREATED',
      ]);
      for (const event of own) {
        expect(event.link, event.kind).toEqual({ type: 'QUOTATION', id: quotation.id });
        expect(event.by, event.kind).toEqual({ id: a.userId, name: a.admin.session.user.name });
        expect(event.title, event.kind).toMatch(/quotation/i);
        expect(textOf(event), event.kind).not.toMatch(RAW_ID);
      }
      expect(sent.number).not.toBeNull();
      expect(only(events, 'QUOTATION_SENT').title).toContain(sent.number);
      expect(only(events, 'QUOTATION_CANCELLED').title).toContain(sent.number);

      // The stage move the quotation caused is its own event.
      expect(only(events, 'LEAD_STAGE_CHANGED').title).toBe('Stage changed from New to Proposal');
      expect(events.at(-1)?.kind).toBe('LEAD_CREATED');
    });

    it('a deleted draft keeps its history, without a link to open', async () => {
      const lead = await addCustomerLead(a, 'Deleted Draft');
      const quotation = await createQuotation(a, { leadId: lead.id });
      await deleteQuotation(a, quotation.id);
      const own = quotationEvents(await timeline(lead.id, a.admin));
      expect(kinds(own)).toEqual(['QUOTATION_DELETED', 'QUOTATION_CREATED']);
      expect(own.map((event) => event.link)).toEqual([null, null]);
      for (const event of own) expect(textOf(event)).not.toMatch(RAW_ID);
    });

    it('a re-pointed quotation shows on each lead only while it belonged to it', async () => {
      const first = await addCustomerLead(a, 'First Lead');
      const second = await addCustomerLead(a, 'Second Lead');
      const quotation = await createQuotation(a, { leadId: first.id });
      await editQuotation(a, quotation.id, { leadId: second.id });
      await actOnQuotation(a, quotation.id, 'post');

      // The change that moved it is on both; what came before or after is on one only.
      expect(kinds(quotationEvents(await timeline(first.id, a.admin)))).toEqual([
        'QUOTATION_UPDATED',
        'QUOTATION_CREATED',
      ]);
      expect(kinds(quotationEvents(await timeline(second.id, a.admin)))).toEqual([
        'QUOTATION_SENT',
        'QUOTATION_UPDATED',
      ]);
    });

    it('a quotation without this lead never shows', async () => {
      const lead = await addCustomerLead(a, 'Quiet Lead');
      const other = await addCustomerLead(a, 'Busy Lead');
      await createQuotation(a);
      await createQuotation(a, { leadId: other.id });
      expect(kinds(await timeline(lead.id, a.admin))).toEqual(['LEAD_CREATED']);
    });

    it('needs sales.quotation.view: hidden without it, and never fills a page', async () => {
      const lead = await addCustomerLead(a, 'Permission Lead');
      const quotation = await createQuotation(a, { leadId: lead.id });
      const sent = await actOnQuotation(a, quotation.id, 'post');

      await addRole(a.admin, 'Timeline No Quotations', ['crm.lead.view']);
      const leadOnly = await signInWithRole(app, a.admin, 'Timeline No Quotations');
      const events = await timeline(lead.id, leadOnly);
      // The lead's own stage move stays visible; the quotation is not mentioned anywhere.
      expect(kinds(events)).toEqual(['LEAD_STAGE_CHANGED', 'LEAD_CREATED']);
      expect(JSON.stringify(events)).not.toContain(quotation.id);
      expect(JSON.stringify(events)).not.toContain(sent.number);
      const page = leadTimelineResponseSchema.parse(
        (await leadOnly.browser.get(`/api/crm/leads/${lead.id}/timeline?limit=1`)).json(),
      );
      expect(kinds(page.items)).toEqual(['LEAD_STAGE_CHANGED']);

      await addRole(a.admin, 'Timeline With Quotations', ['crm.lead.view', 'sales.quotation.view']);
      const seller = await signInWithRole(app, a.admin, 'Timeline With Quotations');
      expect(kinds(quotationEvents(await timeline(lead.id, seller)))).toEqual([
        'QUOTATION_SENT',
        'QUOTATION_CREATED',
      ]);
    });

    it("another company's lead is 404, and its attempt to quote it leaves no event", async () => {
      const lead = await addCustomerLead(a, 'Isolated Lead');
      const quotation = await createQuotation(a, { leadId: lead.id });
      const sent = await actOnQuotation(a, quotation.id, 'post');
      const before = await timeline(lead.id, a.admin);

      const read = await b.admin.browser.get(`/api/crm/leads/${lead.id}/timeline`);
      expect(read.statusCode).toBe(404);
      expect(read.body).not.toContain(sent.number);
      const attempt = await b.admin.browser.post(
        QUOTATIONS_URL,
        quotationInput(b, { leadId: lead.id }),
      );
      expect(attempt.statusCode).toBe(400);
      expect(await timeline(lead.id, a.admin)).toEqual(before);

      const own = await addCustomerLead(b, 'B Lead');
      const bQuotation = await createQuotation(b, { leadId: own.id });
      const bEvents = quotationEvents(await timeline(own.id, b.admin));
      expect(bEvents.map((event) => event.link?.id)).toEqual([bQuotation.id]);
    });
  },
);
