/**
 * No future date on a stock posting (2026-12-28), for every document that moves stock: a draft may
 * carry one, Post refuses it (field `documentDate`, code `future_date`) and leaves nothing behind,
 * and it can be posted from midnight in India on that day. Cancelling never looks at the date. Also
 * the two documents a company can post by saving, and the opening stock import.
 *
 * Only `Date` is faked: the database driver needs the real timers.
 */
import { customerSchema, DEFAULT_PURCHASE_POSTING, supplierSchema } from '@erp/shared';
import { eq } from 'drizzle-orm';
import type { FastifyInstance } from 'fastify';
import { randomUUID } from 'node:crypto';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  documentSeries,
  goodsReceipts,
  openingStocks,
  purchaseReturns,
  stockLedger,
} from '../../db/schema/index.js';
import {
  acquireTestDatabase,
  DB_HOOK_TIMEOUT_MS,
  testDatabaseUrl,
  type TestDatabase,
} from '../../db/testing/test-database.js';
import { preview, refused as refusedImport, xlsx } from '../../modules/imports/test-support.js';
import {
  errorOf,
  expectStatus,
  inventoryKit,
  type InventoryKit,
} from '../../modules/inventory/test-support.js';
import { signUpAdmin, type SignedInUser } from '../../modules/settings/users/test-support.js';
import { withTenant } from '../tenant/with-tenant.js';
import { buildTestApp } from '../testing.js';
import { FUTURE_POSTING_DATE_MESSAGE } from './posting-date.js';
import { postStock, replaceStock, reverseStock, stockOnHand } from './stock.service.js';
import type { StockPosting } from './stock.types.js';
import { balanceDrift } from './test-support.js';

const TODAY = '2026-12-15';
const TOMORROW = '2026-12-16';
const NOON = new Date('2026-12-15T06:30:00.000Z');
/** The last millisecond of today in India, and the first one of tomorrow (still the 15th in UTC). */
const BEFORE_MIDNIGHT = new Date('2026-12-15T18:29:59.999Z');
const MIDNIGHT = new Date('2026-12-15T18:30:00.000Z');

const RECEIPTS = '/api/purchase/receipts';
const RETURNS = '/api/purchase/returns';

/** The fields these tests read of any stock document. */
interface Saved {
  id: string;
  number: string | null;
  status: string;
  lines: { id: string }[];
}

interface DocumentCase {
  name: string;
  url: string;
  /** Stock on hand of the item in Main Store before Post, and after it. */
  before: string;
  after: string;
  /** Creates what the document needs and answers its body without a date. */
  prepare: (item: string) => Promise<object>;
}

