/**
 * Stock flow: the SAME three items (raw material, finished good, scrap) and two warehouses go
 * through every stock document in one company, over the HTTP API only. After every step the whole
 * Stock on Hand report is compared with hand-worked quantities, so a document that moves the wrong
 * quantity, item or warehouse (or one it should not touch) fails at its own step.
 *
 * The tests are ONE chain and run in order: when several fail, the FIRST failure is the cause.
 * Rules of a single document (limits, permissions, isolation) are in that document's own tests.
 *
 *   step                     | rm Main | fg Main | fg Yard | scrap Main | scrap Yard
 *   opening stock            | 100     | 10      |         |            |
 *   goods receipt      +50.5 | 150.5   | 10      |         |            |
 *   purchase return   -10.25 | 140.25  | 10      |         |            |
 *   production  rm -40.125   | 100.125 | 10      | 20      |            | 1.5
 *   transfer Yard > Main     | 100.125 | 25      | 5       | 0.5        | 1
 *   delivery challan     -12 | 100.125 | 13      | 5       | 0.5        | 1
 *   sales return          +3 | 100.125 | 16      | 5       | 0.5        | 1
 *   adjustment IN       +2.5 | 102.625 | 16      | 5       | 0.5        | 1
 *   adjustment OUT    -1.125 | 101.5   | 16      | 5       | 0.5        | 1
 */
import { deliveryChallanSchema, documentStatusSchema, goodsReceiptSchema } from '@erp/shared';
import { eq, sql } from 'drizzle-orm';
import type { FastifyInstance } from 'fastify';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { z } from 'zod';
import { balanceDrift } from '../../core/stock/test-support.js';
import { buildTestApp } from '../../core/testing.js';
import { stockBalances, stockLedger } from '../../db/schema/index.js';
import {
  acquireTestDatabase,
  DB_HOOK_TIMEOUT_MS,
  testDatabaseUrl,
  type TestDatabase,
} from '../../db/testing/test-database.js';
import { PRODUCTION_URL } from '../production/daily-production/test-support.js';
import { stockFlowCompany, type Stock, type StockFlowCompany } from './stock-flow.test-support.js';
import { ADJUSTMENT_URL, errorOf, expectStatus, OPENING_STOCK_URL } from './test-support.js';

const RECEIPTS = '/api/purchase/receipts';
const PURCHASE_RETURNS = '/api/purchase/returns';
const BILLS = '/api/purchase/bills';
const TRANSFERS = '/api/inventory/stock-transfers';
const CHALLANS = '/api/sales/delivery-challans';
const INVOICES = '/api/sales/invoices';
const SALES_RETURNS = '/api/sales/returns';

const EMPTY: Stock = {};
const AFTER_OPENING: Stock = { 'rm @ Main': '100.000', 'fg @ Main': '10.000' };
const AFTER_RECEIPT: Stock = { 'rm @ Main': '150.500', 'fg @ Main': '10.000' };
const AFTER_PURCHASE_RETURN: Stock = { 'rm @ Main': '140.250', 'fg @ Main': '10.000' };
const AFTER_PRODUCTION: Stock = {
  'rm @ Main': '100.125',
  'fg @ Main': '10.000',
  'fg @ Yard': '20.000',
  'scrap @ Yard': '1.500',
};
const AFTER_TRANSFER: Stock = {
  'rm @ Main': '100.125',
  'fg @ Main': '25.000',
  'fg @ Yard': '5.000',
  'scrap @ Main': '0.500',
  'scrap @ Yard': '1.000',
};
const AFTER_CHALLAN: Stock = { ...AFTER_TRANSFER, 'fg @ Main': '13.000' };
const AFTER_SALES_RETURN: Stock = { ...AFTER_TRANSFER, 'fg @ Main': '16.000' };
const AFTER_ADJUSTMENT_IN: Stock = { ...AFTER_SALES_RETURN, 'rm @ Main': '102.625' };
const AFTER_ADJUSTMENT_OUT: Stock = { ...AFTER_SALES_RETURN, 'rm @ Main': '101.500' };

