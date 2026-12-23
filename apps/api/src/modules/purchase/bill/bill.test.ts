/**
 * Purchase bills: draft create / edit / delete, post (PBL numbering, monthly series), cancel, the
 * server-computed GST (INTRA / INTER), the due date rule, no stock movement, list filters / search
 * / sort, Excel export, company isolation and permissions per action.
 * GRN links, the billed-qty limit and the supplier bill number rule: `bill-limits.test.ts`.
 */
import {
  purchaseBillListResponseSchema,
  purchaseBillSchema,
  type PurchaseBill,
  type PurchaseBillInput,
} from '@erp/shared';
import { and, eq } from 'drizzle-orm';
import type { FastifyInstance } from 'fastify';
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import { auditLog, stockLedger } from '../../../db/schema/index.js';
import {
  acquireTestDatabase,
  DB_HOOK_TIMEOUT_MS,
  testDatabaseUrl,
  type TestDatabase,
} from '../../../db/testing/test-database.js';
import {
  balanceDrift,
  seedItem,
  seedUom,
  seedWarehouse,
  type SeedActor,
} from '../../../core/stock/test-support.js';
import { readXlsxRows } from '../../../core/export/test-support.js';
import { buildTestApp } from '../../../core/testing.js';
import { addRole, errorOf, fieldsOf } from '../../crm/lead/test-support.js';
import {
  signInWithRole,
  signUpAdmin,
  type SignedInUser,
} from '../../settings/users/test-support.js';
import {
  actorOf,
  addPaymentTerm,
  addSupplier,
  seedGoodsReceipt,
  setCompanyState,
} from './test-support.js';

const BASE = '/api/purchase/bills';

