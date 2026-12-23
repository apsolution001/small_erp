/**
 * Purchase bills entered in boxes of 12: money is boxes × the rate per box, the billable limit
 * counts pieces whatever unit the receipt and the bill use, and a box on the receipt stays the
 * same box on its bill.
 */
import type { GoodsReceipt, Item, Uom } from '@erp/shared';
import { and, eq } from 'drizzle-orm';
import type { FastifyInstance } from 'fastify';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { buildTestApp } from '../../../core/testing.js';
import { auditLog } from '../../../db/schema/index.js';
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
  edit,
  first,
  GOODS_RECEIPT,
  ledgerOf,
  posted,
  priced,
  PURCHASE_BILL,
  quantity,
  removeSecondUnit,
  setFactor,
  tryCreate,
  unitOf,
} from '../../documents/second-unit.test-support.js';
import {
  fieldsOf,
  setUpPurchaseCompany,
  type PurchaseCompany,
} from '../purchase-common/test-support.js';

describe.skipIf(testDatabaseUrl() === null)(
  'purchase bills in a second unit (needs the test database)',
  () => {
    let tdb: TestDatabase;
    let app: FastifyInstance;
    let a: PurchaseCompany;
    let box: Uom;
    let theirBox: Uom;
    let clip: Item;
    let billNo = 0;

    beforeAll(async () => {
      tdb = await acquireTestDatabase();
      app = await buildTestApp({ env: { RATE_LIMIT_MAX: '100000' }, deps: { db: tdb.handle } });
      a = await setUpPurchaseCompany(app, tdb.db, 'Bill Boxes A');
      const b = await setUpPurchaseCompany(app, tdb.db, 'Bill Boxes B');
      box = await addUnit(a, 'BOX', 0);
      theirBox = await addUnit(b, 'BOX', 0);
      clip = await addBoxedItem(a, 'CLIP', box);
    }, DB_HOOK_TIMEOUT_MS);

    afterAll(async () => {
      await app.close();
      await tdb.release();
    });

    const received = (item: Item, qty: string, unit?: Uom) =>
      posted(a, GOODS_RECEIPT, {
        supplierId: a.supplierMh.id,
        documentDate: '2026-12-06',
        warehouseId: a.warehouse.id,
        lines: [quantity(item, qty, unit)],
      });

    /** A bill of its own supplier bill number, for `grn` when given. */
    function bill(line: object, grn?: GoodsReceipt) {
      billNo += 1;
      return {
        supplierId: a.supplierMh.id,
        supplierBillNo: `SB-${String(billNo)}`,
        supplierBillDate: '2026-12-06',
        documentDate: '2026-12-07',
        goodsReceiptIds: grn ? [grn.id] : [],
        lines: [grn ? { ...line, goodsReceiptLineId: first(grn.lines).id } : line],
      };
    }

    it('2 BOX at 120 is 24 NOS and 240.00; a line without a unit is in pieces', async () => {
      const boxed = await create(a, PURCHASE_BILL, bill(priced(clip, '2', '120', box)));
      expect(boxed).toMatchObject({ taxableTotal: '240.00', grandTotal: '283.20' });
      expect(first(boxed.lines)).toMatchObject({
        qty: '24.000',
        enteredQty: '2.000',
        ...unitOf(box, '12.000'),
        rate: '120.00',
        taxableAmount: '240.00',
        lineTotal: '283.20',
      });
      const pieces = await create(a, PURCHASE_BILL, bill(priced(clip, '24', '10')));
      expect(first(pieces.lines)).toMatchObject({
        qty: '24.000',
        enteredQty: '24.000',
        ...unitOf(clip.uom, '1.000'),
        taxableAmount: '240.00',
      });
      expect(await ledgerOf(tdb.db, boxed.id)).toEqual([]);
    });

    it('receipt in boxes, billed in boxes and pieces, never beyond what was received', async () => {
      const grn = await received(clip, '2', box);
      const left = (pieces: number) => [
        {
          path: 'lines.0.qty',
          code: 'exceeds_billable',
          message: `Only ${String(pieces)} NOS of CLIP on ${grn.number ?? ''} is left to bill.`,
        },
      ];
      for (const line of [priced(clip, '3', '120', box), priced(clip, '25', '10')]) {
        expect(fieldsOf(await tryCreate(a, PURCHASE_BILL, bill(line, grn)))).toEqual(left(24));
      }
      await posted(a, PURCHASE_BILL, bill(priced(clip, '1', '120', box), grn));
      const over = bill(priced(clip, '13', '10'), grn);
      expect(fieldsOf(await tryCreate(a, PURCHASE_BILL, over))).toEqual(left(12));
      const last = await posted(a, PURCHASE_BILL, bill(priced(clip, '12', '10'), grn));
      const none = bill(priced(clip, '1', '120', box), grn);
      expect(fieldsOf(await tryCreate(a, PURCHASE_BILL, none))).toEqual(left(0));

      await act(a, PURCHASE_BILL, last.id, 'cancel');
      await posted(a, PURCHASE_BILL, none);
    });

    it('receipt in pieces, billed in boxes', async () => {
      const grn = await received(clip, '24');
      const saved = await posted(a, PURCHASE_BILL, bill(priced(clip, '2', '120', box), grn));
      expect(first(saved.lines)).toMatchObject({ qty: '24.000', taxableAmount: '240.00' });
    });

    it('box of 12 becomes 10: bills of the old receipt keep 12, a free bill takes 10', async () => {
      const nut = await addBoxedItem(a, 'NUT', box);
      const grn = await received(nut, '3', box);
      const draft = await create(a, PURCHASE_BILL, bill(priced(nut, '1', '120', box)));
      await setFactor(a, nut, '10');

      const kept = await posted(a, PURCHASE_BILL, bill(priced(nut, '2', '120', box), grn));
      expect(first(kept.lines)).toMatchObject({ qty: '24.000', uomFactor: '12.000' });
      const edited = await edit(a, PURCHASE_BILL, draft.id, bill(priced(nut, '2', '120', box)));
      expect(first(edited.lines)).toMatchObject({ qty: '24.000', uomFactor: '12.000' });
      const free = await create(a, PURCHASE_BILL, bill(priced(nut, '2', '120', box)));
      expect(first(free.lines)).toMatchObject({ qty: '20.000', uomFactor: '10.000' });

      await removeSecondUnit(a, nut);
      const last = await posted(a, PURCHASE_BILL, bill(priced(nut, '1', '120', box), grn));
      expect(first(last.lines).qty).toBe('12.000');
      const refused = await tryCreate(a, PURCHASE_BILL, bill(priced(nut, '1', '120', box)));
      expect(fieldsOf(refused)).toEqual([
        expect.objectContaining({ path: 'lines.0.uomId', code: 'unit_not_of_item' }),
      ]);
    });

    it("refuses another item's unit, another company's unit and decimals of a box", async () => {
      for (const [line, path, code] of [
        [priced(clip, '1', '10', a.steel.uom), 'lines.0.uomId', 'unit_not_of_item'],
        [priced(clip, '1', '10', theirBox), 'lines.0.uomId', 'unit_not_of_item'],
        [priced(clip, '1.5', '10', box), 'lines.0.qty', 'too_many_decimals'],
        [priced(clip, '999999999999', '1', box), 'lines.0.qty', 'quantity_too_large'],
      ] as const) {
        const response = await tryCreate(a, PURCHASE_BILL, bill(line));
        expect(response.statusCode).toBe(400);
        expect(fieldsOf(response)).toEqual([expect.objectContaining({ path, code })]);
      }
    });

    it('audits the entered quantity and unit of a changed line', async () => {
      const body = bill(priced(clip, '2', '120', box));
      const draft = await create(a, PURCHASE_BILL, body);
      await edit(a, PURCHASE_BILL, draft.id, { ...body, lines: [priced(clip, '24', '10')] });
      const [audit] = await tdb.db
        .select()
        .from(auditLog)
        .where(and(eq(auditLog.action, 'purchase.bill.update'), eq(auditLog.entityId, draft.id)));
      expect(audit?.changes).toMatchObject({
        lines: {
          from: [{ qty: '24.000', enteredQty: '2.000', enteredUomId: box.id, uomFactor: '12.000' }],
          to: [
            {
              qty: '24.000',
              enteredQty: '24.000',
              enteredUomId: clip.uom.id,
              uomFactor: '1.000',
            },
          ],
        },
      });
    });
  },
);
