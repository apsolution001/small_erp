/**
 * A document being saved while the unit of its item changes (2026-12-28: the main unit and its
 * decimals are fixed once the item is on any document). Either one may win, but never both: that
 * would leave 2.5 of an item counted in whole numbers. The save's locks are in
 * `core/masters/item-unit-lock.ts`; deactivation against Post is in `master-locks.test.ts`.
 */
import {
  customerSchema,
  DEFAULT_PURCHASE_POSTING,
  itemSchema,
  supplierSchema,
  warehouseSchema,
  type Item,
  type Uom,
} from '@erp/shared';
import { sql } from 'drizzle-orm';
import type { FastifyInstance, LightMyRequestResponse } from 'fastify';
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import { createDatabase, type Database } from '../../db/client.js';
import { items, uoms } from '../../db/schema/index.js';
import {
  acquireTestDatabase,
  DB_HOOK_TIMEOUT_MS,
  testDatabaseUrl,
  type TestDatabase,
} from '../../db/testing/test-database.js';
import { inLockOrder } from '../../modules/documents/lock-queue.test-support.js';
import { addUnit } from '../../modules/documents/second-unit.test-support.js';
import { IMPORTS_URL, send, xlsx } from '../../modules/imports/test-support.js';
import {
  ADJUSTMENT_URL,
  errorOf,
  expectStatus,
  fieldsOf,
  inventoryKit,
  OPENING_STOCK_URL,
  type InventoryKit,
} from '../../modules/inventory/test-support.js';
import { itemIsUsed } from '../../modules/masters/item/item-usage.repo.js';
import { patchItem } from '../../modules/masters/item/test-support.js';
import { signUpAdmin, type SignedInUser } from '../../modules/settings/users/test-support.js';
import { withTenant } from '../tenant/with-tenant.js';
import { buildTestApp } from '../testing.js';
import { lockRaces } from './lock-race.test-support.js';
import { stockOnHand } from './stock.service.js';
import { balanceDrift } from './test-support.js';

const DATE = '2026-12-01';
const ITEMS = '/api/masters/items';
const MAIN_UNIT = 'its main unit to one without decimals';
const DECIMALS = 'the decimals of its unit to 0';

