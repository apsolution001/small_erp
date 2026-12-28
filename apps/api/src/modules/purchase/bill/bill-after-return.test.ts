/**
 * What a purchase bill may still take after goods went back to the supplier: received − returned
 * (POSTED purchase returns) − billed on other posted bills, on save, at post and when saving posts.
 * A cancelled return gives the quantity back, a draft return takes nothing, a return after the bill
 * leaves the bill as it is, a return and a bill posted at the same moment stay consistent, and the
 * limit counts pieces when boxes are used. Receipts, returns and bills go through their real APIs.
 */
import type { GoodsReceipt, Item, PurchaseReturn, Uom } from '@erp/shared';
import type { FastifyInstance } from 'fastify';
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import { balanceDrift } from '../../../core/stock/test-support.js';
import { buildTestApp } from '../../../core/testing.js';
import { goodsReceiptLines } from '../../../db/schema/index.js';
import {
  acquireTestDatabase,
  DB_HOOK_TIMEOUT_MS,
  testDatabaseUrl,
  type TestDatabase,
} from '../../../db/testing/test-database.js';
import { inLockOrder } from '../../documents/lock-queue.test-support.js';
import {
  act,
  addBoxedItem,
  addUnit,
  create,
  first,
  GOODS_RECEIPT,
  posted,
  priced,
  PURCHASE_BILL,
  PURCHASE_RETURN,
  quantity,
  read,
  tryAct,
  tryCreate,
  tryEdit,
} from '../../documents/second-unit.test-support.js';
import {
  addItem,
  fieldsOf,
  onHand,
  setPurchasePosting,
  setUpPurchaseCompany,
  type PurchaseCompany,
} from '../purchase-common/test-support.js';