describe.skipIf(testDatabaseUrl() === null)('posting date (needs the test database)', () => {
  let tdb: TestDatabase;
  let app: FastifyInstance;
  let admin: SignedInUser;
  let kit: InventoryKit;
  let supplierId: string;
  let customerId: string;
  let itemNo = 0;

  beforeAll(async () => {
    vi.useFakeTimers({ toFake: ['Date'], now: NOON });
    tdb = await acquireTestDatabase();
    app = await buildTestApp({ env: { RATE_LIMIT_MAX: '100000' }, deps: { db: tdb.handle } });
    admin = await signUpAdmin(app, 'Posting Date Co');
    kit = await inventoryKit(admin);
    const supplier = { code: 'SUP', name: 'Supplier', address: { stateCode: '27' } };
    supplierId = supplierSchema.parse(await created('/api/masters/suppliers', supplier)).id;
    const customer = { code: 'CUS', name: 'Customer', billing: { stateCode: '27' } };
    customerId = customerSchema.parse(await created('/api/masters/customers', customer)).id;
  }, DB_HOOK_TIMEOUT_MS);

  beforeEach(() => {
    vi.setSystemTime(NOON);
  });

  afterEach(async () => {
    expect(await balanceDrift(tdb.db, companyId())).toEqual([]);
  });

  afterAll(async () => {
    vi.useRealTimers();
    await app.close();
    await tdb.release();
  });

  const companyId = () => admin.session.company.id;

  async function created(url: string, body: object): Promise<unknown> {
    const response = await admin.browser.post(url, body);
    expectStatus(response, 201);
    return response.json<unknown>();
  }
  const draft = async (url: string, body: object) => (await created(url, body)) as Saved;
  const act = (url: string, id: string, action: 'post' | 'cancel') =>
    admin.browser.post(`${url}/${id}/${action}`);
  const edit = (url: string, id: string, payload: object) =>
    admin.browser.request({ method: 'PATCH', url: `${url}/${id}`, payload });

  async function read(url: string, id: string): Promise<Saved> {
    const response = await admin.browser.get(`${url}/${id}`);
    expectStatus(response, 200);
    return response.json<Saved>();
  }

  async function posted(url: string, body: object): Promise<Saved> {
    const { id } = await draft(url, body);
    const response = await act(url, id, 'post');
    expectStatus(response, 200);
    return response.json<Saved>();
  }

  const newItem = (itemType: 'RM' | 'FG' = 'FG') => {
    itemNo += 1;
    return kit.item(`Dated ${String(itemNo)}`, { itemType });
  };
  const onHand = (itemId: string) =>
    withTenant(tdb.db, companyId(), (t) => stockOnHand(t, { itemId, warehouseId: kit.main }));
  const ledgerDates = async (documentId: string) =>
    (
      await tdb.db
        .select({ date: stockLedger.postingDate })
        .from(stockLedger)
        .where(eq(stockLedger.documentId, documentId))
    ).map((row) => row.date);
  /** Every number series of the company with its last number. */
  const series = () =>
    tdb.db.select().from(documentSeries).where(eq(documentSeries.companyId, companyId()));

  /** The answer of a refused posting: the field error, and the same text as its own message. */
  function expectFutureDate(response: Parameters<typeof errorOf>[0]): void {
    expect(response.statusCode, response.body).toBe(400);
    expect(errorOf(response)).toMatchObject({
      code: 'validation_failed',
      message: FUTURE_POSTING_DATE_MESSAGE,
      details: {
        fields: [
          { path: 'documentDate', code: 'future_date', message: FUTURE_POSTING_DATE_MESSAGE },
        ],
      },
    });
  }

  // ---------- the documents ----------

  const line = (itemId: string, qty: string) => [{ itemId, qty }];
  const stock = (itemId: string, qty: string) =>
    kit.openingStock(kit.main, line(itemId, qty), '2026-12-01');
  const receiptBody = (itemId: string, qty: string) => ({
    supplierId,
    warehouseId: kit.main,
    lines: line(itemId, qty),
  });
  const challanBody = (itemId: string, qty: string) => ({
    customerId,
    warehouseId: kit.main,
    lines: line(itemId, qty),
  });

  async function returnBody(itemId: string) {
    const receipt = await posted(RECEIPTS, {
      ...receiptBody(itemId, '10'),
      documentDate: '2026-12-02',
    });
    const [first] = receipt.lines;
    return {
      goodsReceiptId: receipt.id,
      lines: [{ goodsReceiptLineId: first?.id ?? '', qty: '4' }],
    };
  }

  const DOCUMENTS: DocumentCase[] = [
    {
      name: 'opening stock',
      url: '/api/inventory/opening-stock',
      before: '0.000',
      after: '4.000',
      prepare: (item) => Promise.resolve({ warehouseId: kit.main, lines: line(item, '4') }),
    },
    {
      name: 'stock adjustment',
      url: '/api/inventory/adjustments',
      before: '10.000',
      after: '6.000',
      prepare: async (item) => {
        await stock(item, '10');
        return {
          warehouseId: kit.main,
          reason: 'DAMAGE',
          lines: [{ itemId: item, qty: '4', direction: 'OUT' }],
        };
      },
    },
    {
      name: 'stock transfer',
      url: '/api/inventory/stock-transfers',
      before: '10.000',
      after: '6.000',
      prepare: async (item) => {
        await stock(item, '10');
        return { fromWarehouseId: kit.main, toWarehouseId: kit.yard, lines: line(item, '4') };
      },
    },
    {
      name: 'goods receipt',
      url: RECEIPTS,
      before: '0.000',
      after: '4.000',
      prepare: (item) => Promise.resolve(receiptBody(item, '4')),
    },
    {
      name: 'purchase return',
      url: RETURNS,
      before: '10.000',
      after: '6.000',
      prepare: returnBody,
    },
    {
      name: 'delivery challan',
      url: '/api/sales/delivery-challans',
      before: '10.000',
      after: '6.000',
      prepare: async (item) => {
        await stock(item, '10');
        return challanBody(item, '4');
      },
    },
    {
      name: 'sales return',
      url: '/api/sales/returns',
      before: '0.000',
      after: '4.000',
      prepare: async (item) => {
        await stock(item, '10');
        const challan = await posted('/api/sales/delivery-challans', {
          ...challanBody(item, '10'),
          documentDate: '2026-12-02',
        });
        const [first] = challan.lines;
        return {
          deliveryChallanId: challan.id,
          lines: [{ deliveryChallanLineId: first?.id ?? '', qty: '4' }],
        };
      },
    },
    {
      name: 'daily production',
      url: '/api/production/daily-production',
      before: '0.000',
      after: '4.000',
      prepare: async (item) => {
        const material = await newItem('RM');
        await stock(material, '10');
        return {
          fgLines: [{ itemId: item, qty: '4', warehouseId: kit.main }],
          rmLines: [{ itemId: material, qty: '3', warehouseId: kit.main }],
        };
      },
    },
  ];

  describe.each(DOCUMENTS)('$name', ({ url, before, after, prepare }) => {
    it('a draft may be dated tomorrow; Post is refused until midnight in India', async () => {
      const item = await newItem();
      const body = await prepare(item);
      const saved = await draft(url, { ...body, documentDate: TOMORROW });
      expect(saved).toMatchObject({ status: 'DRAFT', documentDate: TOMORROW });
      const numbers = await series();

      for (const now of [NOON, BEFORE_MIDNIGHT]) {
        vi.setSystemTime(now);
        expectFutureDate(await act(url, saved.id, 'post'));
        expect(await read(url, saved.id)).toMatchObject({ status: 'DRAFT', number: null });
        expect(await ledgerDates(saved.id)).toEqual([]);
        expect(await onHand(item)).toBe(before);
        expect(await series()).toEqual(numbers);
      }

      vi.setSystemTime(MIDNIGHT);
      expectStatus(await act(url, saved.id, 'post'), 200);
      expect(await onHand(item)).toBe(after);
      expect(new Set(await ledgerDates(saved.id))).toEqual(new Set([TOMORROW]));

      // The clock back at noon on the 15th: the document is now dated in the future.
      vi.setSystemTime(NOON);
      const cancelled = await act(url, saved.id, 'cancel');
      expectStatus(cancelled, 200);
      expect(cancelled.json<Saved>().status).toBe('CANCELLED');
      expect(await onHand(item)).toBe(before);
      expect(new Set(await ledgerDates(saved.id))).toEqual(new Set([TOMORROW]));
    });

    it('is posted the moment its draft is dated today', async () => {
      const item = await newItem();
      const body = await prepare(item);
      const saved = await draft(url, { ...body, documentDate: '2027-02-01' });
      expectFutureDate(await act(url, saved.id, 'post'));
      expectStatus(await edit(url, saved.id, { ...body, documentDate: TODAY }), 200);
      const now = await act(url, saved.id, 'post');
      expectStatus(now, 200);
      expect(now.json<Saved>().number).toMatch(/^[A-Z]{3}-1226-\d{4}$/);
      expect(await onHand(item)).toBe(after);
    });
  });

  // ---------- posted by saving ----------

  describe('a company that posts by saving', () => {
    const setPosting = async (required: boolean) => {
      const response = await admin.browser.request({
        method: 'PUT',
        url: '/api/settings/company/purchase-posting',
        payload: {
          ...DEFAULT_PURCHASE_POSTING,
          goodsReceiptPostingRequired: required,
          purchaseReturnPostingRequired: required,
        },
      });
      expectStatus(response, 200);
    };

    afterEach(() => setPosting(true));

    it.each([
      {
        name: 'goods receipt',
        url: RECEIPTS,
        table: goodsReceipts,
        prepare: (item: string): Promise<object> => Promise.resolve(receiptBody(item, '4')),
        before: '0.000',
        after: '4.000',
      },
      {
        name: 'purchase return',
        url: RETURNS,
        table: purchaseReturns,
        prepare: returnBody,
        before: '10.000',
        after: '6.000',
      },
    ])('$name: saving with a future date is refused, new or an older draft', async (c) => {
      const item = await newItem();
      const body = await c.prepare(item);
      const older = await draft(c.url, { ...body, documentDate: TOMORROW });
      await setPosting(false);
      const ids = async () =>
        (
          await tdb.db
            .select({ id: c.table.id })
            .from(c.table)
            .where(eq(c.table.companyId, companyId()))
        )
          .map((row) => row.id)
          .sort();
      const [savedIds, numbers] = [await ids(), await series()];

      expectFutureDate(await admin.browser.post(c.url, { ...body, documentDate: TOMORROW }));
      expectFutureDate(await edit(c.url, older.id, { ...body, documentDate: '2026-12-17' }));
      expect(await ids()).toEqual(savedIds);
      expect(await series()).toEqual(numbers);
      expect(await read(c.url, older.id)).toMatchObject({
        status: 'DRAFT',
        documentDate: TOMORROW,
      });
      expect(await onHand(item)).toBe(c.before);

      const saved = await edit(c.url, older.id, { ...body, documentDate: TODAY });
      expectStatus(saved, 200);
      expect(saved.json<Saved>().status).toBe('POSTED');
      expect(await onHand(item)).toBe(c.after);
    });
  });

  // ---------- import ----------

  it('the opening stock import names the row dated in the future, and posts nothing', async () => {
    const codeOf = async (master: string, id: string) =>
      (await admin.browser.get(`/api/masters/${master}/${id}`)).json<{ code: string }>().code;
    const warehouse = await codeOf('warehouses', kit.main);
    const codes = [
      await codeOf('items', await newItem()),
      await codeOf('items', await newItem()),
    ] as const;
    const file = await xlsx('Opening stock', [
      ['Warehouse code', 'Item code', 'Quantity', 'Opening date'],
      [warehouse, codes[0], 5, TODAY],
      [warehouse, codes[1], 5, '16-12-2026'],
    ]);
    const errors = [{ row: 3, column: 'Opening date', message: FUTURE_POSTING_DATE_MESSAGE }];
    const documents = () =>
      tdb.db.select().from(openingStocks).where(eq(openingStocks.companyId, companyId()));
    const saved = await documents();

    vi.setSystemTime(BEFORE_MIDNIGHT);
    expect((await preview(admin, 'opening-stock', file)).errors).toEqual(errors);
    expect((await refusedImport(admin, 'opening-stock', file)).errors).toEqual(errors);
    expect(await documents()).toEqual(saved);

    vi.setSystemTime(MIDNIGHT);
    expect((await preview(admin, 'opening-stock', file)).errors).toEqual([]);
  });

  // ---------- the stock service itself ----------

  it('the service checks new lines only: an edit to no lines and a reversal go through', async () => {
    const itemId = await newItem();
    const run = (work: (t: Parameters<typeof postStock>[0]) => Promise<unknown>) =>
      withTenant(tdb.db, companyId(), work);
    const posting: StockPosting = {
      documentType: 'goodsReceipt',
      documentId: randomUUID(),
      postingDate: TOMORROW,
      userId: admin.session.user.id,
      lines: [{ itemId, warehouseId: kit.main, qty: '5', direction: 'IN' }],
    };
    const future = { code: 'validation_failed', message: FUTURE_POSTING_DATE_MESSAGE };

    await expect(run((t) => postStock(t, posting))).rejects.toMatchObject(future);
    await expect(run((t) => replaceStock(t, posting))).rejects.toMatchObject(future);
    vi.setSystemTime(MIDNIGHT);
    await run((t) => postStock(t, posting));
    vi.setSystemTime(NOON);
    await expect(run((t) => replaceStock(t, posting))).rejects.toMatchObject(future);
    expect(await onHand(itemId)).toBe('5.000');
    await run((t) => replaceStock(t, { ...posting, lines: [] }));
    expect(await onHand(itemId)).toBe('0.000');

    const again = { ...posting, documentId: randomUUID() };
    vi.setSystemTime(MIDNIGHT);
    await run((t) => postStock(t, again));
    vi.setSystemTime(NOON);
    await run((t) => reverseStock(t, again));
    expect(await onHand(itemId)).toBe('0.000');
  });
});
