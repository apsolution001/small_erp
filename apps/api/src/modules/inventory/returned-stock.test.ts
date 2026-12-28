/**
 * Returned material is gone (owner, 2026-12-28): what a purchase return sent back cannot be taken
 * out by any document, and an item or receipt with nothing left is not offered in the lists used to
 * choose one. Over the HTTP API only, with the owner's example: receive 100, return 40, 60 are left.
 *
 * The tests are ONE chain and run in order: when several fail, the FIRST failure is the cause.
 */
import {
  documentStatusSchema,
  goodsReceiptListResponseSchema,
  goodsReceiptReturnableSchema,
  goodsReceiptSchema,
  optionsResponseSchema,
} from '@erp/shared';
import { eq } from 'drizzle-orm';
import type { FastifyInstance } from 'fastify';
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import { z } from 'zod';
import { balanceDrift } from '../../core/stock/test-support.js';
import { buildTestApp } from '../../core/testing.js';
import { stockLedger } from '../../db/schema/index.js';
import {
  acquireTestDatabase,
  DB_HOOK_TIMEOUT_MS,
  testDatabaseUrl,
  type TestDatabase,
} from '../../db/testing/test-database.js';
import { PRODUCTION_URL } from '../production/daily-production/test-support.js';
import { stockFlowCompany, type Stock, type StockFlowCompany } from './stock-flow.test-support.js';
import { ADJUSTMENT_URL, errorOf, expectStatus, fieldsOf } from './test-support.js';

const RECEIPTS = '/api/purchase/receipts';
const RETURNS = '/api/purchase/returns';
const TRANSFERS = '/api/inventory/stock-transfers';
const CHALLANS = '/api/sales/delivery-challans';

const LEFT: Stock = { 'rm @ Main': '60.000' };

const documentSchema = z.object({
  id: z.uuid(),
  number: z.string().nullable(),
  status: documentStatusSchema,
});

