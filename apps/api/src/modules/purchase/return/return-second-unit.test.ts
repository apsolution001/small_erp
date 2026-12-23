/**
 * Purchase returns in boxes of 12 and in pieces: stock and the receipt's returned quantity move in
 * pieces, cancel reverses exactly, the returnable limit counts pieces, and a box on the receipt
 * stays the same box on its return. `balanceDrift` after every test.
 */
import { goodsReceiptReturnableSchema, type GoodsReceipt, type Item, type Uom } from '@erp/shared';
import type { FastifyInstance } from 'fastify';
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import { balanceDrift } from '../../../core/stock/test-support.js';
import { buildTestApp } from '../../../core/testing.js';
import {
  acquireTestDatabase,
  DB_HOOK_TIMEOUT_MS,
  testDatabaseUrl,
  type TestDatabase,
} from '../../../db/testing/test-database.js';
import {
  act,
  addBoxedItem,
  addUnit,
  create,
  fetched,
  first,
  GOODS_RECEIPT,
  ledgerOf,
  posted,
  PURCHASE_RETURN,
  quantity,
  read,
  removeSecondUnit,
  setFactor,
  tryCreate,
  unitOf,
} from '../../documents/second-unit.test-support.js';
import {
  fieldsOf,
  onHand,
  setUpPurchaseCompany,
  type PurchaseCompany,
} from '../purchase-common/test-support.js';