describe.skipIf(testDatabaseUrl() === null)(
  'purchase bills after a purchase return (needs the test database)',
  () => {
    let tdb: TestDatabase;
    let app: FastifyInstance;
    let co: PurchaseCompany;
    let box: Uom;
    let itemNo = 0;
    let billNo = 0;

    beforeAll(async () => {
      tdb = await acquireTestDatabase();
      app = await buildTestApp({ env: { RATE_LIMIT_MAX: '100000' }, deps: { db: tdb.handle } });
      co = await setUpPurchaseCompany(app, tdb.db, 'Bill After Return Co');
      box = await addUnit(co, 'BOX', 0);
    }, DB_HOOK_TIMEOUT_MS);

    afterEach(async () => {
      expect(await balanceDrift(tdb.db, co.companyId)).toEqual([]);
    });

    afterAll(async () => {
      await app.close();
      await tdb.release();
    });

    const received = (item: Item, qty: string, unit?: Uom) =>
      posted(co, GOODS_RECEIPT, {
        supplierId: co.supplierMh.id,
        documentDate: '2026-12-06',
        warehouseId: co.warehouse.id,
        lines: [quantity(item, qty, unit)],
      });

    /** A posted receipt of 100 KG of a new item. */
    async function received100() {
      itemNo += 1;
      const item = await addItem(co, `ROD-${String(itemNo)}`, co.steel);
      return { item, grn: await received(item, '100') };
    }

    const returnOf = (grn: GoodsReceipt, qty: string, unit?: Uom) => ({
      goodsReceiptId: grn.id,
      documentDate: '2026-12-08',
      lines: [
        { goodsReceiptLineId: first(grn.lines).id, qty, ...(unit ? { uomId: unit.id } : {}) },
      ],
    });
    const giveBack = (grn: GoodsReceipt, qty: string): Promise<PurchaseReturn> =>
      posted(co, PURCHASE_RETURN, returnOf(grn, qty));

    /** A bill of its own supplier bill number for the receipt's first line. */
    function billOf(grn: GoodsReceipt, item: Item, qty: string, unit?: Uom) {
      billNo += 1;
      return {
        supplierId: co.supplierMh.id,
        supplierBillNo: `AR-${String(billNo)}`,
        supplierBillDate: '2026-12-09',
        documentDate: '2026-12-09',
        goodsReceiptIds: [grn.id],
        lines: [{ ...priced(item, qty, '10', unit), goodsReceiptLineId: first(grn.lines).id }],
      };
    }

    const onlyLeft = (grn: GoodsReceipt, left: string) => [
      {
        path: 'lines.0.qty',
        code: 'exceeds_billable',
        message: `Only ${left} ${first(grn.lines).item.uomCode} of ${first(grn.lines).item.code} on ${grn.number ?? ''} is left to bill.`,
      },
    ];

    async function expectBillRefused(grn: GoodsReceipt, item: Item, qty: string, left: string) {
      const response = await tryCreate(co, PURCHASE_BILL, billOf(grn, item, qty));
      expect(response.statusCode).toBe(400);
      expect(fieldsOf(response)).toEqual(onlyLeft(grn, left));
    }

    it('100 received, 40 returned: 61 is refused, 60 is accepted, then nothing is left', async () => {
      const { item, grn } = await received100();
      await giveBack(grn, '40');
      await expectBillRefused(grn, item, '61', '60');
      await expectBillRefused(grn, item, '60.001', '60');
      const bill = await create(co, PURCHASE_BILL, billOf(grn, item, '60'));
      const tooMuch = await tryEdit(co, PURCHASE_BILL, bill.id, billOf(grn, item, '61'));
      expect(fieldsOf(tooMuch)).toEqual(onlyLeft(grn, '60'));
      expect((await act(co, PURCHASE_BILL, bill.id, 'post')).status).toBe('POSTED');
      await expectBillRefused(grn, item, '0.001', '0');
      // Bills never move stock: only the receipt and the return did.
      expect(await onHand(tdb.db, co, item.id, co.warehouse.id)).toBe('60.000');
    });

    it('takes off every posted return and every posted bill', async () => {
      const { item, grn } = await received100();
      await giveBack(grn, '15');
      await posted(co, PURCHASE_BILL, billOf(grn, item, '30'));
      await giveBack(grn, '25');
      await expectBillRefused(grn, item, '31', '30');
      await posted(co, PURCHASE_BILL, billOf(grn, item, '30'));
      await expectBillRefused(grn, item, '1', '0');
    });

    it('a return of one line leaves the other line of the receipt alone', async () => {
      const { item } = await received100();
      const grn = await posted(co, GOODS_RECEIPT, {
        supplierId: co.supplierMh.id,
        documentDate: '2026-12-06',
        warehouseId: co.warehouse.id,
        lines: [quantity(item, '100'), quantity(co.bolt, '50')],
      });
      await giveBack(grn, '40');
      const both = (rod: string, bolt: string) => ({
        ...billOf(grn, item, rod),
        lines: [
          { ...priced(item, rod, '10'), goodsReceiptLineId: grn.lines[0]?.id },
          { ...priced(co.bolt, bolt, '10'), goodsReceiptLineId: grn.lines[1]?.id },
        ],
      });
      const refused = await tryCreate(co, PURCHASE_BILL, both('61', '51'));
      expect(fieldsOf(refused).map((field) => [field.path, field.message])).toEqual([
        ['lines.0.qty', onlyLeft(grn, '60')[0]?.message],
        ['lines.1.qty', `Only 50 NOS of BOLT on ${grn.number ?? ''} is left to bill.`],
      ]);
      await posted(co, PURCHASE_BILL, both('60', '50'));
    });

    it('a draft for 100 cannot be posted once 40 went back; it stays a draft', async () => {
      const { item, grn } = await received100();
      const draft = await create(co, PURCHASE_BILL, billOf(grn, item, '100'));
      await giveBack(grn, '40');
      const refused = await tryAct(co, PURCHASE_BILL, draft.id, 'post');
      expect(refused.statusCode).toBe(400);
      expect(fieldsOf(refused)).toEqual(onlyLeft(grn, '60'));
      expect(await read(co, PURCHASE_BILL, draft.id)).toEqual(draft);
      expect(draft).toMatchObject({ status: 'DRAFT', number: null });

      const less = { ...billOf(grn, item, '60'), supplierBillNo: draft.supplierBillNo };
      expect((await tryEdit(co, PURCHASE_BILL, draft.id, less)).statusCode).toBe(200);
      await act(co, PURCHASE_BILL, draft.id, 'post');
    });

    it('only a posted return counts: a draft return takes nothing, a cancelled one gives back', async () => {
      const { item, grn } = await received100();
      const back = await create(co, PURCHASE_RETURN, returnOf(grn, '40'));
      await create(co, PURCHASE_BILL, billOf(grn, item, '100'));
      await act(co, PURCHASE_RETURN, back.id, 'post');
      await expectBillRefused(grn, item, '100', '60');
      await act(co, PURCHASE_RETURN, back.id, 'cancel');
      await expectBillRefused(grn, item, '100.001', '100');
      await posted(co, PURCHASE_BILL, billOf(grn, item, '100'));
    });

    it('billed 100, then 40 returned: the bill is unchanged and nothing is left to bill', async () => {
      const { item, grn } = await received100();
      const bill = await posted(co, PURCHASE_BILL, billOf(grn, item, '100'));
      const back = await giveBack(grn, '40');
      expect(back.status).toBe('POSTED');
      expect(await read(co, PURCHASE_BILL, bill.id)).toEqual(bill);
      // 100 − 40 − 100 is below zero: the message says 0, never a negative quantity.
      await expectBillRefused(grn, item, '1', '0');
      // The bill cancelled: what stayed is billable again, not the returned part.
      await act(co, PURCHASE_BILL, bill.id, 'cancel');
      await expectBillRefused(grn, item, '61', '60');
      await posted(co, PURCHASE_BILL, billOf(grn, item, '60'));
    });

    it('a bill that posts when it is saved is held to the same limit and saves nothing', async () => {
      const { item, grn } = await received100();
      const draft = await create(co, PURCHASE_BILL, billOf(grn, item, '100'));
      await giveBack(grn, '40');
      await setPurchasePosting(co, { purchaseBillPostingRequired: false });
      try {
        await expectBillRefused(grn, item, '61', '60');
        const same = { ...billOf(grn, item, '100'), supplierBillNo: draft.supplierBillNo };
        const refused = await tryEdit(co, PURCHASE_BILL, draft.id, same);
        expect(fieldsOf(refused)).toEqual(onlyLeft(grn, '60'));
        expect(await read(co, PURCHASE_BILL, draft.id)).toEqual(draft);
        const saved = await create(co, PURCHASE_BILL, billOf(grn, item, '60'));
        expect(saved.status).toBe('POSTED');
      } finally {
        await setPurchasePosting(co);
      }
    });

    describe('a return and a bill posted at the same moment', () => {
      async function drafts(returned: string, billed: string) {
        const { item, grn } = await received100();
        const back = await create(co, PURCHASE_RETURN, returnOf(grn, returned));
        const bill = await create(co, PURCHASE_BILL, billOf(grn, item, billed));
        return {
          grn,
          lineId: first(grn.lines).id,
          bill,
          back,
          postReturn: () => tryAct(co, PURCHASE_RETURN, back.id, 'post'),
          postBill: () => tryAct(co, PURCHASE_BILL, bill.id, 'post'),
        };
      }

      it('the return first: the waiting bill of 100 sees it and is refused', async () => {
        const { grn, lineId, bill, postReturn, postBill } = await drafts('40', '100');
        const [returned, billed] = await inLockOrder(tdb.db, goodsReceiptLines, lineId, [
          postReturn,
          postBill,
        ]);
        expect([returned?.statusCode, billed?.statusCode]).toEqual([200, 400]);
        if (billed) expect(fieldsOf(billed)).toEqual(onlyLeft(grn, '60'));
        expect(await read(co, PURCHASE_BILL, bill.id)).toMatchObject({
          status: 'DRAFT',
          number: null,
        });
      });

      it('the bill first: both are posted, like a return after the bill', async () => {
        const { grn, lineId, postReturn, postBill } = await drafts('40', '100');
        const results = await inLockOrder(tdb.db, goodsReceiptLines, lineId, [
          postBill,
          postReturn,
        ]);
        expect(results.map((response) => response.statusCode)).toEqual([200, 200]);
        expect(first((await read(co, GOODS_RECEIPT, grn.id)).lines).returnedQty).toBe('40.000');
      });

      it('a return being cancelled first: the waiting bill of 100 is accepted', async () => {
        const { lineId, back, postReturn, postBill } = await drafts('40', '100');
        expect((await postReturn()).statusCode).toBe(200);
        const results = await inLockOrder(tdb.db, goodsReceiptLines, lineId, [
          () => tryAct(co, PURCHASE_RETURN, back.id, 'cancel'),
          postBill,
        ]);
        expect(results.map((response) => response.statusCode)).toEqual([200, 200]);
      });

      it('in any order the return posts and the bill posts or names 60; never an error', async () => {
        for (let round = 0; round < 5; round += 1) {
          const { grn, bill, postReturn, postBill } = await drafts('40', '100');
          const [returned, billed] = await Promise.all([postReturn(), postBill()]);
          expect(returned.statusCode, returned.body).toBe(200);
          if (billed.statusCode !== 200) {
            expect(billed.statusCode, billed.body).toBe(400);
            expect(fieldsOf(billed)).toEqual(onlyLeft(grn, '60'));
          }
          expect((await read(co, PURCHASE_BILL, bill.id)).status).toBe(
            billed.statusCode === 200 ? 'POSTED' : 'DRAFT',
          );
        }
      });
    });

    it('boxes of 12: 10 BOX received, 3 BOX and 4 pieces returned leave 80 pieces', async () => {
      const clip = await addBoxedItem(co, 'CLIP', box);
      const grn = await received(clip, '10', box);
      await posted(co, PURCHASE_RETURN, returnOf(grn, '3', box));
      await giveBack(grn, '4');
      for (const [qty, unit] of [
        ['7', box],
        ['81', undefined],
      ] as const) {
        const response = await tryCreate(co, PURCHASE_BILL, billOf(grn, clip, qty, unit));
        expect(fieldsOf(response)).toEqual(onlyLeft(grn, '80'));
      }
      const boxes = await posted(co, PURCHASE_BILL, billOf(grn, clip, '6', box));
      expect(first(boxes.lines)).toMatchObject({ qty: '72.000', enteredQty: '6.000' });
      await expectBillRefused(grn, clip, '9', '8');
      await posted(co, PURCHASE_BILL, billOf(grn, clip, '8'));
      expect(await onHand(tdb.db, co, clip.id, co.warehouse.id)).toBe('80.000');
    });
  },
);