const documentSchema = z.object({
  id: z.uuid(),
  number: z.string().nullable(),
  status: documentStatusSchema,
});

describe.skipIf(testDatabaseUrl() === null)('stock flow (needs the test database)', () => {
  let tdb: TestDatabase;
  let app: FastifyInstance;
  let co: StockFlowCompany;

  // Ids of the posted documents, for the later steps and the cancels.
  let opening: string;
  let receipt: string;
  let receiptLine: string;
  let bill: string;
  let purchaseReturn: string;
  let production: string;
  let transfer: string;
  let challan: string;
  let challanLine: string;
  let invoice: string;
  let salesReturn: string;
  let adjustmentIn: string;
  let adjustmentOut: string;

  /** Number of each posted document (from its post response), by document id. */
  const numbers = new Map<string, string>();

  beforeAll(async () => {
    tdb = await acquireTestDatabase();
    app = await buildTestApp({ env: { RATE_LIMIT_MAX: '100000' }, deps: { db: tdb.handle } });
    co = await stockFlowCompany(app, tdb.db);
  }, DB_HOOK_TIMEOUT_MS);

  afterAll(async () => {
    await app.close();
    await tdb.release();
  });

  /** Stock on hand is exactly `stock`, and the balance table still equals the ledger. */
  async function expectStock(stock: Stock, when: string): Promise<void> {
    expect(await co.onHand(), when).toEqual(stock);
    expect(await balanceDrift(tdb.db, co.companyId), when).toEqual([]);
  }

  /** Saves a draft (`before` must not change), then posts it (stock becomes `after`). */
  async function saveAndPost(
    url: string,
    body: object,
    expected: { before: Stock; after: Stock; movements: string[] },
  ): Promise<string> {
    const saved = await co.browser.post(url, body);
    expectStatus(saved, 201);
    const draft = documentSchema.parse(saved.json());
    expect(draft).toMatchObject({ status: 'DRAFT', number: null });
    await expectStock(expected.before, `${url}: draft saved`);
    expect(await co.movementsOf(draft.id)).toEqual([]);

    const posted = await co.browser.post(`${url}/${draft.id}/post`);
    expectStatus(posted, 200);
    const document = documentSchema.parse(posted.json());
    expect(document).toMatchObject({ status: 'POSTED', number: expect.any(String) as string });
    numbers.set(draft.id, document.number ?? '');
    await expectStock(expected.after, `${url}: posted`);
    expect(await co.movementsOf(draft.id)).toEqual([...expected.movements].sort());
    return draft.id;
  }

  async function cancel(url: string, id: string, after: Stock): Promise<void> {
    const response = await co.browser.post(`${url}/${id}/cancel`);
    expectStatus(response, 200);
    expect(documentSchema.parse(response.json()).status).toBe('CANCELLED');
    await expectStock(after, `${url}: cancelled`);
  }

  /**
   * Rows the Stock Ledger report must show per document, for all 8 document types. Each cancel
   * writes the document's rows once more (`times` = 2), under the same number.
   */
  function expectedLedgerRows(times: 1 | 2): Record<string, number> {
    const numberOf = (id: string) => numbers.get(id) ?? 'NOT POSTED';
    return {
      [`openingStock ${numberOf(opening)}`]: 2 * times,
      [`goodsReceipt ${numberOf(receipt)}`]: 1 * times,
      [`purchaseReturn ${numberOf(purchaseReturn)}`]: 1 * times,
      [`dailyProduction ${numberOf(production)}`]: 3 * times,
      [`stockTransfer ${numberOf(transfer)}`]: 4 * times,
      [`deliveryChallan ${numberOf(challan)}`]: 1 * times,
      [`salesReturn ${numberOf(salesReturn)}`]: 1 * times,
      [`stockAdjustment ${numberOf(adjustmentIn)}`]: 1 * times,
      [`stockAdjustment ${numberOf(adjustmentOut)}`]: 1 * times,
    };
  }

  describe('every document in order', () => {
    it('opening stock adds: rm 0 → 100, fg 0 → 10', async () => {
      await expectStock(EMPTY, 'before the first document');
      opening = await saveAndPost(
        OPENING_STOCK_URL,
        {
          documentDate: '2026-12-01',
          warehouseId: co.main,
          lines: [
            { itemId: co.rm, qty: '100' },
            { itemId: co.fg, qty: '10' },
          ],
        },
        {
          before: EMPTY,
          after: AFTER_OPENING,
          movements: ['+100.000 rm @ Main', '+10.000 fg @ Main'],
        },
      );
    });

    it('goods receipt adds: rm 100 → 150.5', async () => {
      receipt = await saveAndPost(
        RECEIPTS,
        {
          supplierId: co.supplierId,
          documentDate: '2026-12-02',
          warehouseId: co.main,
          lines: [{ itemId: co.rm, qty: '50.5' }],
        },
        { before: AFTER_OPENING, after: AFTER_RECEIPT, movements: ['+50.500 rm @ Main'] },
      );
      const saved = goodsReceiptSchema.parse(
        (await co.browser.get(`${RECEIPTS}/${receipt}`)).json(),
      );
      receiptLine = saved.lines[0]?.id ?? '';
    });

    it('purchase bill changes nothing', async () => {
      bill = await saveAndPost(
        BILLS,
        {
          supplierId: co.supplierId,
          goodsReceiptIds: [receipt],
          supplierBillNo: 'FLOW-1',
          supplierBillDate: '2026-12-03',
          documentDate: '2026-12-03',
          lines: [
            {
              itemId: co.rm,
              qty: '50.5',
              rate: '10',
              gstRate: 18,
              goodsReceiptLineId: receiptLine,
            },
          ],
        },
        { before: AFTER_RECEIPT, after: AFTER_RECEIPT, movements: [] },
      );
    });

    it('purchase return removes: rm 150.5 → 140.25', async () => {
      purchaseReturn = await saveAndPost(
        PURCHASE_RETURNS,
        {
          goodsReceiptId: receipt,
          documentDate: '2026-12-04',
          lines: [{ goodsReceiptLineId: receiptLine, qty: '10.25' }],
        },
        { before: AFTER_RECEIPT, after: AFTER_PURCHASE_RETURN, movements: ['-10.250 rm @ Main'] },
      );
    });

    it('daily production uses rm (140.25 → 100.125) and adds fg (+20) and scrap (+1.5) in Yard', async () => {
      production = await saveAndPost(
        PRODUCTION_URL,
        {
          documentDate: '2026-12-05',
          rmLines: [{ itemId: co.rm, warehouseId: co.main, qty: '40.125' }],
          fgLines: [{ itemId: co.fg, warehouseId: co.yard, qty: '20' }],
          scrapLines: [{ itemId: co.scrap, warehouseId: co.yard, qty: '1.5' }],
        },
        {
          before: AFTER_PURCHASE_RETURN,
          after: AFTER_PRODUCTION,
          movements: ['-40.125 rm @ Main', '+20.000 fg @ Yard', '+1.500 scrap @ Yard'],
        },
      );
    });

    it('stock transfer moves Yard → Main: fg 15 and scrap 0.5, out of one and into the other', async () => {
      transfer = await saveAndPost(
        TRANSFERS,
        {
          documentDate: '2026-12-06',
          fromWarehouseId: co.yard,
          toWarehouseId: co.main,
          lines: [
            { itemId: co.fg, qty: '15' },
            { itemId: co.scrap, qty: '0.5' },
          ],
        },
        {
          before: AFTER_PRODUCTION,
          after: AFTER_TRANSFER,
          movements: [
            '-15.000 fg @ Yard',
            '+15.000 fg @ Main',
            '-0.500 scrap @ Yard',
            '+0.500 scrap @ Main',
          ],
        },
      );
    });

    it('delivery challan removes: fg 25 → 13', async () => {
      challan = await saveAndPost(
        CHALLANS,
        {
          customerId: co.customerId,
          documentDate: '2026-12-07',
          warehouseId: co.main,
          lines: [{ itemId: co.fg, qty: '12' }],
        },
        { before: AFTER_TRANSFER, after: AFTER_CHALLAN, movements: ['-12.000 fg @ Main'] },
      );
      const saved = deliveryChallanSchema.parse(
        (await co.browser.get(`${CHALLANS}/${challan}`)).json(),
      );
      challanLine = saved.lines[0]?.id ?? '';
    });

    it('sales invoice changes nothing', async () => {
      invoice = await saveAndPost(
        INVOICES,
        {
          customerId: co.customerId,
          deliveryChallanIds: [challan],
          documentDate: '2026-12-08',
          lines: [
            {
              itemId: co.fg,
              qty: '12',
              rate: '150',
              gstRate: 18,
              deliveryChallanLineId: challanLine,
            },
          ],
        },
        { before: AFTER_CHALLAN, after: AFTER_CHALLAN, movements: [] },
      );
    });

    it('sales return adds: fg 13 → 16', async () => {
      salesReturn = await saveAndPost(
        SALES_RETURNS,
        {
          deliveryChallanId: challan,
          documentDate: '2026-12-09',
          lines: [{ deliveryChallanLineId: challanLine, qty: '3' }],
        },
        { before: AFTER_CHALLAN, after: AFTER_SALES_RETURN, movements: ['+3.000 fg @ Main'] },
      );
    });

    it('stock adjustment IN adds: rm 100.125 → 102.625', async () => {
      adjustmentIn = await saveAndPost(
        ADJUSTMENT_URL,
        {
          documentDate: '2026-12-10',
          warehouseId: co.main,
          reason: 'COUNT_DIFFERENCE',
          lines: [{ itemId: co.rm, qty: '2.5', direction: 'IN' }],
        },
        {
          before: AFTER_SALES_RETURN,
          after: AFTER_ADJUSTMENT_IN,
          movements: ['+2.500 rm @ Main'],
        },
      );
    });

    it('stock adjustment OUT removes: rm 102.625 → 101.5', async () => {
      adjustmentOut = await saveAndPost(
        ADJUSTMENT_URL,
        {
          documentDate: '2026-12-11',
          warehouseId: co.main,
          reason: 'DAMAGE',
          lines: [{ itemId: co.rm, qty: '1.125', direction: 'OUT' }],
        },
        {
          before: AFTER_ADJUSTMENT_IN,
          after: AFTER_ADJUSTMENT_OUT,
          movements: ['-1.125 rm @ Main'],
        },
      );
    });
  });

  it('the stock ledger report shows the document number on every row, for all 8 types', async () => {
    expect(await co.ledgerRowsByDocument()).toEqual(expectedLedgerRows(1));
  });

  it('refuses a delivery above the available stock and writes nothing', async () => {
    const ledgerRows = () => tdb.db.$count(stockLedger, eq(stockLedger.companyId, co.companyId));
    // Main holds 16; the 5 in Yard must not count.
    const saved = await co.browser.post(CHALLANS, {
      customerId: co.customerId,
      documentDate: '2026-12-12',
      warehouseId: co.main,
      lines: [{ itemId: co.fg, qty: '16.001' }],
    });
    expectStatus(saved, 201);
    const { id } = documentSchema.parse(saved.json());
    const rowsBefore = await ledgerRows();

    const refused = await co.browser.post(`${CHALLANS}/${id}/post`);
    expect(refused.statusCode).toBe(422);
    expect(errorOf(refused)).toMatchObject({
      code: 'insufficient_stock',
      details: { shortages: [{ available: '16.000', requested: '16.001' }] },
    });

    expect(await ledgerRows()).toBe(rowsBefore);
    expect(await co.movementsOf(id)).toEqual([]);
    await expectStock(AFTER_ADJUSTMENT_OUT, 'delivery refused');
    const after = await co.browser.get(`${CHALLANS}/${id}`);
    expect(documentSchema.parse(after.json())).toMatchObject({ status: 'DRAFT', number: null });
  });

  it('cancelling in reverse order steps stock back exactly, down to zero', async () => {
    await cancel(ADJUSTMENT_URL, adjustmentOut, AFTER_ADJUSTMENT_IN);
    await cancel(ADJUSTMENT_URL, adjustmentIn, AFTER_SALES_RETURN);
    await cancel(SALES_RETURNS, salesReturn, AFTER_CHALLAN);
    await cancel(INVOICES, invoice, AFTER_CHALLAN);
    await cancel(CHALLANS, challan, AFTER_TRANSFER);
    await cancel(TRANSFERS, transfer, AFTER_PRODUCTION);
    await cancel(PRODUCTION_URL, production, AFTER_PURCHASE_RETURN);
    await cancel(PURCHASE_RETURNS, purchaseReturn, AFTER_RECEIPT);
    await cancel(BILLS, bill, AFTER_RECEIPT);
    await cancel(RECEIPTS, receipt, AFTER_OPENING);
    await cancel(OPENING_STOCK_URL, opening, EMPTY);
  });

  it('the reversal rows of every cancelled document carry its number too', async () => {
    expect(await co.ledgerRowsByDocument()).toEqual(expectedLedgerRows(2));
  });

  it('ledger sum equals the balance for every item + warehouse, and both are zero', async () => {
    const ledger = await tdb.db
      .select({
        itemId: stockLedger.itemId,
        warehouseId: stockLedger.warehouseId,
        qtyIn: sql<string>`sum(${stockLedger.qtyIn})::text`,
        qtyOut: sql<string>`sum(${stockLedger.qtyOut})::text`,
      })
      .from(stockLedger)
      .where(eq(stockLedger.companyId, co.companyId))
      .groupBy(stockLedger.itemId, stockLedger.warehouseId);
    // Everything that ever moved, worked out by hand; a cancel moves the same quantity back, so
    // in = out = all quantities of the place added up.
    // rm Main: 100 + 50.5 + 10.25 + 40.125 + 2.5 + 1.125 = 204.5; fg Main: 10 + 15 + 12 + 3 = 40;
    // fg Yard: 20 + 15 = 35; scrap Yard: 1.5 + 0.5 = 2.
    expect(
      Object.fromEntries(
        ledger.map((row) => [
          co.placeOf(row.itemId, row.warehouseId),
          { in: row.qtyIn, out: row.qtyOut },
        ]),
      ),
    ).toEqual({
      'rm @ Main': { in: '204.500', out: '204.500' },
      'fg @ Main': { in: '40.000', out: '40.000' },
      'fg @ Yard': { in: '35.000', out: '35.000' },
      'scrap @ Main': { in: '0.500', out: '0.500' },
      'scrap @ Yard': { in: '2.000', out: '2.000' },
    });

    const balances = await tdb.db
      .select()
      .from(stockBalances)
      .where(eq(stockBalances.companyId, co.companyId));
    expect(
      Object.fromEntries(balances.map((row) => [co.placeOf(row.itemId, row.warehouseId), row.qty])),
    ).toEqual({
      'rm @ Main': '0.000',
      'fg @ Main': '0.000',
      'fg @ Yard': '0.000',
      'scrap @ Main': '0.000',
      'scrap @ Yard': '0.000',
    });
    expect(await balanceDrift(tdb.db, co.companyId)).toEqual([]);
  });
});