describe.skipIf(testDatabaseUrl() === null)(
  'purchase returns in a second unit (needs the test database)',
  () => {
    let tdb: TestDatabase;
    let app: FastifyInstance;
    let a: PurchaseCompany;
    let box: Uom;
    let itemNo = 0;

    beforeAll(async () => {
      tdb = await acquireTestDatabase();
      app = await buildTestApp({ env: { RATE_LIMIT_MAX: '100000' }, deps: { db: tdb.handle } });
      a = await setUpPurchaseCompany(app, tdb.db, 'Return Boxes A');
      box = await addUnit(a, 'BOX', 0);
    }, DB_HOOK_TIMEOUT_MS);

    afterEach(async () => {
      expect(await balanceDrift(tdb.db, a.companyId)).toEqual([]);
    });

    afterAll(async () => {
      await app.close();
      await tdb.release();
    });

    const newItem = () => {
      itemNo += 1;
      return addBoxedItem(a, `R-${String(itemNo)}`, box);
    };
    const stock = (item: Item) => onHand(tdb.db, a, item.id, a.warehouse.id);

    const received = (item: Item, qty: string, unit?: Uom) =>
      posted(a, GOODS_RECEIPT, {
        supplierId: a.supplierMh.id,
        documentDate: '2026-12-06',
        warehouseId: a.warehouse.id,
        lines: [quantity(item, qty, unit)],
      });

    /** A return of `qty` from the receipt's first line: in the unit `uomId`, else in pieces. */
    const returning = (grn: GoodsReceipt, qty: string, uomId?: string) => ({
      goodsReceiptId: grn.id,
      documentDate: '2026-12-08',
      lines: [{ goodsReceiptLineId: first(grn.lines).id, qty, ...(uomId ? { uomId } : {}) }],
    });

    const returnedQty = async (grn: GoodsReceipt) =>
      first((await read(a, GOODS_RECEIPT, grn.id)).lines).returnedQty;

    const returnable = async (grn: GoodsReceipt) =>
      (await fetched(a, `${GOODS_RECEIPT.url}/${grn.id}/returnable`, goodsReceiptReturnableSchema))
        .lines;

    it('2 BOX received: 1 BOX and 5 pieces go back, 7 pieces are left; cancel reverses', async () => {
      const item = await newItem();
      const grn = await received(item, '2', box);
      const boxed = await create(a, PURCHASE_RETURN, returning(grn, '1', box.id));
      expect(first(boxed.lines)).toMatchObject({
        qty: '12.000',
        enteredQty: '1.000',
        ...unitOf(box, '12.000'),
      });
      await act(a, PURCHASE_RETURN, boxed.id, 'post');
      const out = { itemId: item.id, qtyIn: '0.000', qtyOut: '12.000' };
      expect(await ledgerOf(tdb.db, boxed.id)).toEqual([out]);

      const pieces = await posted(a, PURCHASE_RETURN, returning(grn, '5'));
      expect(first(pieces.lines)).toMatchObject({ qty: '5.000', ...unitOf(item.uom, '1.000') });
      expect(await returnedQty(grn)).toBe('17.000');
      expect(await stock(item)).toBe('7.000');
      expect(await returnable(grn)).toMatchObject([
        { returnableQty: '7.000', ...unitOf(box, '12.000') },
      ]);

      await act(a, PURCHASE_RETURN, boxed.id, 'cancel');
      expect(await ledgerOf(tdb.db, boxed.id)).toEqual([
        out,
        { itemId: item.id, qtyIn: '12.000', qtyOut: '0.000' },
      ]);
      expect(await returnedQty(grn)).toBe('5.000');
      expect(await stock(item)).toBe('19.000');
    });

    it('never more than received, counted in pieces over all lines', async () => {
      const item = await newItem();
      const grn = await received(item, '2', box);
      await posted(a, PURCHASE_RETURN, returning(grn, '17'));
      const issue = (index: number) => ({
        path: `lines.${String(index)}.qty`,
        code: 'exceeds_returnable',
        message: `Only 7 NOS of ${item.code} on ${grn.number ?? ''} can still be returned.`,
      });
      for (const over of [returning(grn, '1', box.id), returning(grn, '8')]) {
        expect(fieldsOf(await tryCreate(a, PURCHASE_RETURN, over))).toEqual([issue(0)]);
      }
      const goodsReceiptLineId = first(grn.lines).id;
      const mixed = await tryCreate(a, PURCHASE_RETURN, {
        ...returning(grn, '1'),
        lines: [
          { goodsReceiptLineId, qty: '1' },
          { goodsReceiptLineId, qty: '1', uomId: box.id },
        ],
      });
      expect(fieldsOf(mixed)).toEqual([issue(0), issue(1)]);
    });

    it('box of 12 becomes 10, then goes: returns of the old receipt keep 12', async () => {
      const item = await newItem();
      const grn = await received(item, '2', box);
      await setFactor(a, item, '10');
      const one = await posted(a, PURCHASE_RETURN, returning(grn, '1', box.id));
      expect(first(one.lines)).toMatchObject({ qty: '12.000', uomFactor: '12.000' });
      await removeSecondUnit(a, item);
      await posted(a, PURCHASE_RETURN, returning(grn, '1', box.id));
      expect(await stock(item)).toBe('0.000');
    });

    it('a receipt in pieces can go back in boxes, at the size the item has now', async () => {
      const item = await newItem();
      const grn = await received(item, '24');
      await setFactor(a, item, '10');
      const saved = await create(a, PURCHASE_RETURN, returning(grn, '2', box.id));
      expect(first(saved.lines)).toMatchObject({ qty: '20.000', uomFactor: '10.000' });
    });

    it('a refused unit or quantity is reported once, an unknown receipt line on its own', async () => {
      const item = await newItem();
      const grn = await received(item, '2', box);
      const other = await received(item, '2', box);
      const goodsReceiptLineId = first(grn.lines).id;
      const response = await tryCreate(a, PURCHASE_RETURN, {
        ...returning(grn, '1'),
        lines: [
          { goodsReceiptLineId, qty: '99', uomId: a.steel.uom.id },
          { goodsReceiptLineId, qty: '0.5', uomId: box.id },
          { goodsReceiptLineId: first(other.lines).id, qty: '1', uomId: box.id },
        ],
      });
      expect(response.statusCode, response.body).toBe(400);
      expect(fieldsOf(response)).toEqual([
        {
          path: 'lines.0.uomId',
          code: 'unit_not_of_item',
          message: `This unit is not a unit of ${item.code}. Choose NOS or BOX.`,
        },
        { path: 'lines.1.qty', code: 'too_many_decimals', message: 'BOX allows no decimals.' },
        expect.objectContaining({
          path: 'lines.2.goodsReceiptLineId',
          code: 'reference_not_found',
        }),
      ]);
    });
  },
);
