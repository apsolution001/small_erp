/**
 * Purchase bill limits: GRN links (same supplier, posted, not cancelled), GRN line checks (on the
 * bill's GRNs, same item), the billed-qty limit (on save, at post under a lock, two posts at the
 * same time), the supplier bill number rule (per supplier, any case, cancelled bills ignored, two
 * saves at the same time), the purchase order rule and the unit's decimals.
 */
import { purchaseBillSchema, type PurchaseBill, type PurchaseBillInput } from '@erp/shared';
import type { FastifyInstance } from 'fastify';
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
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
import { buildTestApp } from '../../../core/testing.js';
import { errorOf, fieldsOf } from '../../crm/lead/test-support.js';
import { signUpAdmin, type SignedInUser } from '../../settings/users/test-support.js';
import {
  actorOf,
  addSupplier,
  cancelGoodsReceipt,
  seedGoodsReceipt,
  seedPurchaseOrder,
  seedUnit,
  setCompanyState,
  type SeededGoodsReceipt,
} from './test-support.js';

const BASE = '/api/purchase/bills';

describe.skipIf(testDatabaseUrl() === null)(
  'purchase bill limits (needs the test database)',
  () => {
    let tdb: TestDatabase;
    let app: FastifyInstance;
    let admin: SignedInUser;
    let a: SeedActor;
    let supA: string;
    let supB: string;
    let kg: string;
    let main: string;
    let itemNo = 0;
    let billNo = 0;

    beforeAll(async () => {
      tdb = await acquireTestDatabase();
      app = await buildTestApp({ deps: { db: tdb.handle } });
      admin = await signUpAdmin(app, 'Bill Limits Co');
      a = actorOf(admin);
      await setCompanyState(tdb.db, a.companyId, '27');
      supA = await addSupplier(admin, 'SUPP-0001', '27');
      supB = await addSupplier(admin, 'SUPP-0002', '27');
      kg = await seedUom(tdb.db, a, 'KG');
      main = await seedWarehouse(tdb.db, a, { code: 'WH-0001', name: 'Main Store' });
    }, DB_HOOK_TIMEOUT_MS);

    afterEach(async () => {
      expect(await balanceDrift(tdb.db, a.companyId)).toEqual([]);
    });

    afterAll(async () => {
      await app.close();
      await tdb.release();
    });

    const newItem = (uomId = kg) => {
      itemNo += 1;
      const code = `ITEM-${String(itemNo).padStart(4, '0')}`;
      return seedItem(tdb.db, a, { code, name: `Item ${code}`, uomId });
    };

    const grnOf = (itemId: string, qty: string, supplierId = supA) =>
      seedGoodsReceipt(tdb.db, a, { supplierId, warehouseId: main, lines: [{ itemId, qty }] });

    /** A bill of `qty` against the first line of `grn`. */
    function billOf(
      grn: SeededGoodsReceipt,
      itemId: string,
      qty: string,
      overrides: Partial<PurchaseBillInput> = {},
    ): PurchaseBillInput {
      billNo += 1;
      return {
        supplierId: supA,
        supplierBillNo: `LIM-${String(billNo)}`,
        supplierBillDate: '2026-12-05',
        documentDate: '2026-12-06',
        goodsReceiptIds: [grn.id],
        lines: [{ itemId, qty, rate: '10', gstRate: 18, goodsReceiptLineId: grn.lineIds[0] }],
        ...overrides,
      };
    }

    async function create(input: PurchaseBillInput): Promise<PurchaseBill> {
      const response = await admin.browser.post(BASE, input);
      expect(response.statusCode, response.body).toBe(201);
      return purchaseBillSchema.parse(response.json());
    }

    const postBill = (id: string) => admin.browser.post(`${BASE}/${id}/post`);
    const cancelBill = (id: string) => admin.browser.post(`${BASE}/${id}/cancel`);

    describe('GRN links', () => {
      it('links posted GRNs of the supplier; the same GRN listed twice counts once', async () => {
        const rod = await newItem();
        const grn = await grnOf(rod, '10');
        const bill = await create(billOf(grn, rod, '4', { goodsReceiptIds: [grn.id, grn.id] }));
        expect(bill.goodsReceipts).toEqual([{ id: grn.id, number: grn.number }]);
        expect(bill.lines[0]?.goodsReceiptLineId).toBe(grn.lineIds[0]);
      });

      it('refuses a GRN of another supplier, a draft GRN, a cancelled GRN and an unknown one', async () => {
        const rod = await newItem();
        const otherSupplier = await grnOf(rod, '5', supB);
        const draft = await seedGoodsReceipt(tdb.db, a, {
          supplierId: supA,
          warehouseId: main,
          lines: [{ itemId: rod, qty: '5' }],
          status: 'DRAFT',
        });
        const cancelled = await grnOf(rod, '5');
        await cancelGoodsReceipt(tdb.db, a, cancelled.id);
        const response = await admin.browser.post(BASE, {
          ...billOf(otherSupplier, rod, '1'),
          goodsReceiptIds: [
            otherSupplier.id,
            draft.id,
            cancelled.id,
            '00000000-0000-4000-8000-000000000009',
          ],
          lines: [{ itemId: rod, qty: '1', rate: '10', gstRate: 18 }],
        });
        expect(response.statusCode).toBe(400);
        expect(fieldsOf(response).map((f) => [f.path, f.code])).toEqual([
          ['goodsReceiptIds.0', 'supplier_mismatch'],
          ['goodsReceiptIds.1', 'not_posted'],
          ['goodsReceiptIds.2', 'reference_cancelled'],
          ['goodsReceiptIds.3', 'reference_not_found'],
        ]);
      });

      it('a GRN line must be on the bill GRNs and for the same item', async () => {
        const rod = await newItem();
        const bolt = await newItem();
        const linked = await grnOf(rod, '5');
        const notLinked = await grnOf(rod, '5');
        const wrongGrn = await admin.browser.post(BASE, {
          ...billOf(linked, rod, '1'),
          lines: [
            {
              itemId: rod,
              qty: '1',
              rate: '1',
              gstRate: 0,
              goodsReceiptLineId: notLinked.lineIds[0],
            },
          ],
        });
        expect(fieldsOf(wrongGrn)).toEqual([
          expect.objectContaining({
            path: 'lines.0.goodsReceiptLineId',
            code: 'reference_not_found',
          }),
        ]);
        const wrongItem = await admin.browser.post(BASE, billOf(linked, bolt, '1'));
        expect(fieldsOf(wrongItem)).toEqual([
          expect.objectContaining({ path: 'lines.0.goodsReceiptLineId', code: 'item_mismatch' }),
        ]);
      });

      it('a GRN cancelled after the draft was saved blocks the post', async () => {
        const rod = await newItem();
        const grn = await grnOf(rod, '5');
        const bill = await create(billOf(grn, rod, '5'));
        await cancelGoodsReceipt(tdb.db, a, grn.id);
        const response = await postBill(bill.id);
        expect(response.statusCode).toBe(400);
        expect(fieldsOf(response)).toEqual([
          expect.objectContaining({ path: 'goodsReceiptIds.0', code: 'reference_cancelled' }),
        ]);
      });
    });

    describe('billed quantity limit', () => {
      it('counts posted bills only: drafts and cancelled bills free the quantity', async () => {
        const rod = await newItem();
        const grn = await grnOf(rod, '10');
        const first = await create(billOf(grn, rod, '6'));
        // A draft does not use up the quantity.
        await create(billOf(grn, rod, '10'));
        expect((await postBill(first.id)).statusCode).toBe(200);

        const over = await admin.browser.post(BASE, billOf(grn, rod, '4.5'));
        expect(over.statusCode).toBe(400);
        expect(fieldsOf(over)).toEqual([
          {
            path: 'lines.0.qty',
            code: 'exceeds_billable',
            message: `Only 4 KG of ${await itemCode(rod)} on ${grn.number ?? ''} is left to bill.`,
          },
        ]);
        await create(billOf(grn, rod, '4'));

        expect((await cancelBill(first.id)).statusCode).toBe(200);
        await create(billOf(grn, rod, '10'));
      });

      it('sums lines of the same GRN line in one bill', async () => {
        const rod = await newItem();
        const grn = await grnOf(rod, '5');
        const line = { itemId: rod, rate: '1', gstRate: 0, goodsReceiptLineId: grn.lineIds[0] };
        const response = await admin.browser.post(BASE, {
          ...billOf(grn, rod, '1'),
          lines: [
            { ...line, qty: '3' },
            { ...line, qty: '3' },
          ],
        });
        expect(fieldsOf(response).map((f) => f.path)).toEqual(['lines.0.qty', 'lines.1.qty']);
      });

      it('re-checks at post time: a second draft over the rest cannot be posted', async () => {
        const rod = await newItem();
        const grn = await grnOf(rod, '8');
        const one = await create(billOf(grn, rod, '5'));
        const two = await create(billOf(grn, rod, '5'));
        expect((await postBill(one.id)).statusCode).toBe(200);
        const refused = await postBill(two.id);
        expect(refused.statusCode).toBe(400);
        expect(fieldsOf(refused)).toEqual([
          expect.objectContaining({ path: 'lines.0.qty', code: 'exceeds_billable' }),
        ]);
        const still = purchaseBillSchema.parse(
          (await admin.browser.get(`${BASE}/${two.id}`)).json(),
        );
        expect(still).toMatchObject({ status: 'DRAFT', number: null });
      });

      it('two posts at the same time cannot both bill the same quantity', async () => {
        const rod = await newItem();
        const grn = await grnOf(rod, '6');
        const one = await create(billOf(grn, rod, '4'));
        const two = await create(billOf(grn, rod, '4'));
        const results = await Promise.all([postBill(one.id), postBill(two.id)]);
        expect(results.map((r) => r.statusCode).sort()).toEqual([200, 400]);
        const refused = results.find((r) => r.statusCode === 400);
        if (refused) expect(fieldsOf(refused)[0]?.code).toBe('exceeds_billable');
      });
    });

    describe('supplier bill number', () => {
      it('is unique per supplier among non-cancelled bills, in any case', async () => {
        const rod = await newItem();
        const lines = [{ itemId: rod, qty: '1', rate: '1', gstRate: 0 }];
        const base = {
          supplierBillDate: '2026-12-05',
          documentDate: '2026-12-06',
          lines,
        };
        const first = await create({ ...base, supplierId: supA, supplierBillNo: 'INV/77' });
        const dup = await admin.browser.post(BASE, {
          ...base,
          supplierId: supA,
          supplierBillNo: ' inv/77 ',
        });
        expect(dup.statusCode).toBe(400);
        expect(fieldsOf(dup)).toEqual([
          {
            path: 'supplierBillNo',
            code: 'duplicate',
            message:
              'Bill no inv/77 of this supplier is already entered on a draft bill. Check the number.',
          },
        ]);
        // Another supplier may use the same number.
        await create({ ...base, supplierId: supB, supplierBillNo: 'INV/77' });
        // Editing the bill itself keeps its own number.
        const self = await admin.browser.request({
          method: 'PATCH',
          url: `${BASE}/${first.id}`,
          payload: { ...base, supplierId: supA, supplierBillNo: 'INV/77', notes: 'edited' },
        });
        expect(self.statusCode, self.body).toBe(200);

        expect((await postBill(first.id)).statusCode).toBe(200);
        const posted = purchaseBillSchema.parse(
          (await admin.browser.get(`${BASE}/${first.id}`)).json(),
        );
        const again = await admin.browser.post(BASE, {
          ...base,
          supplierId: supA,
          supplierBillNo: 'INV/77',
        });
        expect(fieldsOf(again)[0]?.message).toContain(`on bill ${posted.number ?? ''}`);
        // A cancelled bill frees its number.
        expect((await cancelBill(first.id)).statusCode).toBe(200);
        await create({ ...base, supplierId: supA, supplierBillNo: 'INV/77' });
      });

      it('two saves at the same time cannot both take the same number', async () => {
        const rod = await newItem();
        const input = {
          supplierId: supA,
          supplierBillNo: 'RACE-1',
          supplierBillDate: '2026-12-05',
          documentDate: '2026-12-06',
          lines: [{ itemId: rod, qty: '1', rate: '1', gstRate: 0 }],
        };
        const results = await Promise.all([
          admin.browser.post(BASE, input),
          admin.browser.post(BASE, input),
        ]);
        expect(results.map((r) => r.statusCode).sort()).toEqual([201, 400]);
      });
    });

    describe('purchase order and units', () => {
      it('the purchase order must be of the supplier and sent (not draft, not cancelled)', async () => {
        const rod = await newItem();
        const sent = await seedPurchaseOrder(tdb.db, a, { supplierId: supA });
        const otherSupplier = await seedPurchaseOrder(tdb.db, a, { supplierId: supB });
        const draft = await seedPurchaseOrder(tdb.db, a, { supplierId: supA, status: 'DRAFT' });
        const cancelled = await seedPurchaseOrder(tdb.db, a, {
          supplierId: supA,
          status: 'CANCELLED',
        });
        const input = (purchaseOrderId: string): PurchaseBillInput => {
          billNo += 1;
          return {
            supplierId: supA,
            purchaseOrderId,
            supplierBillNo: `PO-${String(billNo)}`,
            supplierBillDate: '2026-12-05',
            documentDate: '2026-12-06',
            lines: [{ itemId: rod, qty: '1', rate: '1', gstRate: 0 }],
          };
        };
        const ok = await create(input(sent.id));
        expect(ok.purchaseOrder).toEqual({ id: sent.id, number: sent.number });
        for (const [id, code] of [
          [otherSupplier.id, 'supplier_mismatch'],
          [draft.id, 'not_posted'],
          [cancelled.id, 'reference_cancelled'],
          ['00000000-0000-4000-8000-000000000008', 'reference_not_found'],
        ] as const) {
          const response = await admin.browser.post(BASE, input(id));
          expect(fieldsOf(response)).toEqual([
            expect.objectContaining({ path: 'purchaseOrderId', code }),
          ]);
        }
      });

      it('a quantity may not use more decimals than the unit allows', async () => {
        const nos = await seedUnit(tdb.db, a, 'NOS', 0);
        const box = await newItem(nos);
        billNo += 1;
        const response = await admin.browser.post(BASE, {
          supplierId: supA,
          supplierBillNo: `DEC-${String(billNo)}`,
          supplierBillDate: '2026-12-05',
          documentDate: '2026-12-06',
          lines: [{ itemId: box, qty: '1.5', rate: '1', gstRate: 0 }],
        });
        expect(response.statusCode).toBe(400);
        expect(fieldsOf(response)).toEqual([
          { path: 'lines.0.qty', code: 'too_many_decimals', message: 'NOS allows no decimals.' },
        ]);
        expect(errorOf(response).code).toBe('validation_failed');
      });
    });

    async function itemCode(id: string): Promise<string> {
      const response = await admin.browser.get(`/api/masters/items/${id}`);
      return response.json<{ code: string }>().code;
    }
  },
);
