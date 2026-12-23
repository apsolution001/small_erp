/**
 * Quotations of a company that does not require posting them (owner 2026-12-23): saving posts the
 * quotation in the same transaction (number, SENT, ONE audit row) with only the create / edit
 * permission; an older draft is posted by its next save or by Post; a sent quotation stays
 * editable until a sales order of any status refers to it, keeping its number, status and month.
 * `editable` of the detail answer must always agree with what PATCH does.
 * The switches themselves: sales-posting.test.ts. The lead: lead-timeline-posting.test.ts.
 */
import { quotationSchema, type Quotation, type QuotationInput } from '@erp/shared';
import { and, eq, sql } from 'drizzle-orm';
import type { FastifyInstance } from 'fastify';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { buildTestApp } from '../../../core/testing.js';
import { auditLog, quotations } from '../../../db/schema/index.js';
import {
  acquireTestDatabase,
  DB_HOOK_TIMEOUT_MS,
  testDatabaseUrl,
  type TestDatabase,
} from '../../../db/testing/test-database.js';
import { addRole } from '../../crm/lead/test-support.js';
import { signInWithRole } from '../../settings/users/test-support.js';
import {
  errorOf,
  expectStatus,
  fieldsOf,
  setSalesPosting,
  setUpSalesCompany,
  type SalesCompany,
} from '../sales-common/test-support.js';
import {
  actOnOrder,
  createOrder,
  deleteOrder,
  fromQuotation,
} from '../sales-order/test-support.js';
import {
  actOnQuotation,
  createQuotation,
  editQuotation,
  patchQuotation,
  quotationInput,
  QUOTATIONS_URL,
  readQuotation,
} from './test-support.js';

