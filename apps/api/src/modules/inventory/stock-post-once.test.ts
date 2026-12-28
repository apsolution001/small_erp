/**
 * Stock safety of the documents over the HTTP API:
 * - the SAME draft posted several times at once moves its stock once;
 * - two drafts for the last stock posted at once: one wins, stock never goes below zero;
 * - another company can't read, post or cancel a POSTED document, and its stock stays.
 */
import { deliveryChallanSchema, documentStatusSchema } from '@erp/shared';
import type { FastifyInstance } from 'fastify';
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import { z } from 'zod';
import { balanceDrift } from '../../core/stock/test-support.js';
import { buildTestApp } from '../../core/testing.js';
import {
  acquireTestDatabase,
  DB_HOOK_TIMEOUT_MS,
  testDatabaseUrl,
  type TestDatabase,
} from '../../db/testing/test-database.js';
import { PRODUCTION_URL } from '../production/daily-production/test-support.js';
import { signUpAdmin, type SignedInUser } from '../settings/users/test-support.js';
import { stockFlowCompany, type StockFlowCompany } from './stock-flow.test-support.js';
import { ADJUSTMENT_URL, errorOf, expectStatus, OPENING_STOCK_URL } from './test-support.js';

const RECEIPTS = '/api/purchase/receipts';
const CHALLANS = '/api/sales/delivery-challans';
const SALES_RETURNS = '/api/sales/returns';

const documentSchema = z.object({
  id: z.uuid(),
  number: z.string().nullable(),
  status: documentStatusSchema,
});

