/**
 * The lead timeline of a company that does not require posting quotations (owner 2026-12-23): one
 * save is one event ("created and sent", "changed and sent"), an edit of a sent quotation is a
 * plain change, and the lead still moves to the quotation stage. Events with posting required:
 * lead-timeline-quotation.test.ts.
 */
import { leadTimelineResponseSchema, type LeadTimelineEvent } from '@erp/shared';
import type { FastifyInstance } from 'fastify';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { buildTestApp } from '../../../core/testing.js';
import {
  acquireTestDatabase,
  DB_HOOK_TIMEOUT_MS,
  testDatabaseUrl,
  type TestDatabase,
} from '../../../db/testing/test-database.js';
import {
  addCustomerLead,
  createQuotation,
  editQuotation,
  readLead,
} from '../../sales/quotation/test-support.js';
import {
  setSalesPosting,
  setUpSalesCompany,
  type SalesCompany,
} from '../../sales/sales-common/test-support.js';

describe.skipIf(testDatabaseUrl() === null)(
  'lead timeline: quotations posted by saving (needs the test database)',
  () => {
    let tdb: TestDatabase;
    let app: FastifyInstance;
    let co: SalesCompany;

    beforeAll(async () => {
      tdb = await acquireTestDatabase();
      app = await buildTestApp({
        env: { RATE_LIMIT_MAX: '100000' },
        deps: { db: tdb.handle },
      });
      co = await setUpSalesCompany(app, tdb.db, 'Timeline Posting Co');
    }, DB_HOOK_TIMEOUT_MS);

    beforeEach(async () => {
      await setSalesPosting(co, { quotationPostingRequired: false });
    });

    afterAll(async () => {
      await app.close();
      await tdb.release();
    });

    /** The quotation events of a lead, newest first. */
    async function quotationEvents(leadId: string): Promise<LeadTimelineEvent[]> {
      const response = await co.admin.browser.get(`/api/crm/leads/${leadId}/timeline?limit=100`);
      expect(response.statusCode, response.body).toBe(200);
      return leadTimelineResponseSchema
        .parse(response.json())
        .items.filter((event) => event.kind.startsWith('QUOTATION_'));
    }

    const shown = (events: readonly LeadTimelineEvent[]) =>
      events.map((event) => [event.kind, event.title]);

    const stageOf = async (leadId: string) => (await readLead(co, leadId)).stage.name;

    /** A DRAFT for the lead, saved while posting was required; posting is off afterwards. */
    async function olderDraft(leadId: string) {
      await setSalesPosting(co);
      const draft = await createQuotation(co, { leadId });
      expect(draft.status).toBe('DRAFT');
      await setSalesPosting(co, { quotationPostingRequired: false });
      return draft;
    }

    it('one event "created and sent", with number and total; the lead moves to the stage', async () => {
      const lead = await addCustomerLead(co, 'Created And Sent');
      expect(await stageOf(lead.id)).toBe('New');
      const quotation = await createQuotation(co, { leadId: lead.id });
      expect(quotation.status).toBe('SENT');

      const events = await quotationEvents(lead.id);
      expect(shown(events)).toEqual([
        ['QUOTATION_CREATED', `Quotation ${quotation.number ?? ''} created and sent (₹1,770.00)`],
      ]);
      expect(events[0]?.link).toEqual({ type: 'QUOTATION', id: quotation.id });
      expect(await stageOf(lead.id)).toBe('Proposal');
    });

    it('an edit of a sent quotation is a change, not a second "sent"', async () => {
      const lead = await addCustomerLead(co, 'Edited After Sending');
      const quotation = await createQuotation(co, { leadId: lead.id });
      await editQuotation(co, quotation.id, { leadId: lead.id, notes: 'Rate held' });
      const events = await quotationEvents(lead.id);
      expect(events.map((event) => event.kind)).toEqual(['QUOTATION_UPDATED', 'QUOTATION_CREATED']);
      expect(events[0]).toMatchObject({
        title: 'Quotation changed (Notes)',
        details: [{ label: 'Notes', from: null, to: 'Rate held' }],
      });
    });

    it('an older draft: "changed and sent" when the save changed it', async () => {
      const lead = await addCustomerLead(co, 'Changed And Sent');
      const draft = await olderDraft(lead.id);
      const sent = await editQuotation(co, draft.id, { leadId: lead.id, notes: 'Final' });
      expect(shown(await quotationEvents(lead.id))).toEqual([
        ['QUOTATION_SENT', `Quotation ${sent.number ?? ''} changed and sent (Notes)`],
        ['QUOTATION_CREATED', 'Quotation created (₹1,770.00)'],
      ]);
    });

    it('an older draft: only "sent" when the save changed nothing', async () => {
      const lead = await addCustomerLead(co, 'Only Sent');
      const draft = await olderDraft(lead.id);
      const sent = await editQuotation(co, draft.id, { leadId: lead.id });
      expect(shown(await quotationEvents(lead.id))).toEqual([
        ['QUOTATION_SENT', `Quotation ${sent.number ?? ''} sent`],
        ['QUOTATION_CREATED', 'Quotation created (₹1,770.00)'],
      ]);
    });

    it('linking a lead to a sent quotation moves that lead and starts its history there', async () => {
      const lead = await addCustomerLead(co, 'Linked Later');
      const quotation = await createQuotation(co);
      expect(await quotationEvents(lead.id)).toEqual([]);
      await editQuotation(co, quotation.id, { leadId: lead.id });
      expect(shown(await quotationEvents(lead.id))).toEqual([
        ['QUOTATION_UPDATED', 'Quotation changed (Lead)'],
      ]);
      expect(await stageOf(lead.id)).toBe('Proposal');
    });
  },
);
