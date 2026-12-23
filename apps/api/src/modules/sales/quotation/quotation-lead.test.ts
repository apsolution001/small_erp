/**
 * A quotation and its CRM lead (owner 2026-12-23): saving a draft that newly links a lead moves
 * the lead FORWARD to the company's quotation stage, in the quotation's own transaction; posting,
 * cancelling and deleting never move it. The lead must be of the quotation's customer. The list
 * filter `leadId`, the rights needed, and cross-company isolation.
 * Choosing the stage is tested in `crm/lead-stage/lead-stage-quotation.test.ts`.
 */
import { quotationListResponseSchema, type LeadDetail, type QuotationInput } from '@erp/shared';
import { and, eq, sql } from 'drizzle-orm';
import type { FastifyInstance } from 'fastify';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { readXlsxRows } from '../../../core/export/test-support.js';
import { buildTestApp } from '../../../core/testing.js';
import { auditLog, leads, quotations } from '../../../db/schema/index.js';
import {
  acquireTestDatabase,
  DB_HOOK_TIMEOUT_MS,
  testDatabaseUrl,
  type TestDatabase,
} from '../../../db/testing/test-database.js';
import { addRole } from '../../crm/lead/test-support.js';
import { signInWithRole, type SignedInUser } from '../../settings/users/test-support.js';
import {
  expectStatus,
  fieldsOf,
  setUpSalesCompany,
  type SalesCompany,
} from '../sales-common/test-support.js';
import {
  actOnQuotation,
  addCustomerLead,
  createQuotation,
  deleteQuotation,
  editQuotation,
  LEAD_STAGES_URL,
  leadStageNamed,
  leadStagesOf,
  moveLead,
  patchQuotation,
  putQuotationStage,
  quotationInput,
  QUOTATIONS_URL,
  readLead,
} from './test-support.js';