describe.skipIf(testDatabaseUrl() === null)('returned stock (needs the test database)', () => {
  let tdb: TestDatabase;
  let app: FastifyInstance;
  let co: StockFlowCompany;
  let receipt: string;
  let receiptLine: string;
  let secondReturn: string;

  beforeAll(async () => {
    tdb = await acquireTestDatabase();
    app = await buildTestApp({ env: { RATE_LIMIT_MAX: '100000' }, deps: { db: tdb.handle } });
    co = await stockFlowCompany(app, tdb.db);
  }, DB_HOOK_TIMEOUT_MS);

  afterEach(async () => {
    expect(await balanceDrift(tdb.db, co.companyId)).toEqual([]);
  });

  afterAll(async () => {
    await app.close();
    await tdb.release();
  });

  async function createDraft(url: string, body: object) {
    const response = await co.browser.post(url, body);
    expectStatus(response, 201);
    return documentSchema.parse(response.json());
  }

  async function read(url: string, id: string) {
    return documentSchema.parse((await co.browser.get(`${url}/${id}`)).json());
  }

  async function act(url: string, id: string, action: 'post' | 'cancel') {
    const response = await co.browser.post(`${url}/${id}/${action}`);
    expectStatus(response, 200);
    return documentSchema.parse(response.json());
  }

  const returnBody = (qty: string) => ({
    goodsReceiptId: receipt,
    documentDate: '2026-12-03',
    lines: [{ goodsReceiptLineId: receiptLine, qty }],
  });

  const ledgerRows = () => tdb.db.$count(stockLedger, eq(stockLedger.companyId, co.companyId));

  /** Is the raw material offered by the item list for taking stock out? */
  async function offered(query = ''): Promise<boolean> {
    const response = await co.browser.get(`/api/masters/items/options?inStock=true${query}`);
    expectStatus(response, 200);
    return optionsResponseSchema.parse(response.json()).items.some((item) => item.id === co.rm);
  }

  async function returnableReceipts(): Promise<string[]> {
    const response = await co.browser.get(`${RECEIPTS}?returnable=true`);
    expectStatus(response, 200);
    return goodsReceiptListResponseSchema.parse(response.json()).items.map((row) => row.id);
  }

  async function returnableQtys(): Promise<string[]> {
    const response = await co.browser.get(`${RECEIPTS}/${receipt}/returnable`);
    expectStatus(response, 200);
    return goodsReceiptReturnableSchema
      .parse(response.json())
      .lines.map((line) => line.returnableQty);
  }

  it('receive 100, return 40: 60 are on hand and 60 can still be returned', async () => {
    receipt = (
      await createDraft(RECEIPTS, {
        supplierId: co.supplierId,
        documentDate: '2026-12-02',
        warehouseId: co.main,
        lines: [{ itemId: co.rm, qty: '100' }],
      })
    ).id;
    expect(await offered()).toBe(false);
    await act(RECEIPTS, receipt, 'post');
    expect(await co.onHand()).toEqual({ 'rm @ Main': '100.000' });
    const saved = goodsReceiptSchema.parse((await co.browser.get(`${RECEIPTS}/${receipt}`)).json());
    receiptLine = saved.lines[0]?.id ?? '';

    const back = await createDraft(RETURNS, returnBody('40'));
    await act(RETURNS, back.id, 'post');
    expect(await co.movementsOf(back.id)).toEqual(['-40.000 rm @ Main']);
    expect(await co.onHand()).toEqual(LEFT);
    expect(await offered()).toBe(true);
    expect(await returnableReceipts()).toEqual([receipt]);
    expect(await returnableQtys()).toEqual(['60.000']);
  });

  /** Every document that takes the raw material out of Main, for any quantity. */
  const takers: {
    name: string;
    url: string;
    body: (qty: string) => object;
    after: Stock;
  }[] = [
    {
      name: 'delivery challan',
      url: CHALLANS,
      body: (qty) => ({
        customerId: co.customerId,
        documentDate: '2026-12-04',
        warehouseId: co.main,
        lines: [{ itemId: co.rm, qty }],
      }),
      after: {},
    },
    {
      name: 'stock transfer',
      url: TRANSFERS,
      body: (qty) => ({
        documentDate: '2026-12-04',
        fromWarehouseId: co.main,
        toWarehouseId: co.yard,
        lines: [{ itemId: co.rm, qty }],
      }),
      after: { 'rm @ Yard': '60.000' },
    },
    {
      name: 'production raw material',
      url: PRODUCTION_URL,
      body: (qty) => ({
        documentDate: '2026-12-04',
        rmLines: [{ itemId: co.rm, warehouseId: co.main, qty }],
        fgLines: [{ itemId: co.fg, warehouseId: co.yard, qty: '10' }],
        scrapLines: [],
      }),
      after: { 'fg @ Yard': '10.000' },
    },
    {
      name: 'stock adjustment OUT',
      url: ADJUSTMENT_URL,
      body: (qty) => ({
        documentDate: '2026-12-04',
        warehouseId: co.main,
        reason: 'DAMAGE',
        lines: [{ itemId: co.rm, qty, direction: 'OUT' }],
      }),
      after: {},
    },
  ];

  it.each(takers)('$name: 61 is refused, nothing written; 60 is accepted', async (taker) => {
    const tooMuch = await createDraft(taker.url, taker.body('61'));
    const rowsBefore = await ledgerRows();
    const refused = await co.browser.post(`${taker.url}/${tooMuch.id}/post`);
    expect(refused.statusCode).toBe(422);
    expect(errorOf(refused)).toMatchObject({
      code: 'insufficient_stock',
      details: { shortages: [{ available: '60.000', requested: '61.000' }] },
    });
    expect(await ledgerRows()).toBe(rowsBefore);
    expect(await co.movementsOf(tooMuch.id)).toEqual([]);
    expect(await co.onHand()).toEqual(LEFT);
    expect(await read(taker.url, tooMuch.id)).toMatchObject({ status: 'DRAFT', number: null });

    const all = await createDraft(taker.url, taker.body('60'));
    const posted = await act(taker.url, all.id, 'post');
    expect(posted.status).toBe('POSTED');
    // The first number of its type and month: the refused post used none.
    expect(posted.number).toMatch(/-1226-0000$/);
    expect(await co.onHand()).toEqual(taker.after);
    expect(await offered(`&warehouseId=${co.main}`)).toBe(false);

    expect((await act(taker.url, all.id, 'cancel')).status).toBe('CANCELLED');
    expect(await co.onHand()).toEqual(LEFT);
    expect(await offered(`&warehouseId=${co.main}`)).toBe(true);
  });

  it('no more than the 60 left can be returned', async () => {
    const refused = await co.browser.post(RETURNS, returnBody('60.001'));
    expect(refused.statusCode).toBe(400);
    expect(fieldsOf(refused).map((field) => field.path)).toEqual(['lines.0.qty']);
    expect(await co.onHand()).toEqual(LEFT);
  });

  it('everything returned: the item and the receipt are no longer offered', async () => {
    secondReturn = (await createDraft(RETURNS, returnBody('60'))).id;
    // A draft returns nothing yet.
    expect(await offered()).toBe(true);
    expect(await returnableReceipts()).toEqual([receipt]);

    await act(RETURNS, secondReturn, 'post');
    expect(await co.onHand()).toEqual({});
    expect(await offered()).toBe(false);
    expect(await offered(`&warehouseId=${co.main}`)).toBe(false);
    expect(await returnableReceipts()).toEqual([]);
    expect(await returnableQtys()).toEqual([]);
  });

  it.each(takers)('$name: not even 0.001 of the returned material can be taken', async (taker) => {
    const draft = await createDraft(taker.url, taker.body('0.001'));
    const refused = await co.browser.post(`${taker.url}/${draft.id}/post`);
    expect(refused.statusCode).toBe(422);
    expect(errorOf(refused).code).toBe('insufficient_stock');
    expect(await co.movementsOf(draft.id)).toEqual([]);
    expect(await co.onHand()).toEqual({});
  });

  it('that return cancelled: the item and the receipt are offered again', async () => {
    await act(RETURNS, secondReturn, 'cancel');
    expect(await co.movementsOf(secondReturn)).toEqual(['+60.000 rm @ Main', '-60.000 rm @ Main']);
    expect(await co.onHand()).toEqual(LEFT);
    expect(await offered()).toBe(true);
    expect(await offered(`&warehouseId=${co.main}`)).toBe(true);
    expect(await returnableReceipts()).toEqual([receipt]);
    expect(await returnableQtys()).toEqual(['60.000']);
  });
});
