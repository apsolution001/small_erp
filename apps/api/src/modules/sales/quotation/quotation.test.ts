/**
 * Quotations: draft CRUD with server-computed GST (INTRA vs INTER by the customer's BILLING state,
 * totals = sum of lines, the client's amounts ignored), reference rules (inactive / other company
 * / unknown customer, payment term, CRM lead and items; UOM decimals), the life cycle (post
 * assigns QUO-MMYY-NNNN from the document date, posted is never edited, cancel rules), no stock
 * movement, the CRM lead link, list filters, Excel export, audit, isolation and permissions.
 * The lead's stage move and its customer rule are tested in quotation-lead.test.ts.
 */
import {
  customerSchema,
  leadDetailSchema,
  quotationListResponseSchema,
  quotationSchema,
  type Quotation,
  type QuotationInput,
} from '@erp/shared';
import { and, eq } from 'drizzle-orm';
import type { FastifyInstance } from 'fastify';
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import { auditLog, companies, quotations, stockLedger } from '../../../db/schema/index.js';
import {
  acquireTestDatabase,
  DB_HOOK_TIMEOUT_MS,
  testDatabaseUrl,
  type TestDatabase,
} from '../../../db/testing/test-database.js';
import { balanceDrift } from '../../../core/stock/test-support.js';
import { readXlsxRows } from '../../../core/export/test-support.js';
import { buildTestApp } from '../../../core/testing.js';
import { signInWithRole, type SignedInUser } from '../../settings/users/test-support.js';
import {
  addSalesItem,
  deactivateMaster,
  errorOf,
  expectStatus,
  fieldsOf,
  setUpSalesCompany,
  type SalesCompany,
} from '../sales-common/test-support.js';

const BASE = '/api/sales/quotations';

