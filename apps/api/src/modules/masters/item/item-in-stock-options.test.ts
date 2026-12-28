/**
 * Item dropdown of the documents that take stock out: `inStock=true` offers only items with stock
 * above 0, in `warehouseId` (any of its bins) or, without it, in any ACTIVE warehouse. Stock is
 * created through the real inventory documents.
 */
import {
  binSchema,
  itemSchema,
  openingStockSchema,
  optionsResponseSchema,
  warehouseSchema,
} from '@erp/shared';
import { and, eq } from 'drizzle-orm';
import type { FastifyInstance } from 'fastify';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { balanceDrift } from '../../../core/stock/test-support.js';
import { buildTestApp } from '../../../core/testing.js';
import { stockBalances } from '../../../db/schema/index.js';
import {
  acquireTestDatabase,
  DB_HOOK_TIMEOUT_MS,
  testDatabaseUrl,
  type TestDatabase,
} from '../../../db/testing/test-database.js';
import {
  ADJUSTMENT_URL,
  expectStatus,
  inventoryKit,
  OPENING_STOCK_URL,
  type InventoryKit,
} from '../../inventory/test-support.js';
import { signUpAdmin, type SignedInUser } from '../../settings/users/test-support.js';

const OPTIONS = '/api/masters/items/options';

