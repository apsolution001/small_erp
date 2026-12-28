/**
 * Postings racing a change of the masters they use (2026-12-28): an item or a warehouse can never
 * end up inactive with stock that arrived meanwhile, "Uses bins" and the item's unit can't change
 * under a posting, and none of it deadlocks, whatever the line order.
 *
 * The app has its own larger pool, so requests truly overlap. Saving a document while the unit of
 * its item changes: `unit-change-race.test.ts`.
 */
import { randomUUID } from 'node:crypto';
import {
  itemSchema,
  supplierSchema,
  warehouseSchema,
  type Item,
  type Warehouse,
} from '@erp/shared';
import { eq } from 'drizzle-orm';
import type { FastifyInstance } from 'fastify';
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import { createDatabase, type Database } from '../../db/client.js';
import { items, stockLedger, warehouses } from '../../db/schema/index.js';
import {
  acquireTestDatabase,
  DB_HOOK_TIMEOUT_MS,
  testDatabaseUrl,
  type TestDatabase,
} from '../../db/testing/test-database.js';
import {
  ADJUSTMENT_URL,
  errorOf,
  expectStatus,
  fieldsOf,
  inventoryKit,
  OPENING_STOCK_URL,
  type AdjustmentLineBody,
  type InventoryKit,
} from '../../modules/inventory/test-support.js';
import { patchItem } from '../../modules/masters/item/test-support.js';
import { signUpAdmin, type SignedInUser } from '../../modules/settings/users/test-support.js';
import { withTenant, type TenantTx } from '../tenant/with-tenant.js';
import { buildTestApp } from '../testing.js';
import { lockRaces } from './lock-race.test-support.js';
import { postStock, stockOnHand } from './stock.service.js';
import { balanceDrift } from './test-support.js';

const DATE = '2026-12-01';
const ITEMS = '/api/masters/items';
const WAREHOUSES = '/api/masters/warehouses';
const RECEIPTS = '/api/purchase/receipts';