describe.skipIf(testDatabaseUrl() === null)('stock moves once (needs the test database)', () => {
  let tdb: TestDatabase;
  let app: FastifyInstance;
  let co: StockFlowCompany;
  let stranger: SignedInUser;

  beforeAll(async () => {
    tdb = await acquireTestDatabase();
    app = await buildTestApp({ env: { RATE_LIMIT_MAX: '100000' }, deps: { db: tdb.handle } });
    co = await stockFlowCompany(app, tdb.db);
    stranger = await signUpAdmin(app, 'Stranger Co');
  }, DB_HOOK_TIMEOUT_MS);

  afterEach(async () => {
    expect(await balanceDrift(tdb.db, co.companyId)).toEqual([]);
  });

  afterAll(async () => {
    await app.close();
    await tdb.release();
  });

  async function createDraft(url: string, body: object): Promise<string> {
    const response = await co.browser.post(url, body);
    expectStatus(response, 201);
    return documentSchema.parse(response.json()).id;
  }
  const read = async (url: string, id: string) =>
    documentSchema.parse((await co.browser.get(`${url}/${id}`)).json());
  const act = async (url: string, id: string, action: 'post' | 'cancel') => {
    expectStatus(await co.browser.post(`${url}/${id}/${action}`), 200);
  };

  /** Four posts of one draft at the same moment: one succeeds, the others find it posted. */
  async function postAtOnce(url: string, id: string): Promise<void> {
    const answers = await Promise.all([1, 2, 3, 4].map(() => co.browser.post(`${url}/${id}/post`)));
    expect(answers.map((answer) => answer.statusCode).sort()).toEqual([200, 409, 409, 409]);
    expect((await read(url, id)).status).toBe('POSTED');
  }

  const openingBody = (itemId: string, qty: string) => ({
    documentDate: '2026-12-01',
    warehouseId: co.main,
    lines: [{ itemId, qty }],
  });
  const receiptBody = (qty: string) => ({
    supplierId: co.supplierId,
    documentDate: '2026-12-02',
    warehouseId: co.main,
    lines: [{ itemId: co.rm, qty }],
  });
  const challanBody = (qty: string) => ({
    customerId: co.customerId,
    documentDate: '2026-12-03',
    warehouseId: co.main,
    lines: [{ itemId: co.fg, qty }],
  });
  const adjustmentBody = (qty: string, direction: 'IN' | 'OUT' = 'OUT') => ({
    documentDate: '2026-12-04',
    warehouseId: co.main,
    reason: 'COUNT_DIFFERENCE',
    lines: [{ itemId: co.rm, qty, direction }],
  });
  const productionBody = (qty: string) => ({
    documentDate: '2026-12-05',
    rmLines: [{ itemId: co.rm, warehouseId: co.main, qty }],
    fgLines: [{ itemId: co.fg, warehouseId: co.yard, qty: '7' }],
    scrapLines: [{ itemId: co.scrap, warehouseId: co.yard, qty: '1' }],
  });

  describe('the same draft posted at once', () => {
    it('opening stock adds once: fg 0 → 10', async () => {
      const id = await createDraft(OPENING_STOCK_URL, openingBody(co.fg, '10'));
      await postAtOnce(OPENING_STOCK_URL, id);
      expect(await co.movementsOf(id)).toEqual(['+10.000 fg @ Main']);
      expect(await co.onHand()).toEqual({ 'fg @ Main': '10.000' });
    });

    it('goods receipt adds once: rm 0 → 50.5', async () => {
      const id = await createDraft(RECEIPTS, receiptBody('50.5'));
      await postAtOnce(RECEIPTS, id);
      expect(await co.movementsOf(id)).toEqual(['+50.500 rm @ Main']);
      expect(await co.onHand()).toEqual({ 'rm @ Main': '50.500', 'fg @ Main': '10.000' });
    });

    it('sales return adds once: fg 4 → 7, and only 3 count as returned', async () => {
      const challan = await createDraft(CHALLANS, challanBody('6'));
      await act(CHALLANS, challan, 'post');
      expect(await co.onHand()).toMatchObject({ 'fg @ Main': '4.000' });
      const load = async () =>
        deliveryChallanSchema.parse((await co.browser.get(`${CHALLANS}/${challan}`)).json());
      const id = await createDraft(SALES_RETURNS, {
        deliveryChallanId: challan,
        documentDate: '2026-12-06',
        lines: [{ deliveryChallanLineId: (await load()).lines[0]?.id, qty: '3' }],
      });
      await postAtOnce(SALES_RETURNS, id);
      expect(await co.movementsOf(id)).toEqual(['+3.000 fg @ Main']);
      expect(await co.onHand()).toEqual({ 'rm @ Main': '50.500', 'fg @ Main': '7.000' });
      expect((await load()).lines[0]?.returnedQty).toBe('3.000');
    });
  });

  describe('two drafts for the last stock posted at once', () => {
    // Before each: 50.5 rm and 7 fg in Main. Each draft alone fits, both together do not.
    const cases = [
      {
        name: 'delivery challan',
        url: CHALLANS,
        body: () => challanBody('5'),
        moved: ['-5.000 fg @ Main'],
        after: { 'rm @ Main': '50.500', 'fg @ Main': '2.000' },
      },
      {
        name: 'stock adjustment OUT',
        url: ADJUSTMENT_URL,
        body: () => adjustmentBody('50.5'),
        moved: ['-50.500 rm @ Main'],
        after: { 'fg @ Main': '7.000' },
      },
      {
        name: 'daily production',
        url: PRODUCTION_URL,
        body: () => productionBody('30'),
        moved: ['+1.000 scrap @ Yard', '+7.000 fg @ Yard', '-30.000 rm @ Main'],
        after: {
          'rm @ Main': '20.500',
          'fg @ Main': '7.000',
          'fg @ Yard': '7.000',
          'scrap @ Yard': '1.000',
        },
      },
    ];

    it.each(cases)('$name: exactly one wins', async ({ url, body, moved, after }) => {
      const before = await co.onHand();
      expect(before).toEqual({ 'rm @ Main': '50.500', 'fg @ Main': '7.000' });
      const ids = [await createDraft(url, body()), await createDraft(url, body())];
      const answers = await Promise.all(ids.map((id) => co.browser.post(`${url}/${id}/post`)));
      expect(answers.map((answer) => answer.statusCode).sort()).toEqual([200, 422]);
      const lost = answers.findIndex((answer) => answer.statusCode === 422);
      const loser = ids[lost] ?? '';
      const winner = ids[1 - lost] ?? '';
      const refused = answers[lost];
      expect(refused && errorOf(refused).code).toBe('insufficient_stock');
      expect(await read(url, loser)).toMatchObject({ status: 'DRAFT', number: null });
      expect(await co.movementsOf(loser)).toEqual([]);
      expect(await co.movementsOf(winner)).toEqual(moved);
      expect(await co.onHand()).toEqual(after);
      await act(url, winner, 'cancel');
      expect(await co.onHand()).toEqual(before);
    });
  });

  describe('another company and a POSTED document', () => {
    const cases = [
      {
        name: 'opening stock',
        url: OPENING_STOCK_URL,
        body: () => openingBody(co.scrap, '9'),
        moved: ['+9.000 scrap @ Main'],
      },
      {
        name: 'goods receipt',
        url: RECEIPTS,
        body: () => receiptBody('2'),
        moved: ['+2.000 rm @ Main'],
      },
      {
        name: 'delivery challan',
        url: CHALLANS,
        body: () => challanBody('1'),
        moved: ['-1.000 fg @ Main'],
      },
      {
        name: 'stock adjustment IN',
        url: ADJUSTMENT_URL,
        body: () => adjustmentBody('3', 'IN'),
        moved: ['+3.000 rm @ Main'],
      },
      {
        name: 'daily production',
        url: PRODUCTION_URL,
        body: () => productionBody('4'),
        moved: ['+1.000 scrap @ Yard', '+7.000 fg @ Yard', '-4.000 rm @ Main'],
      },
    ];

    it.each(cases)('$name: read, post and cancel are 404, stock stays', async (item) => {
      const id = await createDraft(item.url, item.body());
      await act(item.url, id, 'post');
      const stock = await co.onHand();
      const document = await read(item.url, id);

      for (const response of [
        await stranger.browser.get(`${item.url}/${id}`),
        await stranger.browser.post(`${item.url}/${id}/post`),
        await stranger.browser.post(`${item.url}/${id}/cancel`),
      ]) {
        expect(response.statusCode).toBe(404);
      }
      expect(await read(item.url, id)).toEqual(document);
      expect(document.status).toBe('POSTED');
      expect(await co.movementsOf(id)).toEqual(item.moved);
      expect(await co.onHand()).toEqual(stock);
    });
  });
});