describe.skipIf(testDatabaseUrl() === null)('items in stock (needs the test database)', () => {
  let tdb: TestDatabase;
  let app: FastifyInstance;
  let admin: SignedInUser;
  let kit: InventoryKit;

  beforeAll(async () => {
    tdb = await acquireTestDatabase();
    app = await buildTestApp({ env: { RATE_LIMIT_MAX: '100000' }, deps: { db: tdb.handle } });
    admin = await signUpAdmin(app, 'In Stock Co');
    kit = await inventoryKit(admin);
  }, DB_HOOK_TIMEOUT_MS);

  afterAll(async () => {
    expect(await balanceDrift(tdb.db, admin.session.company.id)).toEqual([]);
    await app.close();
    await tdb.release();
  });

  async function options(query: string, as: SignedInUser = admin) {
    const response = await as.browser.get(`${OPTIONS}?${query}`);
    expectStatus(response, 200);
    return optionsResponseSchema.parse(response.json());
  }
  const idsOf = async (query: string, as: SignedInUser = admin) =>
    (await options(query, as)).items.map((item) => item.id);

  it('offers an item only for the warehouse that holds it, and without a warehouse', async () => {
    const item = await kit.item('Placed rod');
    const never = await kit.item('Placed never');
    expect(await idsOf('inStock=true&q=Placed')).toEqual([]);
    await kit.openingStock(kit.main, [{ itemId: item, qty: '0.001' }]);

    expect(await idsOf(`inStock=true&q=Placed&warehouseId=${kit.main}`)).toEqual([item]);
    expect(await idsOf(`inStock=true&q=Placed&warehouseId=${kit.yard}`)).toEqual([]);
    expect(await idsOf('inStock=true&q=Placed')).toEqual([item]);
    // The warehouse alone filters nothing.
    expect(await idsOf(`q=Placed&warehouseId=${kit.yard}`)).toEqual([item, never]);
  });

  it('counts stock in any bin of the warehouse, and offers the item once', async () => {
    const created = await admin.browser.post('/api/masters/warehouses', {
      code: 'RACKS',
      name: 'Racks',
      usesBins: true,
    });
    expectStatus(created, 201);
    const racks = warehouseSchema.parse(created.json()).id;
    const bins: string[] = [];
    for (const code of ['A-1', 'A-2', 'A-3']) {
      const bin = await admin.browser.post('/api/inventory/bins', {
        warehouseId: racks,
        code,
        name: `Bin ${code}`,
      });
      expectStatus(bin, 201);
      bins.push(binSchema.parse(bin.json()).id);
    }
    const oneBin = await kit.item('Binned once');
    const twoBins = await kit.item('Binned twice');
    await kit.item('Binned nowhere');
    const draft = await admin.browser.post(OPENING_STOCK_URL, {
      documentDate: '2026-12-01',
      warehouseId: racks,
      lines: [
        { itemId: oneBin, qty: '3', binId: bins[1] },
        { itemId: twoBins, qty: '4', binId: bins[0] },
        { itemId: twoBins, qty: '5', binId: bins[2] },
      ],
    });
    expectStatus(draft, 201);
    const { id } = openingStockSchema.parse(draft.json());
    expectStatus(await admin.browser.post(`${OPENING_STOCK_URL}/${id}/post`), 200);
    expect(await idsOf(`inStock=true&q=Binned&warehouseId=${racks}`)).toEqual([oneBin, twoBins]);
    expect(await idsOf('inStock=true&q=Binned')).toEqual([oneBin, twoBins]);
    expect(await idsOf(`inStock=true&q=Binned&warehouseId=${kit.main}`)).toEqual([]);
  });

  it('leaves out an item whose balance went back to 0', async () => {
    const item = await kit.item('Emptied rod');
    await kit.openingStock(kit.main, [{ itemId: item, qty: '5' }]);
    expect(await idsOf('inStock=true&q=Emptied')).toEqual([item]);
    await kit.adjustment(kit.main, [{ itemId: item, qty: '5', direction: 'OUT' }]);

    const rows = await tdb.db
      .select({ qty: stockBalances.qty })
      .from(stockBalances)
      .where(and(eq(stockBalances.itemId, item), eq(stockBalances.warehouseId, kit.main)));
    expect(rows).toEqual([{ qty: '0.000' }]);
    expect(await idsOf('inStock=true&q=Emptied')).toEqual([]);
    expect(await idsOf(`inStock=true&q=Emptied&warehouseId=${kit.main}`)).toEqual([]);
  });

  it('leaves out an inactive item with stock; include still names a saved item', async () => {
    const inactive = await kit.item('Saved inactive');
    const empty = await kit.item('Saved empty');
    const stocked = await kit.item('Saved stocked');
    await kit.openingStock(kit.main, [
      { itemId: inactive, qty: '5' },
      { itemId: stocked, qty: '5' },
    ]);
    // Refused while in stock; cancelling an old document can still put stock back afterwards.
    const url = `/api/masters/items/${inactive}/deactivate`;
    expect((await admin.browser.post(url)).statusCode).toBe(409);
    const used = await kit.adjustment(kit.main, [{ itemId: inactive, qty: '5', direction: 'OUT' }]);
    expectStatus(await admin.browser.post(url), 200);
    expectStatus(await admin.browser.post(`${ADJUSTMENT_URL}/${used.id}/cancel`), 200);

    expect(await idsOf('inStock=true&q=Saved')).toEqual([stocked]);
    expect(await idsOf(`inStock=true&q=Saved&include=${empty}`)).toEqual([empty, stocked]);
    expect(await idsOf(`inStock=true&q=Saved&include=${inactive}`)).toEqual([inactive, stocked]);
    expect(await idsOf(`inStock=true&q=Saved&include=${stocked}`)).toEqual([stocked]);
  });

  it('without a warehouse, stock that is only in an inactive warehouse does not count', async () => {
    const closed = await kit.warehouse('Closed store');
    const onlyClosed = await kit.item('Closed only');
    const both = await kit.item('Closed and main');
    await kit.openingStock(closed, [
      { itemId: onlyClosed, qty: '5' },
      { itemId: both, qty: '5' },
    ]);
    await kit.openingStock(kit.main, [{ itemId: both, qty: '1' }]);
    expect(await idsOf('inStock=true&q=Closed')).toEqual([onlyClosed, both]);
    // Refused while it holds stock; cancelling an old document can still put stock back afterwards.
    const url = `/api/masters/warehouses/${closed}/deactivate`;
    expect((await admin.browser.post(url)).statusCode).toBe(409);
    const used = await kit.adjustment(
      closed,
      [onlyClosed, both].map((itemId) => ({ itemId, qty: '5', direction: 'OUT' as const })),
    );
    expectStatus(await admin.browser.post(url), 200);
    expectStatus(await admin.browser.post(`${ADJUSTMENT_URL}/${used.id}/cancel`), 200);

    expect(await idsOf('inStock=true&q=Closed')).toEqual([both]);
    // Named by a saved draft, the closed warehouse still answers for itself.
    expect(await idsOf(`inStock=true&q=Closed&warehouseId=${closed}`)).toEqual([onlyClosed, both]);
  });

  it('combines with item type, sales items and search', async () => {
    const rm = await kit.item('Mixed steel', { itemType: 'RM' });
    const fg = await kit.item('Mixed bracket', { itemType: 'FG' });
    await kit.item('Mixed empty bracket', { itemType: 'FG' });
    const response = await admin.browser.post('/api/masters/items', {
      code: 'MIXED-INTERNAL',
      name: 'Mixed internal part',
      itemType: 'FG',
      isSales: false,
      uomId: kit.kg.id,
      gstRate: 18,
    });
    expectStatus(response, 201);
    const internal = itemSchema.parse(response.json()).id;
    await kit.openingStock(
      kit.main,
      [rm, fg, internal].map((itemId) => ({ itemId, qty: '2' })),
    );
    const sorted = (ids: string[]) => [...ids].sort();

    const all = `inStock=true&q=Mixed&warehouseId=${kit.main}`;
    expect(sorted(await idsOf(all))).toEqual(sorted([rm, fg, internal]));
    expect(await idsOf(`${all}&itemType=RM`)).toEqual([rm]);
    expect(sorted(await idsOf(`${all}&itemType=FG`))).toEqual(sorted([fg, internal]));
    expect(await idsOf(`${all}&itemType=FG&isSales=true`)).toEqual([fg]);
    expect(await idsOf(`${all}&itemType=SCRAP`)).toEqual([]);
    expect(await idsOf('inStock=true&q=Mixed%20steel')).toEqual([rm]);
  });

  it('refuses a value other than true and a warehouse that is not an id', async () => {
    for (const query of ['inStock=yes', 'inStock=true&warehouseId=main']) {
      expect((await admin.browser.get(`${OPTIONS}?${query}`)).statusCode, query).toBe(400);
    }
  });

  it('caps at 50 items in stock and says so; items without stock never use a place', async () => {
    const co = await signUpAdmin(app, 'Many Items Co');
    const many = await inventoryKit(co);
    const stocked: string[] = [];
    // Codes run in this order, so each item without stock sorts among those with stock.
    for (let n = 0; n < 51; n += 1) {
      if (n % 5 === 0) await many.item(`Bulk empty ${String(n)}`);
      stocked.push(await many.item(`Bulk stocked ${String(n)}`));
    }
    const [last = '', ...first] = [...stocked].reverse();
    await many.openingStock(
      many.main,
      first.map((itemId) => ({ itemId, qty: '1' })),
    );
    // Exactly 50 in stock (62 items in all): not truncated.
    const exact = await options('inStock=true', co);
    expect(exact.truncated).toBe(false);
    expect(exact.items.map((item) => item.id)).toEqual(stocked.slice(0, 50));

    await many.openingStock(many.yard, [{ itemId: last, qty: '1' }]);
    const capped = await options('inStock=true', co);
    expect(capped.truncated).toBe(true);
    expect(capped.items.map((item) => item.id)).toEqual(stocked.slice(0, 50));
    expect(await options(`inStock=true&warehouseId=${many.yard}`, co)).toMatchObject({
      items: [{ id: last }],
      truncated: false,
    });
  }, 60_000);

  it("company B learns nothing from company A's warehouse or item", async () => {
    const mine = await kit.item('Isolated rod');
    await kit.openingStock(kit.main, [{ itemId: mine, qty: '5' }]);
    const b = await signUpAdmin(app, 'Other Stock Co');
    const kitB = await inventoryKit(b);
    const rodB = await kitB.item('Isolated rod B');
    await kitB.openingStock(kitB.main, [{ itemId: rodB, qty: '5' }]);

    expect(await options(`inStock=true&warehouseId=${kit.main}`, b)).toEqual({
      items: [],
      truncated: false,
    });
    expect(await idsOf(`inStock=true&warehouseId=${kit.main}&include=${mine}`, b)).toEqual([]);
    expect(await idsOf('inStock=true', b)).toEqual([rodB]);
    expect(await idsOf('inStock=true&q=Isolated')).toEqual([mine]);
  });
});