describe.skipIf(testDatabaseUrl() === null)(
  'stock and master locks (needs the test database)',
  () => {
    let tdb: TestDatabase;
    let pool: Database;
    let app: FastifyInstance;
    let admin: SignedInUser;
    let kit: InventoryKit;
    let supplierId: string;
    let holdOpen: ReturnType<typeof lockRaces>['holdOpen'];
    let during: ReturnType<typeof lockRaces>['during'];

    beforeAll(async () => {
      tdb = await acquireTestDatabase();
      pool = createDatabase({ DATABASE_URL: tdb.url }, { maxConnections: 16 });
      app = await buildTestApp({
        env: { RATE_LIMIT_MAX: '100000' },
        deps: { db: { db: pool.db, close: () => Promise.resolve() } },
      });
      admin = await signUpAdmin(app, 'Locks Co');
      kit = await inventoryKit(admin);
      const supplier = await admin.browser.post('/api/masters/suppliers', {
        code: 'SUP',
        name: 'Supplier',
        address: { stateCode: '27' },
      });
      expectStatus(supplier, 201);
      supplierId = supplierSchema.parse(supplier.json()).id;
      ({ holdOpen, during } = lockRaces(tdb, companyId));
    }, DB_HOOK_TIMEOUT_MS);

    afterEach(async () => {
      expect(await balanceDrift(tdb.db, companyId())).toEqual([]);
    });

    afterAll(async () => {
      await app.close();
      await pool.close();
      await tdb.release();
    });

    const companyId = () => admin.session.company.id;
    const tenant = <T>(work: (t: TenantTx) => Promise<T>) => withTenant(tdb.db, companyId(), work);

    // ---------- requests ----------

    const readItem = async (id: string): Promise<Item> =>
      itemSchema.parse((await admin.browser.get(`${ITEMS}/${id}`)).json());
    const readWarehouse = async (id: string): Promise<Warehouse> =>
      warehouseSchema.parse((await admin.browser.get(`${WAREHOUSES}/${id}`)).json());

    async function draft(url: string, body: object): Promise<string> {
      const response = await admin.browser.post(url, { documentDate: DATE, ...body });
      expectStatus(response, 201);
      return response.json<{ id: string }>().id;
    }
    const openingDraft = (itemId: string, warehouseId: string) =>
      draft(OPENING_STOCK_URL, { warehouseId, lines: [{ itemId, qty: '5' }] });
    const adjustmentDraft = (lines: AdjustmentLineBody[]) =>
      draft(ADJUSTMENT_URL, { warehouseId: kit.main, reason: 'OTHER', lines });
    const post = (url: string, id: string) => admin.browser.post(`${url}/${id}/post`);

    const onHand = (itemId: string, warehouseId: string) =>
      tenant((t) => stockOnHand(t, { itemId, warehouseId }));
    const ledgerRows = (documentId: string) =>
      tdb.db.select().from(stockLedger).where(eq(stockLedger.documentId, documentId));

    // ---------- the two sides of a race ----------

    /** Stock IN of a document that is being posted. */
    const postingIn = (itemId: string, warehouseId: string) => (t: TenantTx) =>
      postStock(t, {
        documentType: 'goodsReceipt',
        documentId: randomUUID(),
        postingDate: DATE,
        userId: admin.session.user.id,
        lines: [{ itemId, warehouseId, qty: '5', direction: 'IN' }],
      });

    /** An edit of a master as its service does it: the row locked, then changed. */
    const editing =
      (table: typeof items | typeof warehouses, id: string, change: object) =>
      async (t: TenantTx) => {
        await t.tx.select({ id: table.id }).from(table).where(eq(table.id, id)).for('update');
        await t.tx.update(table).set(change).where(eq(table.id, id));
      };

    // ---------- deactivating ----------

    const MASTERS = [
      { master: 'item', url: ITEMS, table: items, field: 'lines.0.itemId' },
      { master: 'warehouse', url: WAREHOUSES, table: warehouses, field: 'warehouseId' },
    ] as const;

    describe.each(MASTERS)('deactivating the $master', ({ master, url, table, field }) => {
      /** A new item + warehouse, and the id of the one that is deactivated. */
      async function pair(name: string) {
        const itemId = await kit.item(`${name} ${master}`);
        const warehouseId = await kit.warehouse(`${name} ${master}`);
        return { itemId, warehouseId, id: master === 'item' ? itemId : warehouseId };
      }
      const isActive = async (id: string) =>
        (await admin.browser.get(`${url}/${id}`)).json<{ isActive: boolean }>().isActive;

      it('waits for a posting that began first, and is then refused', async () => {
        const { itemId, warehouseId, id } = await pair('Posting first');
        const answer = await during(postingIn(itemId, warehouseId), () =>
          admin.browser.post(`${url}/${id}/deactivate`),
        );
        expect(answer.statusCode, answer.body).toBe(409);
        expect(errorOf(answer).code).toBe('not_allowed');
        expect(await isActive(id)).toBe(true);
        expect(await onHand(itemId, warehouseId)).toBe('5.000');
      });

      it('when it began first, the posting waits and is then refused, with nothing moved', async () => {
        const { itemId, warehouseId, id } = await pair('Deactivating first');
        const documentId = await openingDraft(itemId, warehouseId);
        const answer = await during(editing(table, id, { isActive: false }), () =>
          post(OPENING_STOCK_URL, documentId),
        );
        expect(answer.statusCode, answer.body).toBe(400);
        expect(fieldsOf(answer)).toEqual([
          expect.objectContaining({
            path: master === 'item' ? field : 'lines.0.warehouseId',
            code: 'reference_inactive',
          }),
        ]);
        expect(await ledgerRows(documentId)).toEqual([]);
        expect(await onHand(itemId, warehouseId)).toBe('0.000');
      });

      // Its Post does not check the lines again: only the stock service's own locks protect it.
      it('a goods receipt being posted waits for it too, and is then refused', async () => {
        const { itemId, warehouseId, id } = await pair('Receipt after');
        const documentId = await draft(RECEIPTS, {
          supplierId,
          warehouseId,
          lines: [{ itemId, qty: '5' }],
        });
        const answer = await during(editing(table, id, { isActive: false }), () =>
          post(RECEIPTS, documentId),
        );
        expect(answer.statusCode, answer.body).toBe(400);
        expect(fieldsOf(answer)[0]).toMatchObject({ code: 'reference_inactive' });
        expect(await ledgerRows(documentId)).toEqual([]);
        expect(await onHand(itemId, warehouseId)).toBe('0.000');
      });

      it('sent together many times: never inactive with stock, never a deadlock', async () => {
        const rounds = 20;
        const cases: { itemId: string; warehouseId: string; id: string; documentId: string }[] = [];
        for (let n = 0; n < rounds; n += 1) {
          const made = await pair(`Together ${String(n)}`);
          cases.push({ ...made, documentId: await openingDraft(made.itemId, made.warehouseId) });
        }
        for (let n = 0; n < rounds; n += 5) {
          await Promise.all(
            cases.slice(n, n + 5).map(async (c, index) => {
              const requests = [
                () => post(OPENING_STOCK_URL, c.documentId),
                () => admin.browser.post(`${url}/${c.id}/deactivate`),
              ];
              // Half of the time the deactivation is sent first.
              if (index % 2 === 1) requests.reverse();
              const answers = await Promise.all(requests.map((send) => send()));
              if (index % 2 === 1) answers.reverse();
              const outcome = {
                posted: answers[0]?.statusCode,
                deactivated: answers[1]?.statusCode,
                active: await isActive(c.id),
                stock: await onHand(c.itemId, c.warehouseId),
              };
              expect([
                { posted: 200, deactivated: 409, active: true, stock: '5.000' },
                { posted: 400, deactivated: 200, active: false, stock: '0.000' },
              ]).toContainEqual(outcome);
            }),
          );
        }
      }, 60_000);
    });

    it('"Uses bins" waits for a posting that began first, and is then refused', async () => {
      const itemId = await kit.item('Bins race');
      const warehouseId = await kit.warehouse('Bins race');
      const { code, name } = await readWarehouse(warehouseId);
      const answer = await during(postingIn(itemId, warehouseId), () =>
        admin.browser.request({
          method: 'PATCH',
          url: `${WAREHOUSES}/${warehouseId}`,
          payload: { code, name, usesBins: true },
        }),
      );
      expect(answer.statusCode, answer.body).toBe(400);
      expect(fieldsOf(answer)[0]).toMatchObject({ code: 'warehouse_has_history' });
      expect((await readWarehouse(warehouseId)).usesBins).toBe(false);
    });

    // ---------- main unit ----------

    describe('changing the main unit', () => {
      it('waits for a posting that began first, and is then refused', async () => {
        const item = await readItem(await kit.item('Unit posting first'));
        const answer = await during(postingIn(item.id, kit.main), () =>
          patchItem({ admin }, item, { uomId: kit.nos.id }),
        );
        expect(answer.statusCode, answer.body).toBe(400);
        expect(fieldsOf(answer)[0]).toMatchObject({ path: 'uomId', code: 'unit_in_use' });
        expect((await readItem(item.id)).uom.id).toBe(kit.kg.id);
      });

      it('a posting that waited for a unit change still finds the item', async () => {
        const itemId = await kit.item('Unit change first');
        const documentId = await openingDraft(itemId, kit.main);
        const answer = await during(editing(items, itemId, { uomId: kit.nos.id }), () =>
          post(OPENING_STOCK_URL, documentId),
        );
        expectStatus(answer, 200);
        expect(await onHand(itemId, kit.main)).toBe('5.000');
      });

      it('sent together with a new document many times: never a deadlock', async () => {
        for (let n = 0; n < 15; n += 1) {
          const item = await readItem(await kit.item(`Unit together ${String(n)}`));
          const [saved, changed] = await Promise.all([
            admin.browser.post(ADJUSTMENT_URL, {
              documentDate: DATE,
              warehouseId: kit.main,
              reason: 'OTHER',
              lines: [{ itemId: item.id, qty: '2', direction: 'IN' }],
            }),
            patchItem({ admin }, item, { uomId: kit.nos.id }),
          ]);
          expect(saved.statusCode, saved.body).toBe(201);
          expect([200, 400], changed.body).toContain(changed.statusCode);
        }
      }, 60_000);
    });

    // ---------- line order ----------

    it('two postings in opposite line order queue for the first item instead of deadlocking', async () => {
      const x = await kit.item('Order X');
      const y = await kit.item('Order Y');
      const receive = (itemIds: string[]) =>
        tenant((t) =>
          postStock(t, {
            documentType: 'goodsReceipt',
            documentId: randomUUID(),
            postingDate: DATE,
            userId: admin.session.user.id,
            lines: itemIds.map((itemId) => ({
              itemId,
              warehouseId: kit.main,
              qty: '1',
              direction: 'IN' as const,
            })),
          }),
        );
      // Postings waiting for the stock lock of an item (not the lock test files queue on).
      const waiting = async () => {
        const [row] = await tdb.sql<{ n: number }[]>`
        select count(*)::int as n from pg_locks l join pg_database d on d.oid = l.database
         where d.datname = current_database() and l.locktype = 'advisory' and not l.granted
           and l.classid <> 0`;
        return row?.n ?? 0;
      };
      // Either item is held in turn, so one of the two rounds meets each line order half-way.
      for (const held of [x, y]) {
        const release = await holdOpen(postingIn(held, kit.main));
        const both = Promise.allSettled([receive([x, y]), receive([y, x])]);
        try {
          await expect.poll(waiting, { timeout: 5000 }).toBe(2);
        } finally {
          await release();
        }
        expect((await both).map((result) => result.status)).toEqual(['fulfilled', 'fulfilled']);
      }
      // Per item: 5 held once, and 1 from each of the four postings.
      expect([await onHand(x, kit.main), await onHand(y, kit.main)]).toEqual(['9.000', '9.000']);
    });

    it('many postings in opposite line order, with the masters edited meanwhile: no deadlock', async () => {
      const ids: string[] = [];
      for (let n = 0; n < 6; n += 1) ids.push(await kit.item(`Storm ${String(n)}`));
      await kit.openingStock(
        kit.main,
        ids.map((itemId) => ({ itemId, qty: '100' })),
        DATE,
      );
      const lines = ids.map((itemId) => ({ itemId, qty: '1', direction: 'OUT' as const }));
      const drafts: string[] = [];
      for (let n = 0; n < 30; n += 1) {
        drafts.push(await adjustmentDraft(n % 2 === 0 ? lines : [...lines].reverse()));
      }
      const saved = await Promise.all(ids.map(readItem));
      const main = await readWarehouse(kit.main);

      const edits = saved.flatMap((item) => [
        () => patchItem({ admin }, item, { name: `${item.name} renamed` }),
        () => admin.browser.post(`${ITEMS}/${item.id}/deactivate`),
        () => patchItem({ admin }, item, { uomId: kit.nos.id }),
      ]);
      const editMain = [
        () =>
          admin.browser.request({
            method: 'PATCH',
            url: `${WAREHOUSES}/${main.id}`,
            payload: { code: main.code, name: 'Main renamed', usesBins: false },
          }),
        () => admin.browser.post(`${WAREHOUSES}/${main.id}/deactivate`),
      ];
      const [posted, edited, mainEdited] = await Promise.all([
        Promise.all(drafts.map((id) => post(ADJUSTMENT_URL, id))),
        Promise.all(edits.map((send) => send())),
        Promise.all(editMain.map((send) => send())),
      ]);

      expect(posted.map((r) => r.statusCode)).toEqual(drafts.map(() => 200));
      expect(edited.map((r) => r.statusCode)).toEqual(ids.flatMap(() => [200, 409, 400]));
      expect(mainEdited.map((r) => r.statusCode)).toEqual([200, 409]);
      for (const id of ids) expect(await onHand(id, kit.main)).toBe('70.000');
      const numbers = posted.map((r) => r.json<{ number: string }>().number);
      expect(new Set(numbers).size).toBe(drafts.length);
    }, 60_000);
  },
);