describe.skipIf(testDatabaseUrl() === null)('unit change races (needs the test database)', () => {
  let tdb: TestDatabase;
  let pool: Database;
  let app: FastifyInstance;
  let admin: SignedInUser;
  let kit: InventoryKit;
  let supplierId: string;
  let customerId: string;
  /** An FG item for the production documents. */
  let goods: string;
  let races: ReturnType<typeof lockRaces>;
  let caseNo = 0;

  beforeAll(async () => {
    tdb = await acquireTestDatabase();
    pool = createDatabase({ DATABASE_URL: tdb.url }, { maxConnections: 16 });
    app = await buildTestApp({
      env: { RATE_LIMIT_MAX: '100000' },
      deps: { db: { db: pool.db, close: () => Promise.resolve() } },
    });
    admin = await signUpAdmin(app, 'Unit Race Co');
    kit = await inventoryKit(admin);
    races = lockRaces(tdb, () => admin.session.company.id);
    const supplier = await admin.browser.post('/api/masters/suppliers', {
      code: 'SUP',
      name: 'Supplier',
      address: { stateCode: '27' },
    });
    expectStatus(supplier, 201);
    supplierId = supplierSchema.parse(supplier.json()).id;
    const customer = await admin.browser.post('/api/masters/customers', {
      code: 'CUS',
      name: 'Customer',
      billing: { stateCode: '27' },
    });
    expectStatus(customer, 201);
    customerId = customerSchema.parse(customer.json()).id;
    goods = await kit.item('Goods', { itemType: 'FG' });
    // Goods receipts are posted by saving them, so their stock moves in the same request.
    const setting = await admin.browser.request({
      method: 'PUT',
      url: '/api/settings/company/purchase-posting',
      payload: { ...DEFAULT_PURCHASE_POSTING, goodsReceiptPostingRequired: false },
    });
    expectStatus(setting, 200);
  }, DB_HOOK_TIMEOUT_MS);

  afterEach(async () => {
    expect(await balanceDrift(tdb.db, admin.session.company.id)).toEqual([]);
  });

  afterAll(async () => {
    await app.close();
    await pool.close();
    await tdb.release();
  });

  const lines = (itemId: string) => [{ itemId, qty: '2.5' }];
  const saves = {
    'a draft stock adjustment': (itemId: string, warehouseId: string) =>
      admin.browser.post(ADJUSTMENT_URL, {
        documentDate: DATE,
        warehouseId,
        reason: 'OTHER',
        lines: lines(itemId).map((line) => ({ ...line, direction: 'IN' })),
      }),
    'a goods receipt posted by saving': (itemId: string, warehouseId: string) =>
      admin.browser.post('/api/purchase/receipts', {
        documentDate: DATE,
        supplierId,
        warehouseId,
        lines: lines(itemId),
      }),
  };
  const changes = {
    [MAIN_UNIT]: (item: Item) => patchItem({ admin }, item, { uomId: kit.nos.id }),
    [DECIMALS]: (item: Item) =>
      admin.browser.request({
        method: 'PATCH',
        url: `/api/masters/uoms/${item.uom.id}`,
        payload: { code: item.uom.code, name: item.uom.name, decimals: 0 },
      }),
  };
  const cases = Object.entries(saves).flatMap(([saving, save]) =>
    Object.entries(changes).map(([changing, change]) => ({ saving, save, changing, change })),
  );

  /**
   * The save checks the quantity against the unit, then writes the lines. Its header insert is held
   * up on the warehouse row, which is exactly between the two; meanwhile the unit changes.
   */
  it.each(cases)('saving $saving while changing $changing', async ({ save, change }) => {
    const { item } = await racedItem();
    const warehouseId = await kit.warehouse(`Race ${String(caseNo)}`);

    const release = await races.holdOpen((t) =>
      t.tx.execute(sql`select id from warehouses where id = ${warehouseId} for update`),
    );
    let saving: Promise<LightMyRequestResponse>;
    let changing: Promise<LightMyRequestResponse>;
    try {
      saving = save(item.id, warehouseId);
      await races.untilItWaits(saving);
      changing = change(item);
      // Either it goes through at once, or it waits for the save (a second waiting query).
      await races.untilItWaits(changing, 2);
    } finally {
      await release();
    }
    const [saved, changed] = [await saving, await changing];
    expect([201, 400], saved.body).toContain(saved.statusCode);
    expect([200, 400], changed.body).toContain(changed.statusCode);
    expect(
      { savedWith2_5: saved.statusCode === 201, changedToWhole: changed.statusCode === 200 },
      'both were accepted',
    ).not.toEqual({ savedWith2_5: true, changedToWhole: true });
  });

  // ---------- both on the same row, in a known order ----------

  /** A new RM item with 3 decimals in a unit of its own. */
  async function racedItem(): Promise<{ item: Item; unit: Uom }> {
    caseNo += 1;
    const unit = await addUnit({ admin }, `RACE${String(caseNo)}`, 3);
    const created = await admin.browser.post(ITEMS, {
      code: `RACE-${String(caseNo)}`,
      name: 'Raced',
      itemType: 'RM',
      uomId: unit.id,
      gstRate: 18,
    });
    expectStatus(created, 201);
    return { item: itemSchema.parse(created.json()), unit };
  }

  type Request = () => Promise<LightMyRequestResponse>;
  async function inOrder(
    table: typeof items | typeof uoms,
    id: string,
    first: Request,
    second: Request,
  ) {
    const [a, b] = await inLockOrder(tdb.db, table, id, [first, second]);
    if (!a || !b) throw new Error('Expected two answers');
    return [a, b] as const;
  }

  function expectRefused(response: LightMyRequestResponse, path: string, code: string): void {
    expect(response.statusCode, response.body).toBe(400);
    expect(fieldsOf(response)).toEqual([expect.objectContaining({ path, code })]);
  }
  const isUsed = (itemId: string) =>
    withTenant(tdb.db, admin.session.company.id, (t) => itemIsUsed(t, itemId));
  const readItem = async (id: string) =>
    itemSchema.parse((await admin.browser.get(`${ITEMS}/${id}`)).json());

  const DOCUMENTS = [
    {
      name: 'stock adjustment',
      path: 'lines.0.qty',
      url: ADJUSTMENT_URL,
      body: (itemId: string, qty: string) => ({
        warehouseId: kit.main,
        reason: 'OTHER',
        lines: [{ itemId, qty, direction: 'IN' }],
      }),
    },
    {
      name: 'opening stock',
      path: 'lines.0.qty',
      url: OPENING_STOCK_URL,
      body: (itemId: string, qty: string) => ({ warehouseId: kit.main, lines: [{ itemId, qty }] }),
    },
    {
      name: 'stock transfer',
      path: 'lines.0.qty',
      url: '/api/inventory/stock-transfers',
      body: (itemId: string, qty: string) => ({
        fromWarehouseId: kit.main,
        toWarehouseId: kit.yard,
        lines: [{ itemId, qty }],
      }),
    },
    {
      name: 'daily production',
      path: 'rmLines.0.qty',
      url: '/api/production/daily-production',
      body: (itemId: string, qty: string) => ({
        fgLines: [{ itemId: goods, qty: '1', warehouseId: kit.main }],
        rmLines: [{ itemId, qty, warehouseId: kit.main }],
      }),
    },
  ];

  describe.each(DOCUMENTS)('saving a $name of 2.5', ({ path, url, body }) => {
    const save = (itemId: string) => () =>
      admin.browser.post(url, { documentDate: DATE, ...body(itemId, '2.5') });

    it('before the main unit changes: saved, and the change is refused', async () => {
      const { item, unit } = await racedItem();
      const change = () => changes[MAIN_UNIT](item);
      const [saved, changed] = await inOrder(items, item.id, save(item.id), change);
      expectStatus(saved, 201);
      expectRefused(changed, 'uomId', 'unit_in_use');
      expect((await readItem(item.id)).uom.id).toBe(unit.id);
    });

    it('after the main unit changed to whole numbers: refused, no line stored', async () => {
      const { item } = await racedItem();
      const change = () => changes[MAIN_UNIT](item);
      const [changed, saved] = await inOrder(items, item.id, change, save(item.id));
      expectStatus(changed, 200);
      expectRefused(saved, path, 'too_many_decimals');
      expect(await isUsed(item.id)).toBe(false);
    });

    it('before the decimals are lowered: saved, and the change is refused', async () => {
      const { item, unit } = await racedItem();
      const change = () => changes[DECIMALS](item);
      const [saved, changed] = await inOrder(uoms, unit.id, save(item.id), change);
      expectStatus(saved, 201);
      expectRefused(changed, 'decimals', 'decimals_in_use');
      expect((await readItem(item.id)).uom.decimals).toBe(3);
    });

    it('after the decimals were lowered: refused, no line stored', async () => {
      const { item, unit } = await racedItem();
      const change = () => changes[DECIMALS](item);
      const [changed, saved] = await inOrder(uoms, unit.id, change, save(item.id));
      expectStatus(changed, 200);
      expectRefused(saved, path, 'too_many_decimals');
      expect(await isUsed(item.id)).toBe(false);
    });
  });

  describe.each([
    { name: 'purchase order', url: '/api/purchase/orders', party: () => ({ supplierId }) },
    { name: 'quotation', url: '/api/sales/quotations', party: () => ({ customerId }) },
  ])('saving a $name after the main unit changed', ({ url, party }) => {
    const save = (itemId: string, uomId?: string) => () =>
      admin.browser.post(url, {
        documentDate: DATE,
        ...party(),
        lines: [{ itemId, qty: '2', rate: '10', gstRate: 18, ...(uomId ? { uomId } : {}) }],
      });

    it('a line without a unit is stored in the new one', async () => {
      const { item } = await racedItem();
      const change = () => changes[MAIN_UNIT](item);
      const [changed, saved] = await inOrder(items, item.id, change, save(item.id));
      expectStatus(changed, 200);
      expectStatus(saved, 201);
      expect(saved.json()).toMatchObject({
        lines: [
          { qty: '2.000', enteredQty: '2.000', uomFactor: '1.000', enteredUom: { id: kit.nos.id } },
        ],
      });
    });

    it('a line that names the old unit is refused', async () => {
      const { item, unit } = await racedItem();
      const change = () => changes[MAIN_UNIT](item);
      const [changed, saved] = await inOrder(items, item.id, change, save(item.id, unit.id));
      expectStatus(changed, 200);
      expectRefused(saved, 'lines.0.uomId', 'unit_not_of_item');
      expect(await isUsed(item.id)).toBe(false);
    });
  });

  it('saving a production template before the main unit changes: the change is refused', async () => {
    const { item, unit } = await racedItem();
    const save = () =>
      admin.browser.post('/api/production/daily-production/templates', {
        name: 'Raced template',
        fgLines: [{ itemId: goods }],
        rmLines: [{ itemId: item.id }],
      });
    const [saved, changed] = await inOrder(items, item.id, save, () => changes[MAIN_UNIT](item));
    expectStatus(saved, 201);
    expectRefused(changed, 'uomId', 'unit_in_use');
    expect((await readItem(item.id)).uom.id).toBe(unit.id);
  });

  // ---------- saved and posted in one request ----------

  describe('a goods receipt posted by saving', () => {
    const save = (itemIds: string[], qty = '2') =>
      admin.browser.post('/api/purchase/receipts', {
        documentDate: DATE,
        supplierId,
        warehouseId: kit.main,
        lines: itemIds.map((itemId) => ({ itemId, qty })),
      });
    const deactivate = (id: string) => admin.browser.post(`${ITEMS}/${id}/deactivate`);
    const onHand = (itemId: string) =>
      withTenant(tdb.db, admin.session.company.id, (t) =>
        stockOnHand(t, { itemId, warehouseId: kit.main }),
      );

    it('against a change of the main unit, in both orders', async () => {
      const one = (await racedItem()).item;
      const change = (item: Item) => () => changes[MAIN_UNIT](item);
      const [saved, refused] = await inOrder(items, one.id, () => save([one.id]), change(one));
      expectStatus(saved, 201);
      expect(saved.json()).toMatchObject({ status: 'POSTED' });
      expectRefused(refused, 'uomId', 'unit_in_use');

      const two = (await racedItem()).item;
      const [changed, after] = await inOrder(items, two.id, change(two), () => save([two.id]));
      expectStatus(changed, 200);
      expectStatus(after, 201);
      expect(after.json()).toMatchObject({
        status: 'POSTED',
        lines: [{ qty: '2.000', enteredUom: { id: kit.nos.id } }],
      });
      expect([await onHand(one.id), await onHand(two.id)]).toEqual(['2.000', '2.000']);
    });

    it('against the deactivation of the item, in both orders', async () => {
      const one = (await racedItem()).item;
      const [saved, refused] = await inOrder(
        items,
        one.id,
        () => save([one.id]),
        () => deactivate(one.id),
      );
      expectStatus(saved, 201);
      expect(refused.statusCode, refused.body).toBe(409);
      expect(await onHand(one.id)).toBe('2.000');

      const two = (await racedItem()).item;
      const [off, after] = await inOrder(
        items,
        two.id,
        () => deactivate(two.id),
        () => save([two.id]),
      );
      expectStatus(off, 200);
      expectRefused(after, 'lines.0.itemId', 'reference_inactive');
      expect(await isUsed(two.id)).toBe(false);
    });

    it('two with the same items in opposite line order both succeed, an edit between them', async () => {
      const x = (await racedItem()).item;
      const y = (await racedItem()).item;
      const answers = await inLockOrder(tdb.db, items, x.id, [
        () => save([x.id, y.id]),
        () => patchItem({ admin }, x, { name: 'Renamed' }),
        () => save([y.id, x.id]),
      ]);
      expect(answers.map((answer) => answer.statusCode)).toEqual([201, 200, 201]);
      expect([await onHand(x.id), await onHand(y.id)]).toEqual(['4.000', '4.000']);
    });

    it('many at once with edits of their items: no deadlock', async () => {
      const raced: Item[] = [];
      for (let n = 0; n < 4; n += 1) raced.push((await racedItem()).item);
      const ids = raced.map((item) => item.id);
      const [saved, edited] = await Promise.all([
        Promise.all(
          Array.from({ length: 24 }, (_, n) => save(n % 2 === 0 ? ids : [...ids].reverse())),
        ),
        Promise.all(
          raced.flatMap((item) => [
            changes[MAIN_UNIT](item),
            changes[DECIMALS](item),
            patchItem({ admin }, item, { name: 'Renamed' }),
          ]),
        ),
      ]);
      expect(saved.map((answer) => answer.statusCode)).toEqual(saved.map(() => 201));
      for (const answer of edited) expect([200, 400], answer.body).toContain(answer.statusCode);
      for (const id of ids) expect(await onHand(id)).toBe('48.000');
    }, 60_000);
  });

  // ---------- import ----------

  it('an opening stock import after the decimals were lowered names the row, posts nothing', async () => {
    const { item, unit } = await racedItem();
    const good = (await racedItem()).item;
    const warehouse = warehouseSchema.parse(
      (await admin.browser.get(`/api/masters/warehouses/${kit.main}`)).json(),
    );
    const file = await xlsx('Opening stock', [
      ['Warehouse code', 'Item code', 'Quantity', 'Opening date'],
      [warehouse.code, good.code, 1, DATE],
      [warehouse.code, item.code, 2.5, DATE],
    ]);
    const [changed, answer] = await inOrder(
      uoms,
      unit.id,
      () => changes[DECIMALS](item),
      () => send(admin, `${IMPORTS_URL}/opening-stock`, file),
    );
    expectStatus(changed, 200);
    expect(answer.statusCode, answer.body).toBe(400);
    expect(errorOf(answer).details?.import).toMatchObject({
      errorCount: 1,
      errors: [{ row: 3, message: `${unit.code} allows no decimals.` }],
    });
    expect([await isUsed(good.id), await isUsed(item.id)]).toEqual([false, false]);
  });
});
