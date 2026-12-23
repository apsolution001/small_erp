/**
 * Purchase orders entered in an item's second unit (NOS, 1 BOX = 12 NOS): money is boxes × the
 * rate per box, quantities to receive are pieces; the box keeps its size on a saved order when the
 * item changes; refused units and quantities; audit; company isolation. The rules without the
 * API: documents/line-units.test.ts.
 */
import { purchaseOrderPendingSchema, type Item, type Uom } from '@erp/shared';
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
  addBoxedItem,
  addUnit,
  create,
  edit,
  fetched,
  first,
  posted,
  priced,
  PURCHASE_ORDER,
  read,
  removeSecondUnit,
  setFactor,
  tryCreate,
  tryEdit,
  unitOf,
} from '../../documents/second-unit.test-support.js';
import {
  fieldsOf,
  setUpPurchaseCompany,
  type PurchaseCompany,
} from '../purchase-common/test-support.js';

describe.skipIf(testDatabaseUrl() === null)(
  'purchase orders in a second unit (needs the test database)',
  () => {
    let tdb: TestDatabase;
    let app: FastifyInstance;
    let a: PurchaseCompany;
    let b: PurchaseCompany;
    let box: Uom;
    let theirBox: Uom;
    /** NOS, 1 BOX = 12 NOS; its second unit never changes. */
    let clip: Item;

    beforeAll(async () => {
      tdb = await acquireTestDatabase();
      app = await buildTestApp({ env: { RATE_LIMIT_MAX: '100000' }, deps: { db: tdb.handle } });
      a = await setUpPurchaseCompany(app, tdb.db, 'PO Boxes A');
      b = await setUpPurchaseCompany(app, tdb.db, 'PO Boxes B');
      box = await addUnit(a, 'BOX', 0);
      theirBox = await addUnit(b, 'BOX', 0);
      clip = await addBoxedItem(a, 'CLIP', box);
    }, DB_HOOK_TIMEOUT_MS);

    afterAll(async () => {
      await app.close();
      await tdb.release();
    });

    const order = (...lines: object[]) => ({
      supplierId: a.supplierMh.id,
      documentDate: '2026-12-05',
      lines,
    });

    it('2 BOX at 120 is 24 NOS and 240.00, whatever factor the request names', async () => {
      const po = await create(
        a,
        PURCHASE_ORDER,
        order({ ...priced(clip, '2', '120', box), uomFactor: '100', enteredQty: '9' }),
      );
      expect(po).toMatchObject({ taxableTotal: '240.00', grandTotal: '283.20' });
      expect(first(po.lines)).toMatchObject({
        item: { id: clip.id, uomCode: 'NOS', uomDecimals: 0 },
        qty: '24.000',
        enteredQty: '2.000',
        ...unitOf(box, '12.000'),
        receivedQty: '0.000',
        pendingQty: '24.000',
        rate: '120.00',
        taxableAmount: '240.00',
        cgstAmount: '21.60',
        sgstAmount: '21.60',
        lineTotal: '283.20',
      });
      expect(await read(a, PURCHASE_ORDER, po.id)).toEqual(po);
    });

    it('a line without a unit, with null or with the main unit is in the main unit', async () => {
      const line = priced(clip, '24', '10');
      const po = await create(
        a,
        PURCHASE_ORDER,
        order(line, { ...line, uomId: null }, priced(clip, '24', '10', clip.uom)),
      );
      expect(po.lines).toHaveLength(3);
      for (const saved of po.lines) {
        expect(saved).toMatchObject({
          qty: '24.000',
          enteredQty: '24.000',
          ...unitOf(clip.uom, '1.000'),
          rate: '10.00',
          taxableAmount: '240.00',
        });
      }
    });

    it('pending lines answer pieces, with the unit and price of the order line', async () => {
      const po = await posted(a, PURCHASE_ORDER, order(priced(clip, '2', '120', box)));
      const pending = await fetched(
        a,
        `${PURCHASE_ORDER.url}/${po.id}/pending`,
        purchaseOrderPendingSchema,
      );
      const line = first(po.lines);
      expect(pending.lines).toEqual([
        {
          purchaseOrderLineId: line.id,
          item: line.item,
          pendingQty: '24.000',
          ...unitOf(box, '12.000'),
          rate: '120.00',
          discountPct: '0.00',
          gstRate: 18,
        },
      ]);
    });

    it('reports every refused unit and quantity of the form at once', async () => {
      const half = await addUnit(a, 'HALF', 3);
      const pin = await addBoxedItem(a, 'PIN', half);
      const response = await tryCreate(
        a,
        PURCHASE_ORDER,
        order(
          priced(clip, '1', '1', a.steel.uom),
          priced(clip, '1', '1', theirBox),
          priced(clip, '1.5', '1', box),
          priced(pin, '0.05', '1', half),
          priced(clip, '999999999999', '1', box),
          priced(clip, '1', '1', box),
        ),
      );
      expect(response.statusCode, response.body).toBe(400);
      const wrongUnit = {
        code: 'unit_not_of_item',
        message: 'This unit is not a unit of CLIP. Choose NOS or BOX.',
      };
      expect(fieldsOf(response)).toEqual([
        { path: 'lines.0.uomId', ...wrongUnit },
        { path: 'lines.1.uomId', ...wrongUnit },
        { path: 'lines.2.qty', code: 'too_many_decimals', message: 'BOX allows no decimals.' },
        {
          path: 'lines.3.qty',
          code: 'too_many_decimals',
          message: '0.05 HALF is 0.6 NOS, but NOS allows no decimals.',
        },
        {
          path: 'lines.4.qty',
          code: 'quantity_too_large',
          message:
            '999999999999 BOX is 11999999999988 NOS, which is too large. Enter a smaller quantity.',
        },
      ]);
    });

    it('box of 12 becomes 10: a saved draft keeps 12, also when edited; a new order takes 10', async () => {
      const nut = await addBoxedItem(a, 'NUT', box);
      const draft = await create(a, PURCHASE_ORDER, order(priced(nut, '2', '120', box)));
      await setFactor(a, nut, '10');

      expect(await read(a, PURCHASE_ORDER, draft.id)).toEqual(draft);
      const edited = await edit(a, PURCHASE_ORDER, draft.id, order(priced(nut, '3', '120', box)));
      expect(first(edited.lines)).toMatchObject({ qty: '36.000', uomFactor: '12.000' });
      const fresh = await create(a, PURCHASE_ORDER, order(priced(nut, '2', '120', box)));
      expect(first(fresh.lines)).toMatchObject({
        qty: '20.000',
        uomFactor: '10.000',
        taxableAmount: '240.00',
      });
    });

    it('second unit removed from the item: old drafts keep it, new orders are refused', async () => {
      const cap = await addBoxedItem(a, 'CAP', box);
      const draft = await create(a, PURCHASE_ORDER, order(priced(cap, '2', '120', box)));
      await removeSecondUnit(a, cap);

      const edited = await edit(a, PURCHASE_ORDER, draft.id, order(priced(cap, '1', '120', box)));
      expect(first(edited.lines)).toMatchObject({ qty: '12.000', ...unitOf(box, '12.000') });
      const response = await tryCreate(a, PURCHASE_ORDER, order(priced(cap, '1', '120', box)));
      expect(fieldsOf(response)).toEqual([
        {
          path: 'lines.0.uomId',
          code: 'unit_not_of_item',
          message: 'This unit is not a unit of CAP. Choose NOS.',
        },
      ]);
    });

    it('audits what was entered; the same quantity in another unit is a change', async () => {
      const draft = await create(a, PURCHASE_ORDER, order(priced(clip, '2', '120', box)));
      const updates = () =>
        tdb.db
          .select()
          .from(auditLog)
          .where(
            and(eq(auditLog.action, 'purchase.order.update'), eq(auditLog.entityId, draft.id)),
          );
      await edit(a, PURCHASE_ORDER, draft.id, order(priced(clip, '2', '120', box)));
      expect(await updates()).toEqual([]);

      await edit(a, PURCHASE_ORDER, draft.id, order(priced(clip, '24', '10')));
      const [audit] = await updates();
      // The totals are the same: only the lines changed.
      expect(audit?.changes).toEqual({
        lines: {
          from: [`${clip.id} 2.000 ${box.id} x12.000 @ 120.00 -0.00% GST 18%`],
          to: [`${clip.id} 24.000 ${clip.uom.id} x1.000 @ 10.00 -0.00% GST 18%`],
        },
      });
    });

    it("another company can't read or change the order, nor use its item and unit", async () => {
      const draft = await create(a, PURCHASE_ORDER, order(priced(clip, '2', '120', box)));
      const body = { ...order(priced(clip, '5', '120', box)), supplierId: b.supplierMh.id };
      for (const response of [
        await b.admin.browser.get(`${PURCHASE_ORDER.url}/${draft.id}`),
        await b.admin.browser.get(`${PURCHASE_ORDER.url}/${draft.id}/pending`),
        await tryEdit(b, PURCHASE_ORDER, draft.id, {
          ...body,
          lines: [priced(b.bolt, '5', '120')],
        }),
      ]) {
        expect(response.statusCode).toBe(404);
      }
      expect(fieldsOf(await tryCreate(b, PURCHASE_ORDER, body))).toEqual([
        expect.objectContaining({ path: 'lines.0.itemId', code: 'reference_not_found' }),
      ]);
      expect(await read(a, PURCHASE_ORDER, draft.id)).toEqual(draft);
    });
  },
);