describe.skipIf(testDatabaseUrl() === null)('quotations (needs the test database)', () => {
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
    a = await setUpSalesCompany(app, tdb.db, 'Quotation Company A');
    b = await setUpSalesCompany(app, tdb.db, 'Quotation Company B');
  }, DB_HOOK_TIMEOUT_MS);

  afterEach(async () => {
    expect(await balanceDrift(tdb.db, a.companyId)).toEqual([]);
    expect(await balanceDrift(tdb.db, b.companyId)).toEqual([]);
  });

  afterAll(async () => {
    await app.close();
    await tdb.release();
  });

  function quotationInput(co: SalesCompany, overrides: Partial<QuotationInput> = {}) {
    return {
      customerId: co.customerMh.id,
      documentDate: '2026-12-05',
      validUntil: '2026-12-31',
      paymentTermId: co.paymentTermId,
      notes: 'Prices firm for the month',
      lines: [
        { itemId: co.steel.id, qty: '10', rate: '150', discountPct: '5', gstRate: 18 },
        { itemId: co.bolt.id, qty: '4', rate: '12.5', discountPct: '0', gstRate: 12 },
      ],
      ...overrides,
    } satisfies QuotationInput;
  }

  async function createQuotation(co: SalesCompany, body: object = quotationInput(co)) {
    const response = await co.admin.browser.post(BASE, body);
    expectStatus(response, 201);
    return quotationSchema.parse(response.json());
  }

  async function postQuotation(co: SalesCompany, id: string): Promise<Quotation> {
    const response = await co.admin.browser.post(`${BASE}/${id}/post`);
    expectStatus(response, 200);
    return quotationSchema.parse(response.json());
  }

  /** A CRM lead (deal) of the company's Maharashtra customer, in its first open stage. */
  async function addLeadDeal(co: SalesCompany, title: string) {
    const response = await co.admin.browser.post('/api/crm/leads', {
      title,
      personName: 'Buyer',
      source: 'OTHER',
      customerId: co.customerMh.id,
    });
    expectStatus(response, 201);
    return leadDetailSchema.parse(response.json());
  }

  function patch(as: SignedInUser, id: string, body: object) {
    return as.browser.request({ method: 'PATCH', url: `${BASE}/${id}`, payload: body });
  }

  function remove(as: SignedInUser, id: string) {
    return as.browser.request({ method: 'DELETE', url: `${BASE}/${id}` });
  }

  function audits(action: string, entityId: string) {
    return tdb.db
      .select()
      .from(auditLog)
      .where(and(eq(auditLog.action, action), eq(auditLog.entityId, entityId)));
  }

  describe('draft and GST', () => {
    it('creates a draft with amounts computed on the server (INTRA: CGST + SGST)', async () => {
      const quotation = await createQuotation(a, {
        ...quotationInput(a),
        // Amounts sent by the browser are never read.
        lines: quotationInput(a).lines.map((line) => ({
          ...line,
          taxableAmount: '1',
          lineTotal: '1',
        })),
      });
      expect(quotation).toMatchObject({
        status: 'DRAFT',
        number: null,
        postedAt: null,
        cancelledAt: null,
        documentDate: '2026-12-05',
        validUntil: '2026-12-31',
        notes: 'Prices firm for the month',
        customer: {
          id: a.customerMh.id,
          code: 'CUS-MH',
          name: 'Pune Engineering',
          stateCode: '27',
        },
        paymentTerm: { id: a.paymentTermId, name: 'Net 30' },
        lead: null,
        taxMode: 'INTRA',
        taxableTotal: '1475.00',
        cgstTotal: '131.25',
        sgstTotal: '131.25',
        igstTotal: '0.00',
        grandTotal: '1737.50',
      });
      expect(quotation.lines).toEqual([
        {
          id: expect.any(String) as string,
          lineNo: 1,
          item: { id: a.steel.id, code: 'STEEL', name: 'Steel Rod', uomCode: 'KG', uomDecimals: 3 },
          qty: '10.000',
          enteredQty: '10.000',
          enteredUom: { id: a.steel.uom.id, code: 'KG', decimals: 3 },
          uomFactor: '1.000',
          rate: '150.00',
          discountPct: '5.00',
          gstRate: 18,
          taxableAmount: '1425.00',
          cgstAmount: '128.25',
          sgstAmount: '128.25',
          igstAmount: '0.00',
          lineTotal: '1681.50',
        },
        expect.objectContaining({
          lineNo: 2,
          qty: '4.000',
          rate: '12.50',
          gstRate: 12,
          taxableAmount: '50.00',
          cgstAmount: '3.00',
          sgstAmount: '3.00',
          lineTotal: '56.00',
        }),
      ]);
      expect((await a.admin.browser.get(`${BASE}/${quotation.id}`)).json()).toEqual(quotation);
      const [audit] = await audits('sales.quotation.create', quotation.id);
      expect(audit).toMatchObject({
        userId: a.userId,
        companyId: a.companyId,
        entityType: 'quotation',
        changes: { customerId: { to: a.customerMh.id }, grandTotal: { to: '1737.50' } },
      });
    });

    it('uses IGST for a customer billed in another state (INTER)', async () => {
      const quotation = await createQuotation(
        a,
        quotationInput(a, { customerId: a.customerGj.id }),
      );
      expect(quotation).toMatchObject({
        taxMode: 'INTER',
        customer: { stateCode: '24' },
        taxableTotal: '1475.00',
        cgstTotal: '0.00',
        sgstTotal: '0.00',
        igstTotal: '262.50',
        grandTotal: '1737.50',
      });
      expect(quotation.lines.map((line) => line.igstAmount)).toEqual(['256.50', '6.00']);
    });

    it('splits GST by the BILLING state, never the shipping state', async () => {
      const response = await a.admin.browser.post('/api/masters/customers', {
        code: 'CUS-SPLIT',
        name: 'Billed in Gujarat, shipped to Pune',
        billing: { stateCode: '24' },
        shippingSameAsBilling: false,
        shipping: { stateCode: '27' },
      });
      expectStatus(response, 201);
      const customer = customerSchema.parse(response.json());
      const quotation = await createQuotation(
        a,
        quotationInput(a, { customerId: customer.id, paymentTermId: null }),
      );
      expect(quotation).toMatchObject({ taxMode: 'INTER', customer: { stateCode: '24' } });
    });

    it('uses IGST while the company has no GST state', async () => {
      const noState = await setUpSalesCompany(app, tdb.db, 'Quotation No State Co');
      await tdb.db
        .update(companies)
        .set({ stateCode: null })
        .where(eq(companies.id, noState.companyId));
      const quotation = await createQuotation(noState, quotationInput(noState));
      expect(quotation.taxMode).toBe('INTER');
    });

    it('validates the body: customer, dates, lines, GST rate, quantity', async () => {
      const response = await a.admin.browser.post(BASE, {
        customerId: 'x',
        documentDate: '2026-02-30',
        validUntil: 'soon',
        lines: [{ itemId: a.steel.id, qty: '0', rate: '1', gstRate: 7 }],
      });
      expect(response.statusCode).toBe(400);
      expect(fieldsOf(response).map((f) => f.path)).toEqual(
        expect.arrayContaining([
          'customerId',
          'documentDate',
          'validUntil',
          'lines.0.qty',
          'lines.0.gstRate',
        ]),
      );
      const empty = await a.admin.browser.post(BASE, { ...quotationInput(a), lines: [] });
      expect(fieldsOf(empty).map((f) => f.path)).toEqual(['lines']);
      const noCustomer = await a.admin.browser.post(BASE, {
        ...quotationInput(a),
        customerId: undefined,
      });
      expect(fieldsOf(noCustomer).map((f) => f.path)).toEqual(['customerId']);
    });

    it('refuses more decimals than the unit allows (field error per line)', async () => {
      const response = await a.admin.browser.post(
        BASE,
        quotationInput(a, {
          lines: [
            { itemId: a.steel.id, qty: '1.125', rate: '1', discountPct: '0', gstRate: 18 },
            { itemId: a.bolt.id, qty: '1.5', rate: '1', discountPct: '0', gstRate: 12 },
          ],
        }),
      );
      expect(response.statusCode).toBe(400);
      expect(fieldsOf(response)).toEqual([
        { path: 'lines.1.qty', code: 'too_many_decimals', message: 'NOS allows no decimals.' },
      ]);
    });

    it('refuses inactive, unknown and other-company references in one answer', async () => {
      const old = await addSalesItem(a, 'OLD-ITEM', a.steel);
      await deactivateMaster(a, 'items', old.id);
      const otherLead = await addLeadDeal(b, 'B only');
      const response = await a.admin.browser.post(
        BASE,
        quotationInput(a, {
          customerId: b.customerMh.id,
          paymentTermId: b.paymentTermId,
          leadId: otherLead.id,
          lines: [
            { itemId: old.id, qty: '1', rate: '1', discountPct: '0', gstRate: 18 },
            { itemId: b.steel.id, qty: '1', rate: '1', discountPct: '0', gstRate: 18 },
          ],
        }),
      );
      expect(response.statusCode).toBe(400);
      expect(fieldsOf(response)).toEqual(
        expect.arrayContaining([
          expect.objectContaining({ path: 'customerId', code: 'reference_not_found' }),
          expect.objectContaining({ path: 'paymentTermId', code: 'reference_not_found' }),
          expect.objectContaining({ path: 'leadId', code: 'reference_not_found' }),
          {
            path: 'lines.0.itemId',
            code: 'reference_inactive',
            message: 'Item OLD-ITEM is inactive. Choose an active one.',
          },
          expect.objectContaining({ path: 'lines.1.itemId', code: 'reference_not_found' }),
        ]),
      );
    });

    it('refuses an inactive customer, but keeps one that was saved on the draft', async () => {
      const co = await setUpSalesCompany(app, tdb.db, 'Quotation Inactive Co');
      const quotation = await createQuotation(co, quotationInput(co));
      await deactivateMaster(co, 'customers', co.customerMh.id);
      const fresh = await co.admin.browser.post(BASE, quotationInput(co));
      expect(fieldsOf(fresh)).toEqual([
        {
          path: 'customerId',
          code: 'reference_inactive',
          message: 'Customer CUS-MH is inactive. Choose an active one.',
        },
      ]);
      const kept = await patch(co.admin, quotation.id, quotationInput(co, { notes: 'Edited' }));
      expect(kept.statusCode).toBe(200);
      expect(quotationSchema.parse(kept.json()).notes).toBe('Edited');
    });

    it('links a CRM lead of the company; the draft moves it, posting never does', async () => {
      const lead = await addLeadDeal(a, 'Pune plant expansion');
      const quotation = await createQuotation(a, quotationInput(a, { leadId: lead.id }));
      expect(quotation.lead).toEqual({
        id: lead.id,
        title: 'Pune plant expansion',
        personName: 'Buyer',
      });
      const stageNow = async () =>
        leadDetailSchema.parse((await a.admin.browser.get(`/api/crm/leads/${lead.id}`)).json())
          .stage;
      const moved = await stageNow();
      expect(moved.name).toBe('Proposal');
      await postQuotation(a, quotation.id);
      expect(await stageNow()).toEqual(moved);
    });
  });

  describe('edit and delete (draft only)', () => {
    it('updates a draft with the full input, recomputes amounts and audits the change', async () => {
      const quotation = await createQuotation(a);
      const response = await patch(
        a.admin,
        quotation.id,
        quotationInput(a, {
          customerId: a.customerGj.id,
          paymentTermId: null,
          validUntil: '',
          notes: '',
          lines: [{ itemId: a.steel.id, qty: '4', rate: '50', discountPct: '0', gstRate: 5 }],
        }),
      );
      expect(response.statusCode).toBe(200);
      const updated = quotationSchema.parse(response.json());
      expect(updated).toMatchObject({
        customer: { id: a.customerGj.id },
        paymentTerm: null,
        validUntil: null,
        notes: null,
        taxMode: 'INTER',
        taxableTotal: '200.00',
        igstTotal: '10.00',
        grandTotal: '210.00',
      });
      expect(updated.lines).toHaveLength(1);
      const [audit] = await audits('sales.quotation.update', quotation.id);
      expect(audit?.changes).toMatchObject({
        customerId: { from: a.customerMh.id, to: a.customerGj.id },
        grandTotal: { from: '1737.50', to: '210.00' },
      });
    });

    it('writes nothing for an unchanged save', async () => {
      const quotation = await createQuotation(a);
      const same = await patch(a.admin, quotation.id, quotationInput(a));
      expect(same.json()).toEqual(quotation);
      expect(await audits('sales.quotation.update', quotation.id)).toHaveLength(0);
    });

    it('deletes a draft (204, audited); a sent quotation cannot be edited or deleted', async () => {
      const draft = await createQuotation(a);
      expect((await remove(a.admin, draft.id)).statusCode).toBe(204);
      expect((await a.admin.browser.get(`${BASE}/${draft.id}`)).statusCode).toBe(404);
      expect(await audits('sales.quotation.delete', draft.id)).toHaveLength(1);

      const sent = await postQuotation(a, (await createQuotation(a)).id);
      const edit = await patch(a.admin, sent.id, quotationInput(a));
      expect(edit.statusCode).toBe(409);
      expect(errorOf(edit)).toMatchObject({
        code: 'not_allowed',
        message: "This quotation is posted, so it can't be changed. Cancel it instead.",
      });
      expect((await remove(a.admin, sent.id)).statusCode).toBe(409);
    });
  });

  describe('post and cancel', () => {
    it('posts: DRAFT → SENT with the QUO number from the document date (back-dated month)', async () => {
      const first = await postQuotation(
        a,
        (await createQuotation(a, quotationInput(a, { documentDate: '2025-03-31' }))).id,
      );
      const second = await postQuotation(
        a,
        (await createQuotation(a, quotationInput(a, { documentDate: '2025-03-01' }))).id,
      );
      const april = await postQuotation(
        a,
        (await createQuotation(a, quotationInput(a, { documentDate: '2025-04-02' }))).id,
      );
      expect([first.number, second.number, april.number]).toEqual([
        'QUO-0325-0000',
        'QUO-0325-0001',
        'QUO-0425-0000',
      ]);
      expect(first).toMatchObject({ status: 'SENT' });
      expect(first.postedAt).not.toBeNull();
      const [audit] = await audits('sales.quotation.post', first.id);
      expect(audit?.changes).toEqual({
        number: { to: 'QUO-0325-0000' },
        status: { from: 'DRAFT', to: 'SENT' },
      });

      const again = await a.admin.browser.post(`${BASE}/${first.id}/post`);
      expect(again.statusCode).toBe(409);
      expect(errorOf(again).message).toBe('This quotation is already posted.');
    });

    it('never moves stock', async () => {
      const sent = await postQuotation(a, (await createQuotation(a)).id);
      const rows = await tdb.db
        .select()
        .from(stockLedger)
        .where(eq(stockLedger.documentId, sent.id));
      expect(rows).toEqual([]);
    });

    it("company B's series is separate from company A's", async () => {
      const posted = await postQuotation(
        b,
        (await createQuotation(b, quotationInput(b, { documentDate: '2025-03-10' }))).id,
      );
      expect(posted.number).toBe('QUO-0325-0000');
    });

    it('cancels a sent quotation: SENT → CANCELLED, audited; never twice', async () => {
      const sent = await postQuotation(a, (await createQuotation(a)).id);
      const response = await a.admin.browser.post(`${BASE}/${sent.id}/cancel`);
      expect(response.statusCode).toBe(200);
      const cancelled = quotationSchema.parse(response.json());
      expect(cancelled).toMatchObject({ status: 'CANCELLED', number: sent.number });
      expect(cancelled.cancelledAt).not.toBeNull();
      expect(await audits('sales.quotation.cancel', sent.id)).toHaveLength(1);

      const twice = await a.admin.browser.post(`${BASE}/${sent.id}/cancel`);
      expect(errorOf(twice).message).toBe('This quotation is already cancelled.');
      const post = await a.admin.browser.post(`${BASE}/${sent.id}/post`);
      expect(errorOf(post).message).toBe("This quotation is cancelled, so it can't be posted.");
    });

    it('a draft is deleted, not cancelled', async () => {
      const draft = await createQuotation(a);
      const response = await a.admin.browser.post(`${BASE}/${draft.id}/cancel`);
      expect(response.statusCode).toBe(409);
      expect(errorOf(response).message).toBe(
        'This quotation is a draft. Delete it instead of cancelling.',
      );
    });
  });

  describe('list and export', () => {
    it('filters by status, customer and dates, searches number and customer name, sorts', async () => {
      const co = await setUpSalesCompany(app, tdb.db, 'Quotation List Co');
      const one = await createQuotation(co, quotationInput(co, { documentDate: '2026-01-10' }));
      const two = await postQuotation(
        co,
        (
          await createQuotation(
            co,
            quotationInput(co, { customerId: co.customerGj.id, documentDate: '2026-02-10' }),
          )
        ).id,
      );
      const list = async (query: string) =>
        quotationListResponseSchema
          .parse((await co.admin.browser.get(`${BASE}?${query}`)).json())
          .items.map((row) => row.id);

      expect(await list('sort=documentDate')).toEqual([one.id, two.id]);
      expect(await list('sort=documentDate&dir=desc')).toEqual([two.id, one.id]);
      expect(await list('status=SENT')).toEqual([two.id]);
      expect(await list(`customerId=${co.customerMh.id}`)).toEqual([one.id]);
      expect(await list('dateFrom=2026-02-01&dateTo=2026-02-28')).toEqual([two.id]);
      expect(await list('q=surat')).toEqual([two.id]);
      expect(await list(`q=${encodeURIComponent(two.number ?? '')}`)).toEqual([two.id]);
      const page = quotationListResponseSchema.parse(
        (await co.admin.browser.get(`${BASE}?pageSize=1&q=pune`)).json(),
      );
      expect(page).toMatchObject({ total: 1, page: 1, pageSize: 1 });
      expect(page.items[0]).not.toHaveProperty('lines');
      expect((await co.admin.browser.get(`${BASE}?status=POSTED`)).statusCode).toBe(400);
    });

    it('exports the filtered rows as Excel and audits the export', async () => {
      const co = await setUpSalesCompany(app, tdb.db, 'Quotation Export Co');
      const sent = await postQuotation(co, (await createQuotation(co)).id);
      const response = await co.admin.browser.get(`${BASE}/export?status=SENT`);
      expect(response.statusCode).toBe(200);
      expect(response.headers['content-type']).toMatch(/spreadsheetml\.sheet/);
      expect(response.headers['content-disposition']).toMatch(/quotations-.*\.xlsx/);
      const rows = await readXlsxRows(response.rawPayload);
      expect(rows[0]).toEqual([
        'Number',
        'Date',
        'Customer code',
        'Customer',
        'Status',
        'Valid until',
        'Payment term',
        'Lead',
        'GST',
        'Taxable',
        'CGST',
        'SGST',
        'IGST',
        'Total',
      ]);
      expect(rows).toHaveLength(2);
      expect(rows[1]?.slice(0, 5)).toEqual([
        sent.number ?? '',
        '2026-12-05',
        'CUS-MH',
        'Pune Engineering',
        'Sent',
      ]);
      const [audit] = await tdb.db
        .select()
        .from(auditLog)
        .where(
          and(eq(auditLog.action, 'sales.quotation.export'), eq(auditLog.companyId, co.companyId)),
        );
      expect(audit?.changes).toMatchObject({ rows: 1, filters: { status: 'SENT' } });
    });
  });

  describe('isolation and permissions', () => {
    it("another company's quotation is not found, for every action", async () => {
      const quotation = await createQuotation(a);
      for (const response of [
        await b.admin.browser.get(`${BASE}/${quotation.id}`),
        await patch(b.admin, quotation.id, quotationInput(b)),
        await remove(b.admin, quotation.id),
        await b.admin.browser.post(`${BASE}/${quotation.id}/post`),
        await b.admin.browser.post(`${BASE}/${quotation.id}/cancel`),
      ]) {
        expect(response.statusCode).toBe(404);
      }
      const listB = quotationListResponseSchema.parse((await b.admin.browser.get(BASE)).json());
      expect(listB.items.map((row) => row.id)).not.toContain(quotation.id);
      const [stored] = await tdb.db
        .select()
        .from(quotations)
        .where(eq(quotations.id, quotation.id));
      expect(stored?.status).toBe('DRAFT');
    });

    it("a company_id sent in the body is ignored: the session's company owns the draft", async () => {
      const response = await b.admin.browser.post(BASE, {
        ...quotationInput(b),
        companyId: a.companyId,
        company_id: a.companyId,
      });
      expectStatus(response, 201);
      const id = quotationSchema.parse(response.json()).id;
      const [stored] = await tdb.db.select().from(quotations).where(eq(quotations.id, id));
      expect(stored?.companyId).toBe(b.companyId);
      expect((await a.admin.browser.get(`${BASE}/${id}`)).statusCode).toBe(404);
    });

    it('checks the permission of every action; Manager has them by default', async () => {
      const draft = await createQuotation(a);
      const sent = await postQuotation(a, (await createQuotation(a)).id);
      const staff = await signInWithRole(app, a.admin, 'Staff', 'Staff Seller');
      expect((await staff.browser.get(BASE)).statusCode).toBe(403);
      const manager = await signInWithRole(app, a.admin, 'Manager', 'Sales Manager');
      expect((await manager.browser.get(BASE)).statusCode).toBe(200);

      expectStatus(
        await a.admin.browser.post('/api/settings/roles', {
          name: 'Quotation viewer',
          permissions: ['sales.quotation.view'],
        }),
        201,
      );
      const viewer = await signInWithRole(app, a.admin, 'Quotation viewer', 'Viewer');
      expect((await viewer.browser.get(BASE)).statusCode).toBe(200);
      expect((await viewer.browser.get(`${BASE}/${draft.id}`)).statusCode).toBe(200);
      const denied = [
        await viewer.browser.post(BASE, quotationInput(a)),
        await patch(viewer, draft.id, quotationInput(a)),
        await remove(viewer, draft.id),
        await viewer.browser.post(`${BASE}/${draft.id}/post`),
        await viewer.browser.post(`${BASE}/${sent.id}/cancel`),
        await viewer.browser.get(`${BASE}/export`),
      ];
      expect(denied.map((response) => response.statusCode)).toEqual([403, 403, 403, 403, 403, 403]);
      const [stored] = await tdb.db.select().from(quotations).where(eq(quotations.id, sent.id));
      expect(stored?.status).toBe('SENT');
    });
  });
});
