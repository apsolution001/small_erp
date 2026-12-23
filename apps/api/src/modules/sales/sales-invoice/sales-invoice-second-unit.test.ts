/**
 * Sales invoices entered in boxes of 12: money is boxes × the rate per box; the billable answer
 * counts pieces and suggests the price per the challan line's unit, with the untouched source
 * price next to it; the limit counts pieces; a box on the challan stays the same box on its
 * invoice; company isolation.
 */
import {
  salesInvoiceBillableSchema,
  type DeliveryChallan,
  type Item,
  type SalesOrder,
  type Uom,
} from '@erp/shared';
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
  DELIVERY_CHALLAN,
  edit,
  fetched,
  first,
  ledgerOf,
  posted,
  priced,
  quantity,
  removeSecondUnit,
  SALES_INVOICE,
  SALES_ORDER,
  setFactor,
  tryCreate,
  unitOf,
} from '../../documents/second-unit.test-support.js';
import {
  fieldsOf,
  seedStock,
  setUpSalesCompany,
  type SalesCompany,
} from '../sales-common/test-support.js';

describe.skipIf(testDatabaseUrl() === null)(
  'sales invoices in a second unit (needs the test database)',
  () => {
    let tdb: TestDatabase;
    let app: FastifyInstance;
    let a: SalesCompany;
    let b: SalesCompany;
    let box: Uom;
    let theirBox: Uom;
    /** 10.00 per piece, 1 BOX = 12 NOS. */
    let clip: Item;

    beforeAll(async () => {
      tdb = await acquireTestDatabase();
      app = await buildTestApp({ env: { RATE_LIMIT_MAX: '100000' }, deps: { db: tdb.handle } });
      a = await setUpSalesCompany(app, tdb.db, 'Invoice Boxes A');
      b = await setUpSalesCompany(app, tdb.db, 'Invoice Boxes B');
      box = await addUnit(a, 'BOX', 0);
      theirBox = await addUnit(b, 'BOX', 0);
      clip = await stocked('CLIP');
    }, DB_HOOK_TIMEOUT_MS);

    afterAll(async () => {
      await app.close();
      await tdb.release();
    });

    async function stocked(code: string): Promise<Item> {
      const item = await addBoxedItem(a, code, box);
      await seedStock(tdb.db, a, item.id, a.warehouse.id, '1000');
      return item;
    }

    const ordered = (line: object) =>
      posted(a, SALES_ORDER, {
        customerId: a.customerMh.id,
        documentDate: '2026-12-05',
        lines: [line],
      });

    /** A posted challan of one line, against the order's first line when given. */
    const delivered = (line: object, order?: SalesOrder) =>
      posted(a, DELIVERY_CHALLAN, {
        customerId: a.customerMh.id,
        documentDate: '2026-12-06',
        warehouseId: a.warehouse.id,
        salesOrderId: order?.id ?? null,
        lines: [{ ...line, salesOrderLineId: order ? first(order.lines).id : null }],
      });

    const invoice = (challan: DeliveryChallan, line: object) => ({
      customerId: a.customerMh.id,
      deliveryChallanIds: [challan.id],
      documentDate: '2026-12-07',
      lines: [{ ...line, deliveryChallanLineId: first(challan.lines).id }],
    });

    const billableUrl = (challan: DeliveryChallan) => `${SALES_INVOICE.url}/billable/${challan.id}`;
    const billable = async (challan: DeliveryChallan) =>
      first((await fetched(a, billableUrl(challan), salesInvoiceBillableSchema)).lines);

    it('2 BOX at 120 is 24 NOS and 240.00; a line without a unit is in pieces', async () => {
      const challan = await delivered(quantity(clip, '4', box));
      const boxed = await create(a, SALES_INVOICE, invoice(challan, priced(clip, '2', '120', box)));
      expect(boxed).toMatchObject({ taxableTotal: '240.00', grandTotal: '283.20' });
      expect(first(boxed.lines)).toMatchObject({
        qty: '24.000',
        enteredQty: '2.000',
        ...unitOf(box, '12.000'),
        rate: '120.00',
        taxableAmount: '240.00',
        cgstAmount: '21.60',
        sgstAmount: '21.60',
        lineTotal: '283.20',
      });
      const pieces = await create(a, SALES_INVOICE, invoice(challan, priced(clip, '24', '10')));
      expect(first(pieces.lines)).toMatchObject({
        qty: '24.000',
        enteredQty: '24.000',
        ...unitOf(clip.uom, '1.000'),
        taxableAmount: '240.00',
      });
      expect(await ledgerOf(tdb.db, boxed.id)).toEqual([]);
    });

    describe('billable lines', () => {
      it('order in boxes, challan in pieces: the rate per piece, the source per box', async () => {
        const order = await ordered(priced(clip, '2', '100', box));
        const challan = await delivered(quantity(clip, '15'), order);
        expect(await billable(challan)).toMatchObject({
          ...unitOf(clip.uom, '1.000'),
          deliveredQty: '15.000',
          invoicedQty: '0.000',
          billableQty: '15.000',
          // 100.00 / 12, rounded; the exact price stays in sourceRate.
          rate: '8.33',
          sourceRate: '100.00',
          sourceUomFactor: '12.000',
        });
      });

      it('order in pieces, challan in boxes: the rate per box, the source per piece', async () => {
        const order = await ordered(priced(clip, '24', '8.33'));
        const challan = await delivered(quantity(clip, '2', box), order);
        expect(await billable(challan)).toMatchObject({
          ...unitOf(box, '12.000'),
          deliveredQty: '24.000',
          billableQty: '24.000',
          rate: '99.96',
          sourceRate: '8.33',
          sourceUomFactor: '1.000',
        });
      });

      it('both in boxes: the price of the order, untouched', async () => {
        const order = await ordered(priced(clip, '2', '100', box));
        const challan = await delivered(quantity(clip, '2', box), order);
        expect(await billable(challan)).toMatchObject({
          ...unitOf(box, '12.000'),
          rate: '100.00',
          sourceRate: '100.00',
          sourceUomFactor: '12.000',
        });
      });

      it('no order: the sale price of the item, which is per piece', async () => {
        const challan = await delivered(quantity(clip, '2', box));
        expect(await billable(challan)).toMatchObject({
          ...unitOf(box, '12.000'),
          rate: '120.00',
          sourceRate: '10.00',
          sourceUomFactor: '1.000',
        });
      });
    });

    it('never more than delivered, counted in pieces whatever unit is billed', async () => {
      const challan = await delivered(quantity(clip, '2', box));
      const left = (pieces: number) => [
        {
          path: 'lines.0.qty',
          code: 'exceeds_billable',
          message: `Only ${String(pieces)} NOS of CLIP on ${challan.number ?? ''} is left to invoice.`,
        },
      ];
      for (const line of [priced(clip, '3', '120', box), priced(clip, '25', '10')]) {
        expect(fieldsOf(await tryCreate(a, SALES_INVOICE, invoice(challan, line)))).toEqual(
          left(24),
        );
      }
      await posted(a, SALES_INVOICE, invoice(challan, priced(clip, '17', '10')));
      expect(await billable(challan)).toMatchObject({
        invoicedQty: '17.000',
        billableQty: '7.000',
        ...unitOf(box, '12.000'),
      });
      const oneBox = invoice(challan, priced(clip, '1', '120', box));
      expect(fieldsOf(await tryCreate(a, SALES_INVOICE, oneBox))).toEqual(left(7));
      await posted(a, SALES_INVOICE, invoice(challan, priced(clip, '7', '10')));
      expect(await billable(challan)).toMatchObject({ billableQty: '0.000' });
    });

    it('box of 12 becomes 10, then goes: invoices of the old challan keep 12', async () => {
      const nut = await stocked('NUT');
      const challan = await delivered(quantity(nut, '3', box));
      const inPieces = await delivered(quantity(nut, '36'));
      const draft = await create(a, SALES_INVOICE, invoice(challan, priced(nut, '1', '120', box)));
      await setFactor(a, nut, '10');

      expect(await billable(challan)).toMatchObject({ rate: '120.00', uomFactor: '12.000' });
      const kept = await create(a, SALES_INVOICE, invoice(challan, priced(nut, '2', '120', box)));
      expect(first(kept.lines)).toMatchObject({ qty: '24.000', uomFactor: '12.000' });
      // Delivered in pieces: no box to keep, so a new line in boxes takes today's size.
      const fresh = await create(a, SALES_INVOICE, invoice(inPieces, priced(nut, '2', '100', box)));
      expect(first(fresh.lines)).toMatchObject({ qty: '20.000', uomFactor: '10.000' });

      await removeSecondUnit(a, nut);
      const edited = await edit(
        a,
        SALES_INVOICE,
        draft.id,
        invoice(challan, priced(nut, '3', '120', box)),
      );
      expect(first(edited.lines)).toMatchObject({ qty: '36.000', uomFactor: '12.000' });
      const refused = await tryCreate(
        a,
        SALES_INVOICE,
        invoice(inPieces, priced(nut, '1', '120', box)),
      );
      expect(fieldsOf(refused)).toEqual([
        expect.objectContaining({ path: 'lines.0.uomId', code: 'unit_not_of_item' }),
      ]);
    });

    it("refuses another item's unit, another company's unit, decimals and too much", async () => {
      const challan = await delivered(quantity(clip, '2', box));
      for (const [line, path, code] of [
        [priced(clip, '1', '10', a.steel.uom), 'lines.0.uomId', 'unit_not_of_item'],
        [priced(clip, '1', '10', theirBox), 'lines.0.uomId', 'unit_not_of_item'],
        [priced(clip, '1.5', '10', box), 'lines.0.qty', 'too_many_decimals'],
        [priced(clip, '999999999999', '1', box), 'lines.0.qty', 'quantity_too_large'],
      ] as const) {
        const response = await tryCreate(a, SALES_INVOICE, invoice(challan, line));
        expect(response.statusCode).toBe(400);
        expect(fieldsOf(response)).toEqual([expect.objectContaining({ path, code })]);
      }
    });

    it("another company can't see the invoice or bill the challan", async () => {
      const challan = await delivered(quantity(clip, '2', box));
      const body = invoice(challan, priced(clip, '1', '120', box));
      const saved = await create(a, SALES_INVOICE, body);
      for (const url of [`${SALES_INVOICE.url}/${saved.id}`, billableUrl(challan)]) {
        expect((await b.admin.browser.get(url)).statusCode).toBe(404);
      }
      const theirs = { ...body, customerId: b.customerMh.id };
      expect(fieldsOf(await tryCreate(b, SALES_INVOICE, theirs))).toEqual([
        expect.objectContaining({ path: 'lines.0.itemId', code: 'reference_not_found' }),
      ]);
      const ownItem = {
        ...theirs,
        lines: [{ ...first(body.lines), ...priced(b.bolt, '1', '120', b.bolt.uom) }],
      };
      expect(fieldsOf(await tryCreate(b, SALES_INVOICE, ownItem))).toEqual([
        expect.objectContaining({ path: 'deliveryChallanIds.0', code: 'reference_not_found' }),
      ]);
    });
  },
);
