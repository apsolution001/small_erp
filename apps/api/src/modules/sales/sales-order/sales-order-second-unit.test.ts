/**
 * Sales orders entered in an item's second unit (NOS, 1 BOX = 12 NOS): boxes × the rate per box,
 * pending quantities in pieces with the unit and price of the line, and a box on the quotation
 * stays the same box on its order. Deliveries: delivery-challan-second-unit.test.ts.
 */
import { salesOrderPendingSchema, type Item, type Uom } from '@erp/shared';
import type { FastifyInstance } from 'fastify';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { buildTestApp } from '../../../core/testing.js';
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
  QUOTATION,
  read,
  removeSecondUnit,
  SALES_ORDER,
  setFactor,
  tryCreate,
  unitOf,
} from '../../documents/second-unit.test-support.js';
import { fieldsOf, setUpSalesCompany, type SalesCompany } from '../sales-common/test-support.js';
import { fromQuotation } from './test-support.js';

describe.skipIf(testDatabaseUrl() === null)(
  'sales orders in a second unit (needs the test database)',
  () => {
    let tdb: TestDatabase;
    let app: FastifyInstance;
    let a: SalesCompany;
    let b: SalesCompany;
    let box: Uom;
    let theirBox: Uom;
    let clip: Item;

    beforeAll(async () => {
      tdb = await acquireTestDatabase();
      app = await buildTestApp({ env: { RATE_LIMIT_MAX: '100000' }, deps: { db: tdb.handle } });
      a = await setUpSalesCompany(app, tdb.db, 'Order Boxes A');
      b = await setUpSalesCompany(app, tdb.db, 'Order Boxes B');
      box = await addUnit(a, 'BOX', 0);
      theirBox = await addUnit(b, 'BOX', 0);
      clip = await addBoxedItem(a, 'CLIP', box);
    }, DB_HOOK_TIMEOUT_MS);

    afterAll(async () => {
      await app.close();
      await tdb.release();
    });

    const order = (...lines: object[]) => ({
      customerId: a.customerMh.id,
      documentDate: '2026-12-05',
      lines,
    });

    it('2 BOX at 120 is 24 NOS and 240.00; a line without a unit is in pieces', async () => {
      const saved = await create(
        a,
        SALES_ORDER,
        order(priced(clip, '2', '120', box), priced(clip, '24', '10')),
      );
      expect(saved).toMatchObject({ taxableTotal: '480.00', grandTotal: '566.40' });
      expect(saved.lines).toMatchObject([
        {
          qty: '24.000',
          enteredQty: '2.000',
          ...unitOf(box, '12.000'),
          pendingQty: '24.000',
          taxableAmount: '240.00',
        },
        {
          qty: '24.000',
          enteredQty: '24.000',
          ...unitOf(clip.uom, '1.000'),
          pendingQty: '24.000',
          taxableAmount: '240.00',
        },
      ]);
      expect(await read(a, SALES_ORDER, saved.id)).toEqual(saved);
    });

    it('pending lines answer pieces, with the unit and price; not to another company', async () => {
      const saved = await posted(a, SALES_ORDER, order(priced(clip, '2', '120', box)));
      const url = `${SALES_ORDER.url}/${saved.id}/pending`;
      const line = first(saved.lines);
      expect((await fetched(a, url, salesOrderPendingSchema)).lines).toEqual([
        {
          salesOrderLineId: line.id,
          item: line.item,
          pendingQty: '24.000',
          ...unitOf(box, '12.000'),
          rate: '120.00',
          discountPct: '0.00',
          gstRate: 18,
        },
      ]);
      expect((await b.admin.browser.get(url)).statusCode).toBe(404);
    });

    it('box of 12 becomes 10: the order of the old quotation keeps 12, a free one takes 10', async () => {
      const nut = await addBoxedItem(a, 'NUT', box);
      const quotation = await posted(a, QUOTATION, order(priced(nut, '2', '120', box)));
      await setFactor(a, nut, '10');

      const ordered = { ...order(), ...fromQuotation(quotation) };
      const kept = await create(a, SALES_ORDER, ordered);
      expect(first(kept.lines)).toMatchObject({
        qty: '24.000',
        enteredQty: '2.000',
        ...unitOf(box, '12.000'),
        taxableAmount: '240.00',
      });
      const free = await create(a, SALES_ORDER, order(priced(nut, '2', '120', box)));
      expect(first(free.lines)).toMatchObject({ qty: '20.000', uomFactor: '10.000' });

      // The second unit goes: both drafts can still be saved, each with its own box.
      await removeSecondUnit(a, nut);
      const keptAgain = await edit(a, SALES_ORDER, kept.id, { ...ordered, notes: 'Checked' });
      expect(first(keptAgain.lines)).toMatchObject({ qty: '24.000', uomFactor: '12.000' });
      const freeAgain = await edit(a, SALES_ORDER, free.id, order(priced(nut, '1', '120', box)));
      expect(first(freeAgain.lines)).toMatchObject({ qty: '10.000', uomFactor: '10.000' });
      expect(
        fieldsOf(await tryCreate(a, SALES_ORDER, order(priced(nut, '1', '120', box)))),
      ).toEqual([expect.objectContaining({ path: 'lines.0.uomId', code: 'unit_not_of_item' })]);
    });

    it("refuses another item's unit, another company's unit, decimals and too much", async () => {
      const response = await tryCreate(
        a,
        SALES_ORDER,
        order(
          priced(clip, '1', '1', a.steel.uom),
          priced(clip, '1', '1', theirBox),
          priced(clip, '1.5', '1', box),
          priced(clip, '999999999999', '1', box),
        ),
      );
      expect(response.statusCode).toBe(400);
      expect(fieldsOf(response).map((field) => [field.path, field.code])).toEqual([
        ['lines.0.uomId', 'unit_not_of_item'],
        ['lines.1.uomId', 'unit_not_of_item'],
        ['lines.2.qty', 'too_many_decimals'],
        ['lines.3.qty', 'quantity_too_large'],
      ]);
    });
  },
);
