/**
 * Sales invoices: draft CRUD with server-computed GST (INTRA / INTER by the customer's BILLING
 * state, the browser's amounts ignored), due date from the payment term, multi-challan invoices,
 * the life cycle (post assigns INV-MMYY-NNNN from the document date and moves NO stock, posted is
 * never edited, cancel rules), list filters, Excel export, audit, the form helpers (challan
 * options, billable lines with their suggested price), isolation and permissions.
 *
 * Challans and sales orders are seeded straight into the database (`./test-support.ts`).
 */
import {
  salesInvoiceBillableSchema,
  salesInvoiceListResponseSchema,
  salesInvoiceSchema,
  optionsResponseSchema,
  type SalesInvoice,
  type SalesInvoiceInput,
} from '@erp/shared';
import { and, count, eq } from 'drizzle-orm';
import type { FastifyInstance } from 'fastify';
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import { auditLog, salesInvoices, stockLedger } from '../../../db/schema/index.js';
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
  errorOf,
  expectStatus,
  seedStock,
  setUpSalesCompany,
  type SalesCompany,
} from '../sales-common/test-support.js';
import { seedChallan, seedSalesOrder, type SeededDocument } from './test-support.js';

const BASE = '/api/sales/invoices';

describe.skipIf(testDatabaseUrl() === null)('sales invoices (needs the test database)', () => {
  let tdb: TestDatabase;
  let app: FastifyInstance;
  let a: SalesCompany;
  let b: SalesCompany;

  beforeAll(async () => {
    tdb = await acquireTestDatabase();
    app = await buildTestApp({ env: { RATE_LIMIT_MAX: '100000' }, deps: { db: tdb.handle } });
    a = await setUpSalesCompany(app, tdb.db, 'Invoice Company A');
    b = await setUpSalesCompany(app, tdb.db, 'Invoice Company B');
    for (const co of [a, b]) {
      await seedStock(tdb.db, co, co.steel.id, co.warehouse.id, '100000');
      await seedStock(tdb.db, co, co.bolt.id, co.warehouse.id, '100000');
    }
  }, DB_HOOK_TIMEOUT_MS);

  afterEach(async () => {
    expect(await balanceDrift(tdb.db, a.companyId)).toEqual([]);
    expect(await balanceDrift(tdb.db, b.companyId)).toEqual([]);
  });

  afterAll(async () => {
    await app.close();
    await tdb.release();
  });

  /** A posted challan of steel 10 KG + bolt 4 NOS to `customerId` (default: the MH customer). */
  function challanOf(co: SalesCompany, customerId = co.customerMh.id, documentDate?: string) {
    return seedChallan(tdb.db, co, {
      customerId,
      documentDate,
      lines: [
        { itemId: co.steel.id, qty: '10' },
        { itemId: co.bolt.id, qty: '4' },
      ],
    });
  }

  function invoiceInput(
    co: SalesCompany,
    dc: SeededDocument,
    overrides: Partial<SalesInvoiceInput> = {},
  ): SalesInvoiceInput {
    return {
      customerId: co.customerMh.id,
      deliveryChallanIds: [dc.id],
      documentDate: '2026-12-05',
      paymentTermId: co.paymentTermId,
      notes: 'Thank you for your business',
      lines: [
        {
          itemId: co.steel.id,
          qty: '10',
          rate: '150',
          discountPct: '5',
          gstRate: 18,
          deliveryChallanLineId: dc.lineIds[0] ?? '',
        },
        {
          itemId: co.bolt.id,
          qty: '4',
          rate: '12.5',
          gstRate: 12,
          deliveryChallanLineId: dc.lineIds[1] ?? '',
        },
      ],
      ...overrides,
    };
  }

  async function create(co: SalesCompany, body: object): Promise<SalesInvoice> {
    const response = await co.admin.browser.post(BASE, body);
    expectStatus(response, 201);
    return salesInvoiceSchema.parse(response.json());
  }

  async function post(co: SalesCompany, id: string): Promise<SalesInvoice> {
    const response = await co.admin.browser.post(`${BASE}/${id}/post`);
    expectStatus(response, 200);
    return salesInvoiceSchema.parse(response.json());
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

  async function ledgerRows(companyId: string): Promise<number> {
    const [row] = await tdb.db
      .select({ total: count() })
      .from(stockLedger)
      .where(eq(stockLedger.companyId, companyId));
    return row?.total ?? 0;
  }

  describe('draft, GST and due date', () => {
    it('creates a draft with server amounts (INTRA) and the due date from the payment term', async () => {
      const dc = await challanOf(a);
      const invoice = await create(a, {
        ...invoiceInput(a, dc),
        // Amounts sent by the browser are never read.
        lines: invoiceInput(a, dc).lines.map((line) => ({ ...line, lineTotal: '1' })),
      });
      expect(invoice).toMatchObject({
        status: 'DRAFT',
        number: null,
        documentDate: '2026-12-05',
        dueDate: '2027-01-04',
        notes: 'Thank you for your business',
        customer: { id: a.customerMh.id, code: 'CUS-MH', stateCode: '27' },
        salesOrder: null,
        deliveryChallans: [{ id: dc.id, number: dc.number }],
        paymentTerm: { id: a.paymentTermId, name: 'Net 30' },
        taxMode: 'INTRA',
        taxableTotal: '1475.00',
        cgstTotal: '131.25',
        sgstTotal: '131.25',
        igstTotal: '0.00',
        grandTotal: '1737.50',
      });
      expect(invoice.lines[0]).toMatchObject({
        lineNo: 1,
        item: { id: a.steel.id, code: 'STEEL', uomCode: 'KG' },
        qty: '10.000',
        rate: '150.00',
        discountPct: '5.00',
        gstRate: 18,
        taxableAmount: '1425.00',
        cgstAmount: '128.25',
        lineTotal: '1681.50',
        deliveryChallanLineId: dc.lineIds[0],
      });
      expect((await a.admin.browser.get(`${BASE}/${invoice.id}`)).json()).toEqual(invoice);
      const [audit] = await audits('sales.invoice.create', invoice.id);
      expect(audit).toMatchObject({
        companyId: a.companyId,
        userId: a.userId,
        entityType: 'salesInvoice',
        changes: { customerId: { to: a.customerMh.id }, grandTotal: { to: '1737.50' } },
      });
    });

    it('uses IGST for a customer billed in another state (INTER)', async () => {
      const dc = await challanOf(a, a.customerGj.id);
      const invoice = await create(a, invoiceInput(a, dc, { customerId: a.customerGj.id }));
      expect(invoice).toMatchObject({
        taxMode: 'INTER',
        customer: { stateCode: '24' },
        cgstTotal: '0.00',
        sgstTotal: '0.00',
        igstTotal: '262.50',
        grandTotal: '1737.50',
      });
    });

    it('keeps an entered due date; no payment term and no due date → none', async () => {
      const dc = await challanOf(a);
      const entered = await create(a, invoiceInput(a, dc, { dueDate: '2026-12-20' }));
      expect(entered.dueDate).toBe('2026-12-20');
      const none = await create(a, invoiceInput(a, dc, { paymentTermId: null, dueDate: '' }));
      expect(none).toMatchObject({ dueDate: null, paymentTerm: null });
    });

    it('validates the body: challans are required (1 to 50) and every line names its challan line', async () => {
      const dc = await challanOf(a);
      const response = await a.admin.browser.post(BASE, {
        ...invoiceInput(a, dc),
        deliveryChallanIds: [],
        lines: [{ itemId: a.steel.id, qty: '1', rate: '1', gstRate: 18 }],
      });
      expect(response.statusCode).toBe(400);
      const paths = (errorOf(response).details?.fields as { path: string }[]).map((f) => f.path);
      expect(paths).toEqual(
        expect.arrayContaining(['deliveryChallanIds', 'lines.0.deliveryChallanLineId']),
      );
      const tooMany = await a.admin.browser.post(BASE, {
        ...invoiceInput(a, dc),
        deliveryChallanIds: Array.from({ length: 51 }, () => dc.id),
      });
      expect(tooMany.statusCode).toBe(400);
    });

    it('edits a draft (full input) and deletes a draft, both audited', async () => {
      const dc = await challanOf(a);
      const draft = await create(a, invoiceInput(a, dc));
      const edited = await patch(
        a.admin,
        draft.id,
        invoiceInput(a, dc, { lines: invoiceInput(a, dc).lines.slice(0, 1), notes: 'Steel only' }),
      );
      expectStatus(edited, 200);
      expect(salesInvoiceSchema.parse(edited.json())).toMatchObject({
        notes: 'Steel only',
        grandTotal: '1681.50',
      });
      expect(await audits('sales.invoice.update', draft.id)).toHaveLength(1);
      expectStatus(await remove(a.admin, draft.id), 204);
      expect((await a.admin.browser.get(`${BASE}/${draft.id}`)).statusCode).toBe(404);
      expect(await audits('sales.invoice.delete', draft.id)).toHaveLength(1);
    });
  });

  describe('multi-challan invoice and life cycle', () => {
    it('bills two challans of one customer and posts INV-MMYY-NNNN with no stock movement', async () => {
      const one = await challanOf(a);
      const two = await seedChallan(tdb.db, a, {
        customerId: a.customerMh.id,
        lines: [{ itemId: a.steel.id, qty: '5' }],
      });
      const draft = await create(
        a,
        invoiceInput(a, one, {
          documentDate: '2026-11-28',
          deliveryChallanIds: [one.id, two.id, one.id],
          lines: [
            ...invoiceInput(a, one).lines,
            {
              itemId: a.steel.id,
              qty: '5',
              rate: '150',
              gstRate: 18,
              deliveryChallanLineId: two.lineIds[0] ?? '',
            },
          ],
        }),
      );
      expect(draft.deliveryChallans.map((challan) => challan.id).sort()).toEqual(
        [one.id, two.id].sort(),
      );
      expect(draft.lines).toHaveLength(3);

      const before = await ledgerRows(a.companyId);
      const posted = await post(a, draft.id);
      expect(posted).toMatchObject({ status: 'POSTED', number: 'INV-1126-0000' });
      expect(posted.postedAt).not.toBeNull();
      expect(await ledgerRows(a.companyId)).toBe(before);
      const invoiceRows = await tdb.db
        .select({ total: count() })
        .from(stockLedger)
        .where(eq(stockLedger.documentId, draft.id));
      expect(invoiceRows[0]?.total).toBe(0);
      expect(await audits('sales.invoice.post', draft.id)).toHaveLength(1);

      const next = await post(a, (await create(a, invoiceInput(a, await challanOf(a)))).id);
      expect(next.number).toBe('INV-1226-0000');
    });

    it('a posted invoice is never edited or deleted; cancel works once; a draft is deleted, not cancelled', async () => {
      const dc = await challanOf(a);
      const draft = await create(a, invoiceInput(a, dc));
      const cancelDraft = await a.admin.browser.post(`${BASE}/${draft.id}/cancel`);
      expect(cancelDraft.statusCode).toBe(409);
      const posted = await post(a, draft.id);
      expect((await patch(a.admin, posted.id, invoiceInput(a, dc))).statusCode).toBe(409);
      expect((await remove(a.admin, posted.id)).statusCode).toBe(409);
      expect((await a.admin.browser.post(`${BASE}/${posted.id}/post`)).statusCode).toBe(409);

      const before = await ledgerRows(a.companyId);
      const cancelled = await a.admin.browser.post(`${BASE}/${posted.id}/cancel`);
      expectStatus(cancelled, 200);
      expect(salesInvoiceSchema.parse(cancelled.json())).toMatchObject({
        status: 'CANCELLED',
        number: posted.number,
      });
      expect(await ledgerRows(a.companyId)).toBe(before);
      expect((await a.admin.browser.post(`${BASE}/${posted.id}/cancel`)).statusCode).toBe(409);
      expect(await audits('sales.invoice.cancel', posted.id)).toHaveLength(1);
    });
  });

  describe('list and export', () => {
    it('filters by status and customer, searches the number, and exports the filters as Excel', async () => {
      const co = await setUpSalesCompany(app, tdb.db, 'Invoice List Co');
      await seedStock(tdb.db, co, co.steel.id, co.warehouse.id, '1000');
      await seedStock(tdb.db, co, co.bolt.id, co.warehouse.id, '1000');
      const posted = await post(co, (await create(co, invoiceInput(co, await challanOf(co)))).id);
      await create(co, invoiceInput(co, await challanOf(co)));
      const gj = await challanOf(co, co.customerGj.id);
      await create(co, invoiceInput(co, gj, { customerId: co.customerGj.id }));

      const list = async (query: string) =>
        salesInvoiceListResponseSchema.parse(
          (await co.admin.browser.get(`${BASE}?${query}`)).json(),
        );
      expect((await list('')).total).toBe(3);
      expect((await list('status=POSTED')).items.map((row) => row.id)).toEqual([posted.id]);
      expect((await list(`customerId=${co.customerGj.id}`)).total).toBe(1);
      expect((await list(`q=${posted.number ?? ''}`)).items.map((row) => row.id)).toEqual([
        posted.id,
      ]);
      const [row] = (await list('status=POSTED')).items;
      expect(row?.deliveryChallans).toHaveLength(1);

      const exported = await co.admin.browser.get(`${BASE}/export?status=POSTED`);
      expectStatus(exported, 200);
      expect(exported.headers['content-type']).toMatch(/spreadsheetml\.sheet/);
      expect(exported.headers['content-disposition']).toMatch(/sales-invoices-.*\.xlsx/);
      const sheet = await readXlsxRows(exported.rawPayload);
      expect(sheet[0]).toContain('Delivery challans');
      expect(sheet).toHaveLength(2);
      expect(sheet[1]?.[0]).toBe(posted.number ?? 'missing');
      const [audit] = await tdb.db
        .select()
        .from(auditLog)
        .where(
          and(eq(auditLog.action, 'sales.invoice.export'), eq(auditLog.companyId, co.companyId)),
        );
      expect(audit?.changes).toMatchObject({ rows: 1, filters: { status: 'POSTED' } });
    });
  });

  describe('form helpers', () => {
    it('billable lines: delivered − posted invoices, priced from the SO line or the item', async () => {
      // The order line differs from the item (150.00, no discount, 18 %) in every price field.
      const so = await seedSalesOrder(tdb.db, a, {
        customerId: a.customerMh.id,
        lines: [{ itemId: a.steel.id, qty: '20', rate: '140', discountPct: '2.5', gstRate: 5 }],
      });
      const dc = await seedChallan(tdb.db, a, {
        customerId: a.customerMh.id,
        salesOrderId: so.id,
        lines: [
          { itemId: a.steel.id, qty: '10', salesOrderLineId: so.lineIds[0] },
          { itemId: a.bolt.id, qty: '4' },
        ],
      });
      await post(
        a,
        (
          await create(
            a,
            invoiceInput(a, dc, {
              lines: [
                { ...invoiceInput(a, dc).lines[0], qty: '3' } as SalesInvoiceInput['lines'][0],
              ],
            }),
          )
        ).id,
      );
      // A draft does not count.
      await create(
        a,
        invoiceInput(a, dc, {
          lines: [{ ...invoiceInput(a, dc).lines[0], qty: '7' } as SalesInvoiceInput['lines'][0]],
        }),
      );

      const response = await a.admin.browser.get(`${BASE}/billable/${dc.id}`);
      expectStatus(response, 200);
      const billable = salesInvoiceBillableSchema.parse(response.json());
      expect(billable.deliveryChallan).toMatchObject({
        id: dc.id,
        number: dc.number,
        customer: { id: a.customerMh.id, stateCode: '27' },
        salesOrder: { id: so.id, number: so.number },
      });
      expect(billable.lines).toEqual([
        expect.objectContaining({
          deliveryChallanLineId: dc.lineIds[0],
          deliveredQty: '10.000',
          invoicedQty: '3.000',
          billableQty: '7.000',
          enteredUom: { id: a.steel.uom.id, code: 'KG', decimals: 3 },
          uomFactor: '1.000',
          rate: '140.00',
          sourceRate: '140.00',
          sourceUomFactor: '1.000',
          discountPct: '2.50',
          gstRate: 5,
        }),
        expect.objectContaining({
          deliveryChallanLineId: dc.lineIds[1],
          billableQty: '4.000',
          enteredUom: { id: a.bolt.uom.id, code: 'NOS', decimals: 0 },
          uomFactor: '1.000',
          rate: '12.50',
          sourceRate: '12.50',
          sourceUomFactor: '1.000',
          discountPct: '0.00',
          gstRate: 18,
        }),
      ]);
    });

    it('billable lines refuse a draft challan (409) and another company’s challan (404)', async () => {
      const draftDc = await seedChallan(tdb.db, a, {
        customerId: a.customerMh.id,
        status: 'DRAFT',
        lines: [{ itemId: a.steel.id, qty: '1' }],
      });
      expect((await a.admin.browser.get(`${BASE}/billable/${draftDc.id}`)).statusCode).toBe(409);
      const dc = await challanOf(a);
      expect((await b.admin.browser.get(`${BASE}/billable/${dc.id}`)).statusCode).toBe(404);
    });

    it('challan options: posted challans of the customer with something left to invoice', async () => {
      const co = await setUpSalesCompany(app, tdb.db, 'Invoice Options Co');
      await seedStock(tdb.db, co, co.steel.id, co.warehouse.id, '1000');
      await seedStock(tdb.db, co, co.bolt.id, co.warehouse.id, '1000');
      const open = await challanOf(co);
      const billed = await challanOf(co);
      await post(co, (await create(co, invoiceInput(co, billed))).id);
      await seedChallan(tdb.db, co, {
        customerId: co.customerMh.id,
        status: 'DRAFT',
        lines: [{ itemId: co.steel.id, qty: '1' }],
      });
      await challanOf(co, co.customerGj.id);

      const options = async (as: SalesCompany, query: string) => {
        const response = await as.admin.browser.get(`${BASE}/challan-options?${query}`);
        expectStatus(response, 200);
        return optionsResponseSchema.parse(response.json());
      };
      const found = await options(co, `customerId=${co.customerMh.id}`);
      expect(found.items.map((item) => item.id)).toEqual([open.id]);
      expect(found.items[0]).toMatchObject({ code: open.number, name: 'Main Store, 2026-12-02' });
      expect((await options(co, `customerId=${co.customerMh.id}&q=nomatch`)).items).toEqual([]);
      // Another company asking with this customer id sees nothing.
      expect((await options(b, `customerId=${co.customerMh.id}`)).items).toEqual([]);
      const missing = await co.admin.browser.get(`${BASE}/challan-options`);
      expect(missing.statusCode).toBe(400);
    });
  });

  describe('isolation and permissions', () => {
    it("another company's invoice is not found, for every action", async () => {
      const dc = await challanOf(a);
      const invoice = await create(a, invoiceInput(a, dc));
      const bDc = await challanOf(b);
      for (const response of [
        await b.admin.browser.get(`${BASE}/${invoice.id}`),
        await patch(b.admin, invoice.id, invoiceInput(b, bDc)),
        await remove(b.admin, invoice.id),
        await b.admin.browser.post(`${BASE}/${invoice.id}/post`),
        await b.admin.browser.post(`${BASE}/${invoice.id}/cancel`),
      ]) {
        expect(response.statusCode).toBe(404);
      }
      const listB = salesInvoiceListResponseSchema.parse((await b.admin.browser.get(BASE)).json());
      expect(listB.items.map((row) => row.id)).not.toContain(invoice.id);
      const [stored] = await tdb.db
        .select()
        .from(salesInvoices)
        .where(eq(salesInvoices.id, invoice.id));
      expect(stored?.status).toBe('DRAFT');
    });

    it("cannot bill another company's challan, and a company_id in the body is ignored", async () => {
      const aDc = await challanOf(a);
      const refused = await b.admin.browser.post(BASE, {
        ...invoiceInput(b, aDc),
        customerId: b.customerMh.id,
      });
      expect(refused.statusCode).toBe(400);
      const fields = errorOf(refused).details?.fields as { path: string; code: string }[];
      expect(fields).toEqual(
        expect.arrayContaining([
          expect.objectContaining({ path: 'deliveryChallanIds.0', code: 'reference_not_found' }),
        ]),
      );

      const bDc = await challanOf(b);
      const response = await b.admin.browser.post(BASE, {
        ...invoiceInput(b, bDc),
        companyId: a.companyId,
        company_id: a.companyId,
      });
      expectStatus(response, 201);
      const id = salesInvoiceSchema.parse(response.json()).id;
      const [stored] = await tdb.db.select().from(salesInvoices).where(eq(salesInvoices.id, id));
      expect(stored?.companyId).toBe(b.companyId);
      expect((await a.admin.browser.get(`${BASE}/${id}`)).statusCode).toBe(404);
    });

    it('checks the permission of every action', async () => {
      const dc = await challanOf(a);
      const draft = await create(a, invoiceInput(a, dc));
      const posted = await post(a, (await create(a, invoiceInput(a, await challanOf(a)))).id);
      const staff = await signInWithRole(app, a.admin, 'Staff', 'Staff Biller');
      expect((await staff.browser.get(BASE)).statusCode).toBe(403);
      expect((await staff.browser.get(`${BASE}/billable/${dc.id}`)).statusCode).toBe(403);

      expectStatus(
        await a.admin.browser.post('/api/settings/roles', {
          name: 'Invoice viewer',
          permissions: ['sales.invoice.view'],
        }),
        201,
      );
      const viewer = await signInWithRole(app, a.admin, 'Invoice viewer', 'Viewer');
      expect((await viewer.browser.get(BASE)).statusCode).toBe(200);
      expect((await viewer.browser.get(`${BASE}/${draft.id}`)).statusCode).toBe(200);
      expect((await viewer.browser.get(`${BASE}/billable/${dc.id}`)).statusCode).toBe(200);
      const denied = [
        await viewer.browser.post(BASE, invoiceInput(a, dc)),
        await patch(viewer, draft.id, invoiceInput(a, dc)),
        await remove(viewer, draft.id),
        await viewer.browser.post(`${BASE}/${draft.id}/post`),
        await viewer.browser.post(`${BASE}/${posted.id}/cancel`),
        await viewer.browser.get(`${BASE}/export`),
      ];
      expect(denied.map((response) => response.statusCode)).toEqual([403, 403, 403, 403, 403, 403]);
      const [stored] = await tdb.db
        .select()
        .from(salesInvoices)
        .where(eq(salesInvoices.id, posted.id));
      expect(stored?.status).toBe('POSTED');
    });
  });
});