describe.skipIf(testDatabaseUrl() === null)(
  'quotations posted by saving (needs the test database)',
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
      a = await setUpSalesCompany(app, tdb.db, 'Quotation Posting A');
      b = await setUpSalesCompany(app, tdb.db, 'Quotation Posting B');
    }, DB_HOOK_TIMEOUT_MS);

    afterAll(async () => {
      await app.close();
      await tdb.release();
    });

    const postingOff = (co: SalesCompany) =>
      setSalesPosting(co, { quotationPostingRequired: false });
    const postingOn = (co: SalesCompany) => setSalesPosting(co);

    /** A DRAFT saved while posting was still required; posting is off afterwards. */
    async function olderDraft(overrides: Partial<QuotationInput> = {}): Promise<Quotation> {
      await postingOn(a);
      const draft = await createQuotation(a, overrides);
      expect(draft).toMatchObject({ status: 'DRAFT', number: null, editable: true });
      await postingOff(a);
      return draft;
    }

    /** Every audit row of one quotation, whatever the action. */
    function auditsOf(id: string) {
      return tdb.db
        .select()
        .from(auditLog)
        .where(and(eq(auditLog.entityType, 'quotation'), eq(auditLog.entityId, id)));
    }

    const actionsOf = async (id: string) => (await auditsOf(id)).map((row) => row.action).sort();

    describe('create', () => {
      it('answers a SENT quotation with its number and posting time, in one audit row', async () => {
        await postingOff(a);
        const quotation = await createQuotation(a, { documentDate: '2026-01-15' });
        expect(quotation).toMatchObject({
          status: 'SENT',
          number: 'QUO-0126-0000',
          cancelledAt: null,
          salesOrder: null,
          editable: true,
          grandTotal: '1770.00',
        });
        expect(quotation.postedAt).not.toBeNull();
        expect(await readQuotation(a, quotation.id)).toEqual(quotation);
        const [stored] = await tdb.db
          .select()
          .from(quotations)
          .where(eq(quotations.id, quotation.id));
        expect(stored).toMatchObject({ companyId: a.companyId, postedBy: a.userId });

        const rows = await auditsOf(quotation.id);
        expect(rows).toHaveLength(1);
        expect(rows[0]).toMatchObject({
          action: 'sales.quotation.create',
          userId: a.userId,
          companyId: a.companyId,
          changes: {
            customerId: { to: a.customerMh.id },
            grandTotal: { to: '1770.00' },
            number: { to: 'QUO-0126-0000' },
            status: { to: 'SENT' },
          },
        });
      });

      it('needs only the create permission; Post itself stays refused', async () => {
        await addRole(a.admin, 'Quotation Creator', [
          'sales.quotation.view',
          'sales.quotation.create',
        ]);
        const creator = await signInWithRole(app, a.admin, 'Quotation Creator');
        const draft = await olderDraft();
        const created = await createQuotation(a, {}, creator);
        expect(created.status).toBe('SENT');
        expect(created.number).toMatch(/^QUO-1226-\d{4}$/);
        const [stored] = await tdb.db
          .select()
          .from(quotations)
          .where(eq(quotations.id, created.id));
        expect(stored?.postedBy).toBe(creator.id);

        const post = await creator.browser.post(`${QUOTATIONS_URL}/${draft.id}/post`);
        expect(post.statusCode).toBe(403);
        expect((await readQuotation(a, draft.id)).status).toBe('DRAFT');
      });

      it('a refused save uses no number: the next one is consecutive', async () => {
        await postingOff(a);
        const first = await createQuotation(a, { documentDate: '2026-02-03' });
        const refused = await a.admin.browser.post(
          QUOTATIONS_URL,
          quotationInput(a, {
            documentDate: '2026-02-04',
            lines: [{ itemId: a.bolt.id, qty: '1.5', rate: '1', discountPct: '0', gstRate: 12 }],
          }),
        );
        expect(refused.statusCode).toBe(400);
        const second = await createQuotation(a, { documentDate: '2026-02-05' });
        expect([first.number, second.number]).toEqual(['QUO-0226-0000', 'QUO-0226-0001']);
      });

      // The audit row is written after the number was taken, so this save breaks halfway.
      it('a save that fails after its number was taken leaves no quotation and no gap', async () => {
        await postingOff(a);
        const first = await createQuotation(a, { documentDate: '2026-03-03' });
        await tdb.db.execute(
          sql`alter table audit_log add constraint test_refuse_action check (action <> 'sales.quotation.create') not valid`,
        );
        try {
          const failed = await a.admin.browser.post(
            QUOTATIONS_URL,
            quotationInput(a, { documentDate: '2026-03-04' }),
          );
          // The API's safety net for a CHECK violation: 400 without any field.
          expect(failed.statusCode, failed.body).toBe(400);
          expect(fieldsOf(failed)).toEqual([]);
        } finally {
          await tdb.db.execute(sql`alter table audit_log drop constraint test_refuse_action`);
        }
        const left = await tdb.db
          .select()
          .from(quotations)
          .where(
            and(eq(quotations.companyId, a.companyId), eq(quotations.documentDate, '2026-03-04')),
          );
        expect(left).toEqual([]);
        const second = await createQuotation(a, { documentDate: '2026-03-05' });
        expect([first.number, second.number]).toEqual(['QUO-0326-0000', 'QUO-0326-0001']);
      });
    });

    describe('an older draft', () => {
      it('is posted by an unchanged save, audited as a post', async () => {
        const draft = await olderDraft({ documentDate: '2026-04-10' });
        const sent = await editQuotation(a, draft.id, { documentDate: '2026-04-10' });
        expect(sent).toMatchObject({ status: 'SENT', number: 'QUO-0426-0000', editable: true });
        expect(sent.postedAt).not.toBeNull();
        expect(sent.lines).toEqual(draft.lines);

        const rows = await auditsOf(draft.id);
        expect(rows).toHaveLength(2);
        expect(rows.find((row) => row.action === 'sales.quotation.post')?.changes).toEqual({
          number: { to: 'QUO-0426-0000' },
          status: { from: 'DRAFT', to: 'SENT' },
        });
      });

      it('is posted by a changed save, in the month of its new date, with one audit row', async () => {
        const draft = await olderDraft({ documentDate: '2026-04-20' });
        const sent = await editQuotation(a, draft.id, {
          documentDate: '2026-05-02',
          notes: 'Final offer',
        });
        expect(sent).toMatchObject({
          status: 'SENT',
          number: 'QUO-0526-0000',
          documentDate: '2026-05-02',
          notes: 'Final offer',
        });
        const rows = await auditsOf(draft.id);
        expect(rows).toHaveLength(2);
        expect(rows.find((row) => row.action === 'sales.quotation.update')?.changes).toEqual({
          documentDate: { from: '2026-04-20', to: '2026-05-02' },
          notes: { from: null, to: 'Final offer' },
          number: { to: 'QUO-0526-0000' },
          status: { from: 'DRAFT', to: 'SENT' },
        });
      });

      it('is posted by a user who may edit but not post', async () => {
        const draft = await olderDraft();
        await addRole(a.admin, 'Quotation Editor', [
          'sales.quotation.view',
          'sales.quotation.edit',
        ]);
        const editor = await signInWithRole(app, a.admin, 'Quotation Editor');
        const response = await patchQuotation(a, draft.id, {}, editor);
        expectStatus(response, 200);
        expect(quotationSchema.parse(response.json()).status).toBe('SENT');
      });

      it('stays a draft until then, and the Post route still posts it once', async () => {
        const draft = await olderDraft();
        expect(await readQuotation(a, draft.id)).toEqual(draft);
        const sent = await actOnQuotation(a, draft.id, 'post');
        expect(sent).toMatchObject({ status: 'SENT', editable: true });
        expect(sent.number).toMatch(/^QUO-1226-\d{4}$/);
        const again = await a.admin.browser.post(`${QUOTATIONS_URL}/${draft.id}/post`);
        expect(again.statusCode).toBe(409);
        expect(errorOf(again).message).toBe('This quotation is already posted.');
        expect(await actionsOf(draft.id)).toEqual([
          'sales.quotation.create',
          'sales.quotation.post',
        ]);
      });
    });

    describe('each switch is for its own document', () => {
      it('quotation posting off: a sales order is still saved as a draft', async () => {
        await postingOff(a);
        expect((await createQuotation(a)).status).toBe('SENT');
        expect(await createOrder(a)).toMatchObject({ status: 'DRAFT', number: null });
      });

      it('sales order posting off: a quotation is still saved as a draft', async () => {
        await setSalesPosting(a, { salesOrderPostingRequired: false });
        const draft = await createQuotation(a);
        expect(draft).toMatchObject({ status: 'DRAFT', number: null, postedAt: null });
        const sent = await actOnQuotation(a, draft.id, 'post');
        expect(sent.editable).toBe(false);
        expect((await patchQuotation(a, draft.id, { notes: 'No' })).statusCode).toBe(409);
      });

      it("company B keeps its own: drafts in B, and A's sent quotation is not found from B", async () => {
        await postingOff(a);
        const own = await createQuotation(a);
        expect((await createQuotation(b)).status).toBe('DRAFT');
        expect((await patchQuotation(b, own.id, { notes: 'From B' })).statusCode).toBe(404);
        expect((await b.admin.browser.get(`${QUOTATIONS_URL}/${own.id}`)).statusCode).toBe(404);
        expect(await readQuotation(a, own.id)).toEqual(own);
      });
    });

    describe('editing a sent quotation', () => {
      let edits = 0;

      /** `editable` says yes, and a real change is saved: number, status and posting time stay. */
      async function expectEditable(id: string): Promise<void> {
        const before = await readQuotation(a, id);
        expect(before.editable).toBe(true);
        edits += 1;
        const notes = `Edit ${edits}`;
        const response = await patchQuotation(a, id, { notes });
        expect(response.statusCode, response.body).toBe(200);
        const { number, status, postedAt } = before;
        expect(quotationSchema.parse(response.json())).toMatchObject({
          notes,
          number,
          status,
          postedAt,
          editable: true,
        });
      }

      /** `editable` says no, and the same change is a 409 that writes nothing. The message. */
      async function refusedEdit(id: string): Promise<string> {
        const before = await readQuotation(a, id);
        expect(before.editable).toBe(false);
        const response = await patchQuotation(a, id, { notes: 'Must not be saved' });
        expect(response.statusCode, response.body).toBe(409);
        expect(errorOf(response).code).toBe('not_allowed');
        expect(await readQuotation(a, id)).toEqual(before);
        return errorOf(response).message;
      }

      it('keeps number, status and posting time, recomputes amounts, audits the fields only', async () => {
        await postingOff(a);
        const sent = await createQuotation(a);
        const edited = await editQuotation(a, sent.id, {
          customerId: a.customerGj.id,
          lines: [{ itemId: a.steel.id, qty: '4', rate: '50', discountPct: '0', gstRate: 5 }],
        });
        expect(edited).toMatchObject({
          number: sent.number,
          status: 'SENT',
          postedAt: sent.postedAt,
          customer: { id: a.customerGj.id },
          taxMode: 'INTER',
          igstTotal: '10.00',
          grandTotal: '210.00',
          editable: true,
        });
        const rows = await auditsOf(sent.id);
        expect(rows).toHaveLength(2);
        const update = rows.find((row) => row.action === 'sales.quotation.update');
        expect(update?.changes).toMatchObject({ grandTotal: { from: '1770.00', to: '210.00' } });
        expect(update?.changes).not.toHaveProperty('number');
        expect(update?.changes).not.toHaveProperty('status');
      });

      it('an unchanged save writes nothing', async () => {
        await postingOff(a);
        const sent = await createQuotation(a);
        expect(await editQuotation(a, sent.id)).toEqual(sent);
        expect(await actionsOf(sent.id)).toEqual(['sales.quotation.create']);
      });

      it('takes another day of the same month; another month or year is a field error', async () => {
        await postingOff(a);
        const sent = await createQuotation(a, { documentDate: '2026-06-15' });
        const moved = await editQuotation(a, sent.id, { documentDate: '2026-06-30' });
        expect(moved).toMatchObject({ documentDate: '2026-06-30', number: sent.number });

        for (const documentDate of ['2026-07-01', '2026-05-31', '2025-06-15']) {
          const response = await patchQuotation(a, sent.id, { documentDate });
          expect(response.statusCode, documentDate).toBe(400);
          expect(fieldsOf(response), documentDate).toEqual([
            {
              path: 'documentDate',
              code: 'number_month_mismatch',
              message: `${sent.number ?? ''} is numbered for 06/2026. Choose a date in that month, or cancel this document and create a new one.`,
            },
          ]);
        }
        expect(await readQuotation(a, sent.id)).toEqual(moved);
      });

      it('is refused while a draft sales order refers to it; allowed again once that is deleted', async () => {
        await postingOff(a);
        const sent = await createQuotation(a);
        await expectEditable(sent.id);
        const order = await createOrder(a, fromQuotation(await readQuotation(a, sent.id)));
        expect(order.status).toBe('DRAFT');
        expect(await refusedEdit(sent.id)).toBe(
          "A draft sales order was made from this quotation, so it can't be changed. Delete that draft first.",
        );
        await deleteOrder(a, order.id);
        await expectEditable(sent.id);
      });

      it('is refused for good once a sales order was confirmed, even after it is cancelled', async () => {
        await postingOff(a);
        const sent = await createQuotation(a);
        const draft = await createOrder(a, fromQuotation(sent));
        const order = await actOnOrder(a, draft.id, 'post');
        expect(await refusedEdit(sent.id)).toBe(
          `Sales order ${order.number ?? ''} was made from this quotation, so it can't be changed. Cancel that order, then this quotation, and create a new one.`,
        );
        await actOnOrder(a, order.id, 'cancel');
        const cancelled = `Sales order ${order.number ?? ''} (cancelled) was made from this quotation, so it can't be changed. Cancel this quotation and create a new one.`;
        expect(await refusedEdit(sent.id)).toBe(cancelled);

        // A new draft beside the cancelled order: deleting it would not help, so it is not named.
        await createOrder(a, fromQuotation(sent));
        expect(await refusedEdit(sent.id)).toBe(cancelled);
      });

      it('is locked while posting is required, and open again when it is switched off', async () => {
        await postingOff(a);
        const sent = await createQuotation(a);
        await expectEditable(sent.id);
        await postingOn(a);
        expect(await refusedEdit(sent.id)).toBe(
          "This quotation is posted, so it can't be changed. Cancel it instead.",
        );
        await postingOff(a);
        await expectEditable(sent.id);
      });

      it('a cancelled one is never editable, and a sent one is never deleted', async () => {
        await postingOff(a);
        const sent = await createQuotation(a);
        const remove = await a.admin.browser.request({
          method: 'DELETE',
          url: `${QUOTATIONS_URL}/${sent.id}`,
        });
        expect(remove.statusCode).toBe(409);
        expect(errorOf(remove).message).toBe(
          "This quotation is posted, so it can't be deleted. Cancel it instead.",
        );
        await actOnQuotation(a, sent.id, 'cancel');
        expect(await refusedEdit(sent.id)).toBe(
          "This quotation is cancelled, so it can't be changed.",
        );
      });
    });
  },
);