describe.skipIf(testDatabaseUrl() === null)('purchase bills (needs the test database)', () => {
  let tdb: TestDatabase;
  let app: FastifyInstance;
  let admin: SignedInUser;
  let a: SeedActor;
  let net30: string;
  let supMh: string;
  let supGj: string;
  let rod: string;
  let wire: string;
  let main: string;
  let billNo = 0;

  beforeAll(async () => {
    tdb = await acquireTestDatabase();
    app = await buildTestApp({ deps: { db: tdb.handle } });
    admin = await signUpAdmin(app, 'Bills Co');
    a = actorOf(admin);
    await setCompanyState(tdb.db, a.companyId, '27');
    net30 = await addPaymentTerm(admin, 'Net 30', 30);
    supMh = await addSupplier(admin, 'SUPP-0001', '27');
    supGj = await addSupplier(admin, 'SUPP-0002', '24');
    const kg = await seedUom(tdb.db, a, 'KG');
    rod = await seedItem(tdb.db, a, { code: 'ITEM-0001', name: 'Steel Rod', uomId: kg });
    wire = await seedItem(tdb.db, a, { code: 'ITEM-0002', name: 'Copper Wire', uomId: kg });
    main = await seedWarehouse(tdb.db, a, { code: 'WH-0001', name: 'Main Store' });
  }, DB_HOOK_TIMEOUT_MS);

  afterEach(async () => {
    expect(await balanceDrift(tdb.db, a.companyId)).toEqual([]);
  });

  afterAll(async () => {
    await app.close();
    await tdb.release();
  });

  function body(overrides: Partial<PurchaseBillInput> = {}): PurchaseBillInput {
    billNo += 1;
    return {
      supplierId: supMh,
      supplierBillNo: `SB-${String(billNo)}`,
      supplierBillDate: '2026-12-05',
      documentDate: '2026-12-06',
      lines: [{ itemId: rod, qty: '10', rate: '100', discountPct: '10', gstRate: 18 }],
      ...overrides,
    };
  }

  async function create(as: SignedInUser, input: PurchaseBillInput): Promise<PurchaseBill> {
    const response = await as.browser.post(BASE, input);
    expect(response.statusCode, response.body).toBe(201);
    return purchaseBillSchema.parse(response.json());
  }

  function patch(as: SignedInUser, id: string, input: PurchaseBillInput) {
    return as.browser.request({ method: 'PATCH', url: `${BASE}/${id}`, payload: input });
  }

  function remove(as: SignedInUser, id: string) {
    return as.browser.request({ method: 'DELETE', url: `${BASE}/${id}` });
  }

  async function post(as: SignedInUser, id: string): Promise<PurchaseBill> {
    const response = await as.browser.post(`${BASE}/${id}/post`);
    expect(response.statusCode, response.body).toBe(200);
    return purchaseBillSchema.parse(response.json());
  }

  function audits(action: string, entityId: string) {
    return tdb.db
      .select()
      .from(auditLog)
      .where(and(eq(auditLog.action, action), eq(auditLog.entityId, entityId)));
  }

  describe('drafts and amounts', () => {
    it('creates a draft with server-computed CGST + SGST for a same-state supplier', async () => {
      const created = await create(
        admin,
        body({
          notes: ' First bill ',
          lines: [
            { itemId: rod, qty: '10', rate: '100', discountPct: '10', gstRate: 18 },
            { itemId: wire, qty: '2.5', rate: '40', gstRate: 5 },
          ],
        }),
      );
      expect(created).toMatchObject({
        status: 'DRAFT',
        number: null,
        postedAt: null,
        cancelledAt: null,
        notes: 'First bill',
        supplier: { id: supMh, code: 'SUPP-0001', name: 'Supplier SUPP-0001', stateCode: '27' },
        purchaseOrder: null,
        goodsReceipts: [],
        taxMode: 'INTRA',
        taxableTotal: '1000.00',
        cgstTotal: '83.50',
        sgstTotal: '83.50',
        igstTotal: '0.00',
        grandTotal: '1167.00',
      });
      expect(created.lines).toEqual([
        expect.objectContaining({
          lineNo: 1,
          item: { id: rod, code: 'ITEM-0001', name: 'Steel Rod', uomCode: 'KG', uomDecimals: 3 },
          qty: '10.000',
          rate: '100.00',
          discountPct: '10.00',
          gstRate: 18,
          taxableAmount: '900.00',
          cgstAmount: '81.00',
          sgstAmount: '81.00',
          igstAmount: '0.00',
          lineTotal: '1062.00',
          goodsReceiptLineId: null,
        }),
        expect.objectContaining({
          lineNo: 2,
          qty: '2.500',
          taxableAmount: '100.00',
          cgstAmount: '2.50',
          sgstAmount: '2.50',
          lineTotal: '105.00',
        }),
      ]);
      expect((await admin.browser.get(`${BASE}/${created.id}`)).json()).toEqual(created);
      const [audit] = await audits('purchase.bill.create', created.id);
      expect(audit).toMatchObject({
        userId: a.userId,
        companyId: a.companyId,
        outcome: 'success',
        changes: { supplierId: { to: supMh }, grandTotal: { to: '1167.00' } },
      });
    });

    it('uses IGST for another state, and when the company has no state', async () => {
      const inter = await create(admin, body({ supplierId: supGj }));
      expect(inter).toMatchObject({
        taxMode: 'INTER',
        taxableTotal: '900.00',
        cgstTotal: '0.00',
        sgstTotal: '0.00',
        igstTotal: '162.00',
        grandTotal: '1062.00',
      });
      await setCompanyState(tdb.db, a.companyId, null);
      try {
        expect((await create(admin, body())).taxMode).toBe('INTER');
      } finally {
        await setCompanyState(tdb.db, a.companyId, '27');
      }
    });

    it('ignores amounts and company ids sent by the browser', async () => {
      const response = await admin.browser.post(BASE, {
        ...body(),
        companyId: '00000000-0000-4000-8000-000000000000',
        grandTotal: '1.00',
        lines: [
          { itemId: rod, qty: '1', rate: '50', gstRate: 0, lineTotal: '999', taxableAmount: '9' },
        ],
      });
      expect(response.statusCode).toBe(201);
      expect(purchaseBillSchema.parse(response.json())).toMatchObject({
        grandTotal: '50.00',
        lines: [expect.objectContaining({ taxableAmount: '50.00', lineTotal: '50.00' })],
      });
    });

    it('due date: as entered, else bill date + payment term days, else none', async () => {
      const fromTerm = await create(admin, body({ paymentTermId: net30 }));
      expect(fromTerm).toMatchObject({
        dueDate: '2027-01-04',
        paymentTerm: { id: net30, name: 'Net 30' },
      });
      const entered = await create(admin, body({ paymentTermId: net30, dueDate: '2026-12-20' }));
      expect(entered.dueDate).toBe('2026-12-20');
      const none = await create(admin, body());
      expect(none).toMatchObject({ dueDate: null, paymentTerm: null });
    });

    it('validates the body on the server (lines, GST rate, dates, bill no)', async () => {
      const bad = await admin.browser.post(BASE, {
        supplierId: supMh,
        supplierBillNo: ' ',
        supplierBillDate: '2026-13-01',
        documentDate: '2026-12-06',
        lines: [{ itemId: rod, qty: '0', rate: '1', gstRate: 7 }],
      });
      expect(bad.statusCode).toBe(400);
      expect(fieldsOf(bad).map((f) => f.path)).toEqual(
        expect.arrayContaining([
          'supplierBillNo',
          'supplierBillDate',
          'lines.0.qty',
          'lines.0.gstRate',
        ]),
      );
      const noLines = await admin.browser.post(BASE, { ...body(), lines: [] });
      expect(fieldsOf(noLines).map((f) => f.path)).toEqual(['lines']);
    });

    it('edits a draft (full input, amounts recomputed, audited); a no-op edit writes nothing', async () => {
      const draft = await create(admin, body());
      const input = body({
        supplierId: supGj,
        lines: [{ itemId: wire, qty: '3', rate: '10', gstRate: 12 }],
      });
      const edited = await patch(admin, draft.id, input);
      expect(edited.statusCode, edited.body).toBe(200);
      expect(purchaseBillSchema.parse(edited.json())).toMatchObject({
        supplier: { id: supGj },
        taxMode: 'INTER',
        grandTotal: '33.60',
        lines: [
          expect.objectContaining({
            lineNo: 1,
            item: expect.objectContaining({ id: wire }) as object,
          }),
        ],
      });
      const [audit] = await audits('purchase.bill.update', draft.id);
      expect(audit?.changes).toMatchObject({
        supplierId: { from: supMh, to: supGj },
        taxMode: { from: 'INTRA', to: 'INTER' },
        lines: { to: [expect.objectContaining({ itemId: wire, qty: '3.000' })] },
      });
      expect((await patch(admin, draft.id, input)).statusCode).toBe(200);
      expect(await audits('purchase.bill.update', draft.id)).toHaveLength(1);
    });

    it('deletes a draft (204, audited, then 404)', async () => {
      const draft = await create(admin, body());
      expect((await remove(admin, draft.id)).statusCode).toBe(204);
      expect((await admin.browser.get(`${BASE}/${draft.id}`)).statusCode).toBe(404);
      expect(await audits('purchase.bill.delete', draft.id)).toHaveLength(1);
      expect((await remove(admin, draft.id)).statusCode).toBe(404);
    });

    it('refuses an unknown or inactive supplier, item and payment term', async () => {
      const missing = '00000000-0000-4000-8000-000000000001';
      const response = await admin.browser.post(
        BASE,
        body({
          supplierId: missing,
          paymentTermId: missing,
          lines: [{ itemId: missing, qty: '1', rate: '1', gstRate: 0 }],
        }),
      );
      expect(response.statusCode).toBe(400);
      expect(fieldsOf(response).map((f) => [f.path, f.code])).toEqual([
        ['supplierId', 'reference_not_found'],
        ['paymentTermId', 'reference_not_found'],
        ['lines.0.itemId', 'reference_not_found'],
      ]);

      const supplier = await addSupplier(admin, 'SUPP-0090', '27');
      const draft = await create(admin, body({ supplierId: supplier }));
      expect(
        (await admin.browser.post(`/api/masters/suppliers/${supplier}/deactivate`)).statusCode,
      ).toBe(200);
      const inactive = await admin.browser.post(BASE, body({ supplierId: supplier }));
      expect(fieldsOf(inactive)).toEqual([
        expect.objectContaining({ path: 'supplierId', code: 'reference_inactive' }),
      ]);
      // The supplier already saved on the draft stays allowed (active-reference rule).
      const kept = await patch(admin, draft.id, body({ supplierId: supplier }));
      expect(kept.statusCode, kept.body).toBe(200);
    });
  });

  describe('post and cancel', () => {
    it('posts with PBL-MMYY-NNNN from the document date; series per month; audited', async () => {
      const first = await post(
        admin,
        (await create(admin, body({ documentDate: '2026-12-10' }))).id,
      );
      const second = await post(
        admin,
        (await create(admin, body({ documentDate: '2026-12-11' }))).id,
      );
      expect(first).toMatchObject({ status: 'POSTED', number: 'PBL-1226-0000' });
      expect(first.postedAt).not.toBeNull();
      expect(second.number).toBe('PBL-1226-0001');
      // Back-dated: November's own series.
      const november = await post(
        admin,
        (await create(admin, body({ documentDate: '2026-11-28' }))).id,
      );
      expect(november.number).toBe('PBL-1126-0000');
      const [audit] = await audits('purchase.bill.post', first.id);
      expect(audit?.changes).toEqual({
        status: { from: 'DRAFT', to: 'POSTED' },
        number: { to: 'PBL-1226-0000' },
      });
    });

    it('a posted bill cannot be edited, deleted or posted again', async () => {
      const posted = await post(admin, (await create(admin, body())).id);
      for (const response of [
        await patch(admin, posted.id, body()),
        await remove(admin, posted.id),
        await admin.browser.post(`${BASE}/${posted.id}/post`),
      ]) {
        expect(response.statusCode).toBe(409);
        expect(errorOf(response).code).toBe('not_allowed');
      }
    });

    it('cancels a posted bill (audited, number kept); a draft or cancelled bill cannot be', async () => {
      const draft = await create(admin, body());
      const refused = await admin.browser.post(`${BASE}/${draft.id}/cancel`);
      expect(refused.statusCode).toBe(409);
      expect(errorOf(refused).message).toBe(
        'This bill is a draft. Delete it instead of cancelling.',
      );

      const posted = await post(admin, draft.id);
      const cancelled = await admin.browser.post(`${BASE}/${posted.id}/cancel`);
      expect(cancelled.statusCode).toBe(200);
      expect(purchaseBillSchema.parse(cancelled.json())).toMatchObject({
        status: 'CANCELLED',
        number: posted.number,
      });
      expect(await audits('purchase.bill.cancel', posted.id)).toHaveLength(1);
      expect((await admin.browser.post(`${BASE}/${posted.id}/cancel`)).statusCode).toBe(409);
    });

    it('moves no stock: posting and cancelling a bill writes no ledger rows', async () => {
      const grn = await seedGoodsReceipt(tdb.db, a, {
        supplierId: supMh,
        warehouseId: main,
        lines: [{ itemId: rod, qty: '5' }],
      });
      const bill = await create(
        admin,
        body({
          goodsReceiptIds: [grn.id],
          lines: [
            { itemId: rod, qty: '5', rate: '10', gstRate: 18, goodsReceiptLineId: grn.lineIds[0] },
          ],
        }),
      );
      await post(admin, bill.id);
      expect((await admin.browser.post(`${BASE}/${bill.id}/cancel`)).statusCode).toBe(200);
      const rows = await tdb.db
        .select()
        .from(stockLedger)
        .where(eq(stockLedger.documentId, bill.id));
      expect(rows).toEqual([]);
    });
  });

  describe('list and export', () => {
    it('filters by status, supplier and dates; searches number, bill no and supplier name; sorts', async () => {
      const big = await create(
        admin,
        body({
          supplierId: supGj,
          supplierBillNo: 'ZETA-77',
          documentDate: '2026-10-15',
          lines: [{ itemId: rod, qty: '100', rate: '1000', gstRate: 28 }],
        }),
      );
      const list = async (query: string) => {
        const response = await admin.browser.get(`${BASE}?${query}`);
        expect(response.statusCode, response.body).toBe(200);
        return purchaseBillListResponseSchema.parse(response.json());
      };
      expect((await list('q=zeta-77')).items.map((b) => b.id)).toEqual([big.id]);
      // Every word must match: "zeta" matches the bill no, "nomatch" nothing.
      expect((await list('q=zeta%20nomatch')).items).toEqual([]);
      expect(
        (await list('q=Supplier%20SUPP-0002&dateTo=2026-10-31')).items.map((b) => b.id),
      ).toEqual([big.id]);
      const october = await list('dateFrom=2026-10-01&dateTo=2026-10-31');
      expect(october.items.map((b) => b.id)).toEqual([big.id]);
      expect(october.total).toBe(1);
      const drafts = await list(`status=DRAFT&supplierId=${supGj}&sort=grandTotal&dir=desc`);
      expect(drafts.items[0]?.id).toBe(big.id);
      expect(drafts.items.every((b) => b.status === 'DRAFT' && b.supplier.id === supGj)).toBe(true);
      const posted = await list('status=POSTED&sort=number&dir=asc&pageSize=200');
      expect(posted.items.length).toBeGreaterThan(0);
      expect(posted.items.every((b) => b.status === 'POSTED')).toBe(true);
      const numbers = posted.items.map((b) => b.number ?? '');
      expect(numbers).toEqual([...numbers].sort());
      expect((await list(`q=${posted.items[0]?.number ?? ''}`)).items).toHaveLength(1);
      expect((await admin.browser.get(`${BASE}?sort=supplier`)).statusCode).toBe(400);
    });

    it('list rows carry their GRNs', async () => {
      const grn = await seedGoodsReceipt(tdb.db, a, {
        supplierId: supMh,
        warehouseId: main,
        lines: [{ itemId: wire, qty: '2' }],
      });
      const bill = await create(
        admin,
        body({ supplierBillNo: 'GRN-LINKED', goodsReceiptIds: [grn.id] }),
      );
      const response = await admin.browser.get(`${BASE}?q=GRN-LINKED`);
      expect(purchaseBillListResponseSchema.parse(response.json()).items).toEqual([
        expect.objectContaining({
          id: bill.id,
          goodsReceipts: [{ id: grn.id, number: grn.number }],
        }),
      ]);
    });

    it('exports every row of the filters as Excel (audited)', async () => {
      const response = await admin.browser.get(`${BASE}/export?q=zeta-77`);
      expect(response.statusCode).toBe(200);
      expect(response.headers['content-type']).toMatch(/spreadsheetml\.sheet/);
      expect(response.headers['content-disposition']).toMatch(/purchase-bills-.*\.xlsx/);
      const sheet = await readXlsxRows(response.rawPayload);
      expect(sheet[0]).toEqual([
        'Number',
        'Date',
        'Status',
        'Supplier code',
        'Supplier',
        'Supplier bill no',
        'Supplier bill date',
        'Due date',
        'Payment term',
        'Purchase order',
        'Goods receipts',
        'Tax',
        'Taxable',
        'CGST',
        'SGST',
        'IGST',
        'Total',
        'Paid',
        'Balance',
        'Payment',
      ]);
      expect(sheet).toHaveLength(2);
      expect(sheet[1]?.[2]).toBe('Draft');
      expect(sheet[1]?.[5]).toBe('ZETA-77');
      const rows = await tdb.db
        .select()
        .from(auditLog)
        .where(
          and(eq(auditLog.action, 'purchase.bill.export'), eq(auditLog.companyId, a.companyId)),
        );
      expect(rows.at(-1)?.changes).toMatchObject({ rows: 1, filters: { q: 'zeta-77' } });
    });
  });

  describe('isolation and permissions', () => {
    it('another company cannot see, change, post, cancel or delete the bill, nor use its records', async () => {
      const draft = await create(admin, body());
      const posted = await post(admin, (await create(admin, body())).id);
      const other = await signUpAdmin(app, 'Other Bills Co');
      for (const response of [
        await other.browser.get(`${BASE}/${draft.id}`),
        await patch(other, draft.id, body()),
        await remove(other, draft.id),
        await other.browser.post(`${BASE}/${draft.id}/post`),
        await other.browser.post(`${BASE}/${posted.id}/cancel`),
      ]) {
        expect(response.statusCode).toBe(404);
      }
      const list = purchaseBillListResponseSchema.parse((await other.browser.get(BASE)).json());
      expect(list.total).toBe(0);
      // A's supplier and item are "not found" for B.
      const refused = await other.browser.post(BASE, body());
      expect(fieldsOf(refused).map((f) => f.path)).toEqual(['supplierId', 'lines.0.itemId']);
      // The same supplier bill no works in both companies.
      const otherSupplier = await addSupplier(other, 'SUPP-0001', '27');
      const kg = await seedUom(tdb.db, actorOf(other), 'KG');
      const item = await seedItem(tdb.db, actorOf(other), {
        code: 'ITEM-0001',
        name: 'Rod',
        uomId: kg,
      });
      const mine = await create(
        other,
        body({
          supplierId: otherSupplier,
          supplierBillNo: draft.supplierBillNo,
          lines: [{ itemId: item, qty: '1', rate: '1', gstRate: 0 }],
        }),
      );
      expect((await post(other, mine.id)).number).toBe('PBL-1226-0000');
      expect((await admin.browser.get(`${BASE}/${draft.id}`)).statusCode).toBe(200);
    });

    it('checks the permission of every action', async () => {
      await addRole(admin, 'Bill viewer', ['purchase.bill.view']);
      await addRole(admin, 'Bill clerk', [
        'purchase.bill.view',
        'purchase.bill.create',
        'purchase.bill.edit',
      ]);
      await addRole(admin, 'Bill poster', [
        'purchase.bill.view',
        'purchase.bill.post',
        'purchase.bill.cancel',
        'purchase.bill.export',
      ]);
      const viewer = await signInWithRole(app, admin, 'Bill viewer');
      const clerk = await signInWithRole(app, admin, 'Bill clerk');
      const poster = await signInWithRole(app, admin, 'Bill poster');
      const staff = await signInWithRole(app, admin, 'Staff');

      const draft = await create(admin, body());
      expect((await staff.browser.get(BASE)).statusCode).toBe(403);
      expect((await viewer.browser.get(BASE)).statusCode).toBe(200);
      expect((await viewer.browser.get(`${BASE}/${draft.id}`)).statusCode).toBe(200);
      for (const response of [
        await viewer.browser.post(BASE, body()),
        await patch(viewer, draft.id, body()),
        await remove(viewer, draft.id),
        await viewer.browser.post(`${BASE}/${draft.id}/post`),
        await viewer.browser.post(`${BASE}/${draft.id}/cancel`),
        await viewer.browser.get(`${BASE}/export`),
        await clerk.browser.post(`${BASE}/${draft.id}/post`),
        await clerk.browser.get(`${BASE}/export`),
        await poster.browser.post(BASE, body()),
        await patch(poster, draft.id, body()),
      ]) {
        expect(response.statusCode).toBe(403);
      }

      const clerkDraft = await create(clerk, body());
      expect((await patch(clerk, clerkDraft.id, body())).statusCode).toBe(200);
      expect((await remove(clerk, clerkDraft.id)).statusCode).toBe(204);
      const posted = await post(poster, draft.id);
      expect((await clerk.browser.post(`${BASE}/${posted.id}/cancel`)).statusCode).toBe(403);
      expect((await poster.browser.post(`${BASE}/${posted.id}/cancel`)).statusCode).toBe(200);
      expect((await poster.browser.get(`${BASE}/export`)).statusCode).toBe(200);
    });
  });
});