describe.skipIf(testDatabaseUrl() === null)(
  'quotation and its lead (needs the test database)',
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
      a = await setUpSalesCompany(app, tdb.db, 'Quotation Lead A');
      b = await setUpSalesCompany(app, tdb.db, 'Quotation Lead B');
    }, DB_HOOK_TIMEOUT_MS);

    afterAll(async () => {
      await app.close();
      await tdb.release();
    });

    const stageOf = async (co: SalesCompany, lead: LeadDetail) =>
      (await readLead(co, lead.id)).stage.name;

    function stageAudits(leadId: string) {
      return tdb.db
        .select()
        .from(auditLog)
        .where(and(eq(auditLog.action, 'crm.lead.stage'), eq(auditLog.entityId, leadId)));
    }

    const quotationsOfLead = (leadId: string) =>
      tdb.db.select().from(quotations).where(eq(quotations.leadId, leadId));

    /** POSTs a draft that must be refused with exactly one field error, on `leadId`. */
    async function refusedLead(co: SalesCompany, overrides: Partial<QuotationInput>) {
      const response = await co.admin.browser.post(QUOTATIONS_URL, quotationInput(co, overrides));
      expect(response.statusCode, response.body).toBe(400);
      const fields = fieldsOf(response);
      expect(fields.map((field) => field.path)).toEqual(['leadId']);
      return fields[0]?.code;
    }

    describe('moves the lead to the quotation stage', () => {
      it('a new draft moves the lead to Proposal, audited as crm.lead.stage by the same user', async () => {
        const lead = await addCustomerLead(a, 'Create Moves');
        const quotation = await createQuotation(a, { leadId: lead.id });
        expect(quotation).toMatchObject({ status: 'DRAFT', lead: { id: lead.id } });

        const proposal = await leadStageNamed(a.admin, 'Proposal');
        const moved = await readLead(a, lead.id);
        expect(moved.stage).toEqual({ id: proposal.id, name: 'Proposal', kind: 'OPEN' });
        expect(moved.closedAt).toBeNull();
        const rows = await stageAudits(lead.id);
        expect(rows).toHaveLength(1);
        expect(rows[0]).toMatchObject({
          companyId: a.companyId,
          userId: a.userId,
          entityType: 'lead',
          outcome: 'success',
          changes: { stageId: { from: lead.stage.id, to: proposal.id } },
        });
      });

      it('an edit that links a lead moves it; changing to another lead moves that one too', async () => {
        const first = await addCustomerLead(a, 'Edit First');
        const second = await addCustomerLead(a, 'Edit Second');
        const quotation = await createQuotation(a);
        await editQuotation(a, quotation.id, { leadId: first.id });
        expect(await stageOf(a, first)).toBe('Proposal');
        expect(await stageOf(a, second)).toBe('New');

        await editQuotation(a, quotation.id, { leadId: second.id });
        expect(await stageOf(a, second)).toBe('Proposal');
        // The first lead is not moved back.
        expect(await stageOf(a, first)).toBe('Proposal');
        expect(await stageAudits(first.id)).toHaveLength(1);

        await editQuotation(a, quotation.id, { leadId: null });
        expect(await stageOf(a, second)).toBe('Proposal');
      });

      it('an edit that keeps the lead does not move it again after a user moved it back', async () => {
        const lead = await addCustomerLead(a, 'Moved Back');
        const quotation = await createQuotation(a, { leadId: lead.id });
        await moveLead(a, lead.id, 'Contacted');
        await editQuotation(a, quotation.id, { leadId: lead.id, notes: 'Only the notes' });
        expect(await stageOf(a, lead)).toBe('Contacted');
      });

      it('a second quotation for a lead already in Proposal writes no stage audit row', async () => {
        const lead = await addCustomerLead(a, 'Already There', { stageName: 'Proposal' });
        await createQuotation(a, { leadId: lead.id });
        await createQuotation(a, { leadId: lead.id });
        expect(await stageOf(a, lead)).toBe('Proposal');
        expect(await stageAudits(lead.id)).toHaveLength(0);
        expect(await quotationsOfLead(lead.id)).toHaveLength(2);
      });

      it('works for a user who may create quotations but not edit leads', async () => {
        await addRole(a.admin, 'Quotation Writer', [
          'sales.quotation.view',
          'sales.quotation.create',
        ]);
        const writer = await signInWithRole(app, a.admin, 'Quotation Writer');
        const lead = await addCustomerLead(a, 'Writer Lead');
        const proposal = await leadStageNamed(a.admin, 'Proposal');
        const byHand = await writer.browser.request({
          method: 'PATCH',
          url: `/api/crm/leads/${lead.id}/stage`,
          payload: { stageId: proposal.id },
        });
        expect(byHand.statusCode).toBe(403);

        await createQuotation(a, { leadId: lead.id }, writer);
        expect(await stageOf(a, lead)).toBe('Proposal');
        expect((await stageAudits(lead.id)).map((row) => row.userId)).toEqual([writer.id]);
      });

      it('uses the mark, not the name: a renamed or another chosen stage', async () => {
        const co = await setUpSalesCompany(app, tdb.db, 'Quotation Lead Renamed');
        const proposal = await leadStageNamed(co.admin, 'Proposal');
        expectStatus(
          await co.admin.browser.request({
            method: 'PATCH',
            url: `${LEAD_STAGES_URL}/${proposal.id}`,
            payload: { name: 'Quote sent' },
          }),
          200,
        );
        const renamed = await addCustomerLead(co, 'Renamed Stage');
        await createQuotation(co, { leadId: renamed.id });
        expect((await readLead(co, renamed.id)).stage).toMatchObject({
          id: proposal.id,
          name: 'Quote sent',
        });

        const contacted = await leadStageNamed(co.admin, 'Contacted');
        expectStatus(await putQuotationStage(co.admin, contacted.id), 200);
        const chosen = await addCustomerLead(co, 'Chosen Stage');
        await createQuotation(co, { leadId: chosen.id });
        expect(await stageOf(co, chosen)).toBe('Contacted');
      });
    });

    describe('never moves the lead', () => {
      it('backward: a lead in Negotiation, Won or Lost stays, and the quotation is saved', async () => {
        for (const stageName of ['Negotiation', 'Won', 'Lost']) {
          const lead = await addCustomerLead(a, `Later ${stageName}`, { stageName });
          const quotation = await createQuotation(a, { leadId: lead.id });
          expect(quotation.lead?.id, stageName).toBe(lead.id);
          const after = await readLead(a, lead.id);
          expect(after.stage, stageName).toEqual(lead.stage);
          expect(after.closedAt, stageName).toBe(lead.closedAt);
          expect(await stageAudits(lead.id), stageName).toHaveLength(0);
        }
      });

      it('"forward" follows the company’s own order: Negotiation placed before Proposal moves', async () => {
        const co = await setUpSalesCompany(app, tdb.db, 'Quotation Lead Reordered');
        const open = (await leadStagesOf(co.admin)).filter((stage) => stage.kind === 'OPEN');
        const wanted = ['New', 'Negotiation', 'Proposal', 'Contacted', 'Qualified'];
        expectStatus(
          await co.admin.browser.request({
            method: 'PUT',
            url: `${LEAD_STAGES_URL}/order`,
            payload: { ids: wanted.map((name) => open.find((stage) => stage.name === name)?.id) },
          }),
          200,
        );
        const before = await addCustomerLead(co, 'Now Before', { stageName: 'Negotiation' });
        const after = await addCustomerLead(co, 'Now After', { stageName: 'Contacted' });
        await createQuotation(co, { leadId: before.id });
        await createQuotation(co, { leadId: after.id });
        expect(await stageOf(co, before)).toBe('Proposal');
        expect(await stageOf(co, after)).toBe('Contacted');
      });

      it('without a quotation stage, or with an inactive one; the quotation still saves', async () => {
        const co = await setUpSalesCompany(app, tdb.db, 'Quotation Lead No Stage');
        const proposal = await leadStageNamed(co.admin, 'Proposal');
        expectStatus(
          await co.admin.browser.post(`${LEAD_STAGES_URL}/${proposal.id}/deactivate`),
          200,
        );
        const inactive = await addCustomerLead(co, 'Inactive Stage');
        expect((await createQuotation(co, { leadId: inactive.id })).lead?.id).toBe(inactive.id);
        expect(await stageOf(co, inactive)).toBe('New');

        // Active again: the kept mark works again.
        expectStatus(
          await co.admin.browser.post(`${LEAD_STAGES_URL}/${proposal.id}/activate`),
          200,
        );
        const active = await addCustomerLead(co, 'Active Stage');
        await createQuotation(co, { leadId: active.id });
        expect(await stageOf(co, active)).toBe('Proposal');

        expectStatus(await putQuotationStage(co.admin, null), 200);
        const cleared = await addCustomerLead(co, 'Cleared Stage');
        expect((await createQuotation(co, { leadId: cleared.id })).lead?.id).toBe(cleared.id);
        expect(await stageOf(co, cleared)).toBe('New');
        expect(await stageAudits(cleared.id)).toHaveLength(0);
      });

      it('on post, cancel or delete', async () => {
        const lead = await addCustomerLead(a, 'Life Cycle');
        const sent = await createQuotation(a, { leadId: lead.id });
        const draft = await createQuotation(a, { leadId: lead.id });
        await moveLead(a, lead.id, 'Contacted');
        const moves = (await stageAudits(lead.id)).length;

        await actOnQuotation(a, sent.id, 'post');
        expect(await stageOf(a, lead)).toBe('Contacted');
        await actOnQuotation(a, sent.id, 'cancel');
        expect(await stageOf(a, lead)).toBe('Contacted');
        await deleteQuotation(a, draft.id);
        expect(await stageOf(a, lead)).toBe('Contacted');
        expect(await stageAudits(lead.id)).toHaveLength(moves);
      });
    });

    describe('all or nothing', () => {
      it('a refused quotation (bad line) leaves the lead where it was', async () => {
        const lead = await addCustomerLead(a, 'Refused Save');
        const response = await a.admin.browser.post(
          QUOTATIONS_URL,
          quotationInput(a, {
            leadId: lead.id,
            lines: [{ itemId: a.bolt.id, qty: '1.5', rate: '1', discountPct: '0', gstRate: 12 }],
          }),
        );
        expect(response.statusCode).toBe(400);
        expect(await stageOf(a, lead)).toBe('New');
        expect(await stageAudits(lead.id)).toHaveLength(0);
        expect(await quotationsOfLead(lead.id)).toHaveLength(0);
      });

      // The database refuses one of the two audit rows, so the save breaks halfway whichever of
      // the two writes comes first. This file holds the test database alone (advisory lock).
      it.each(['crm.lead.stage', 'sales.quotation.create'])(
        'a failure while writing %s rolls back the quotation AND the stage move',
        async (action) => {
          const lead = await addCustomerLead(a, `Broken ${action}`);
          await tdb.db.execute(
            sql.raw(
              `alter table audit_log add constraint test_refuse_action check (action <> '${action}') not valid`,
            ),
          );
          try {
            const response = await a.admin.browser.post(
              QUOTATIONS_URL,
              quotationInput(a, { leadId: lead.id }),
            );
            // The API's safety net for a CHECK violation: 400 without any field, so the input was fine.
            expect(response.statusCode, response.body).toBe(400);
            expect(fieldsOf(response)).toEqual([]);
          } finally {
            await tdb.db.execute(sql`alter table audit_log drop constraint test_refuse_action`);
          }
          expect(await stageOf(a, lead)).toBe('New');
          expect(await stageAudits(lead.id)).toHaveLength(0);
          expect(await quotationsOfLead(lead.id)).toHaveLength(0);

          // The same save works once the database accepts it.
          await createQuotation(a, { leadId: lead.id });
          expect(await stageOf(a, lead)).toBe('Proposal');
        },
      );
    });

    describe('the lead must be of the quotation’s customer', () => {
      it('refuses a lead of another customer or of no customer (customer_mismatch); no move', async () => {
        const other = await addCustomerLead(a, 'Gujarat Lead', { customerId: a.customerGj.id });
        const none = await addCustomerLead(a, 'No Customer', { customerId: null });
        for (const lead of [other, none]) {
          expect(await refusedLead(a, { leadId: lead.id }), lead.personName).toBe(
            'customer_mismatch',
          );
          expect(await stageOf(a, lead)).toBe('New');
          expect(await quotationsOfLead(lead.id)).toHaveLength(0);
        }
        // The same lead is fine on its own customer's quotation.
        await createQuotation(a, { customerId: a.customerGj.id, leadId: other.id });
        expect(await stageOf(a, other)).toBe('Proposal');
      });

      it('an edit is checked when the lead or the customer changes', async () => {
        const mh = await addCustomerLead(a, 'Edit Pune');
        const gj = await addCustomerLead(a, 'Edit Surat', { customerId: a.customerGj.id });
        const quotation = await createQuotation(a, { leadId: mh.id });

        const refusals = [
          await patchQuotation(a, quotation.id, { leadId: gj.id }),
          await patchQuotation(a, quotation.id, { customerId: a.customerGj.id, leadId: mh.id }),
        ];
        for (const response of refusals) {
          expect(response.statusCode, response.body).toBe(400);
          expect(fieldsOf(response)).toEqual([
            expect.objectContaining({ path: 'leadId', code: 'customer_mismatch' }),
          ]);
        }
        expect(await stageOf(a, gj)).toBe('New');

        // Both together, or the customer without a lead, are fine.
        const both = await editQuotation(a, quotation.id, {
          customerId: a.customerGj.id,
          leadId: gj.id,
        });
        expect(both).toMatchObject({ customer: { id: a.customerGj.id }, lead: { id: gj.id } });
        expect((await editQuotation(a, quotation.id, { leadId: null })).lead).toBeNull();
      });

      it('an older draft with a mismatched lead can still be edited while both stay the same', async () => {
        const lead = await addCustomerLead(a, 'Older Mismatch', { customerId: null });
        const quotation = await createQuotation(a);
        // Saved before the rule existed.
        await tdb.db
          .update(quotations)
          .set({ leadId: lead.id })
          .where(eq(quotations.id, quotation.id));
        const kept = await editQuotation(a, quotation.id, { leadId: lead.id, notes: 'Kept' });
        expect(kept).toMatchObject({ notes: 'Kept', lead: { id: lead.id } });
        expect(await stageOf(a, lead)).toBe('New');
      });
    });

    describe('GET /api/sales/quotations?leadId=', () => {
      async function listed(co: SalesCompany, query: string, as: SignedInUser = co.admin) {
        const response = await as.browser.get(`${QUOTATIONS_URL}?${query}`);
        expect(response.statusCode, response.body).toBe(200);
        const page = quotationListResponseSchema.parse(response.json());
        return { total: page.total, ids: page.items.map((row) => row.id).sort() };
      }

      it('returns only that lead’s quotations, also with other filters', async () => {
        const lead = await addCustomerLead(a, 'List One');
        const other = await addCustomerLead(a, 'List Two');
        const empty = await addCustomerLead(a, 'List None');
        const draft = await createQuotation(a, { leadId: lead.id });
        const sent = await createQuotation(a, { leadId: lead.id });
        await actOnQuotation(a, sent.id, 'post');
        await createQuotation(a, { leadId: other.id });
        await createQuotation(a);

        expect(await listed(a, `leadId=${lead.id}`)).toEqual({
          total: 2,
          ids: [draft.id, sent.id].sort(),
        });
        expect(await listed(a, `leadId=${lead.id}&status=SENT`)).toEqual({
          total: 1,
          ids: [sent.id],
        });
        expect(await listed(a, `leadId=${empty.id}`)).toEqual({ total: 0, ids: [] });
        expect((await a.admin.browser.get(`${QUOTATIONS_URL}?leadId=x`)).statusCode).toBe(400);

        // The export follows the same filter: the title row and this lead's two quotations.
        const exported = await a.admin.browser.get(`${QUOTATIONS_URL}/export?leadId=${lead.id}`);
        expect(exported.statusCode).toBe(200);
        expect(await readXlsxRows(exported.rawPayload)).toHaveLength(3);
      });

      it("another company's lead id finds nothing", async () => {
        const lead = await addCustomerLead(a, 'List Private');
        await createQuotation(a, { leadId: lead.id });
        expect(await listed(b, `leadId=${lead.id}`)).toEqual({ total: 0, ids: [] });
      });
    });

    describe('isolation', () => {
      it("company B cannot link A's lead: refused as not found, A's lead does not move", async () => {
        const lead = await addCustomerLead(a, 'Private Person');
        const response = await b.admin.browser.post(
          QUOTATIONS_URL,
          quotationInput(b, { leadId: lead.id }),
        );
        expect(response.statusCode).toBe(400);
        // Never `customer_mismatch`: that would tell B that the lead exists.
        expect(fieldsOf(response)).toEqual([
          expect.objectContaining({ path: 'leadId', code: 'reference_not_found' }),
        ]);
        expect(response.body).not.toContain('Private Person');

        const own = await createQuotation(b);
        const edit = await patchQuotation(b, own.id, { leadId: lead.id });
        expect(edit.statusCode).toBe(400);
        expect(fieldsOf(edit)[0]?.code).toBe('reference_not_found');

        expect(await stageOf(a, lead)).toBe('New');
        expect(await stageAudits(lead.id)).toHaveLength(0);
        expect(await quotationsOfLead(lead.id)).toHaveLength(0);
      });

      it("each company's lead moves to its own stage, whatever the other chose", async () => {
        const own = await setUpSalesCompany(app, tdb.db, 'Quotation Lead Own Stage');
        const contacted = await leadStageNamed(own.admin, 'Contacted');
        expectStatus(await putQuotationStage(own.admin, contacted.id), 200);
        const ownLead = await addCustomerLead(own, 'Own Lead');
        const aLead = await addCustomerLead(a, 'A Lead');
        await createQuotation(own, { leadId: ownLead.id });
        await createQuotation(a, { leadId: aLead.id });
        expect(await stageOf(own, ownLead)).toBe('Contacted');
        expect(await stageOf(a, aLead)).toBe('Proposal');
        const [stored] = await tdb.db.select().from(leads).where(eq(leads.id, ownLead.id));
        expect(stored).toMatchObject({ companyId: own.companyId, stageId: contacted.id });
      });
    });
  },
);
