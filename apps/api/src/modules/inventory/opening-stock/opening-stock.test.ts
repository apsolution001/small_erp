/**
 * Opening Stock: draft life (create, edit, delete), line rules (other company / inactive item and
 * warehouse, one line per item, unit decimals), posting (OPS number by document month, stock IN),
 * the one-time start balance rule (posted elsewhere, earlier movements, concurrent posts),
 * cancelling (reversal, blocked when the stock was used), list filters, export, isolation,
 * permissions, audit rows and the ledger = balance rule.
 */
import { openingStockListResponseSchema, openingStockSchema, type OpeningStock } from '@erp/shared';
import { and, eq } from 'drizzle-orm';
import type { FastifyInstance } from 'fastify';
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import { readXlsxRows } from '../../../core/export/test-support.js';
import { balanceDrift } from '../../../core/stock/test-support.js';
import { buildTestApp } from '../../../core/testing.js';
import { auditLog, stockBalances, stockLedger } from '../../../db/schema/index.js';
import {
  acquireTestDatabase,
  DB_HOOK_TIMEOUT_MS,
  testDatabaseUrl,
  type TestDatabase,
} from '../../../db/testing/test-database.js';
import {
  signInWithRole,
  signUpAdmin,
  type SignedInUser,
} from '../../settings/users/test-support.js';
import {
  addRole,
  errorOf,
  expectStatus,
  fieldsOf,
  inventoryKit,
  OPENING_STOCK_URL as BASE,
  type InventoryKit,
  type LineBody,
} from '../test-support.js';

describe.skipIf(testDatabaseUrl() === null)('opening stock (needs the test database)', () => {
  let tdb: TestDatabase;
  let app: FastifyInstance;
  let admin: SignedInUser;
  let other: SignedInUser;
  let kit: InventoryKit;
  let otherKit: InventoryKit;

  beforeAll(async () => {
    tdb = await acquireTestDatabase();
    app = await buildTestApp({ deps: { db: tdb.handle } });
    admin = await signUpAdmin(app, 'Opening Co');
    other = await signUpAdmin(app, 'Other Co');
    kit = await inventoryKit(admin);
    otherKit = await inventoryKit(other);
  }, DB_HOOK_TIMEOUT_MS);

  afterEach(async () => {
    expect(await balanceDrift(tdb.db, admin.session.company.id)).toEqual([]);
    expect(await balanceDrift(tdb.db, other.session.company.id)).toEqual([]);
  });

  afterAll(async () => {
    await app.close();
    await tdb.release();
  });

  async function draft(
    lines: LineBody[],
    overrides: { warehouseId?: string; documentDate?: string; notes?: string } = {},
    as: SignedInUser = admin,
  ): Promise<OpeningStock> {
    const response = await as.browser.post(BASE, {
      documentDate: overrides.documentDate ?? '2026-11-02',
      warehouseId: overrides.warehouseId ?? kit.main,
      notes: overrides.notes ?? '',
      lines,
    });
    expectStatus(response, 201);
    return openingStockSchema.parse(response.json());
  }

  const post = (id: string, as: SignedInUser = admin) => as.browser.post(`${BASE}/${id}/post`);
  const cancel = (id: string, as: SignedInUser = admin) => as.browser.post(`${BASE}/${id}/cancel`);
  const patch = (id: string, body: object, as: SignedInUser = admin) =>
    as.browser.request({ method: 'PATCH', url: `${BASE}/${id}`, payload: body });
  const remove = (id: string, as: SignedInUser = admin) =>
    as.browser.request({ method: 'DELETE', url: `${BASE}/${id}` });

  async function balance(itemId: string, warehouseId: string): Promise<string> {
    const [row] = await tdb.db
      .select({ qty: stockBalances.qty })
      .from(stockBalances)
      .where(and(eq(stockBalances.itemId, itemId), eq(stockBalances.warehouseId, warehouseId)));
    return row?.qty ?? '0.000';
  }

  async function ledgerRows(documentId: string) {
    return tdb.db
      .select({
        qtyIn: stockLedger.qtyIn,
        qtyOut: stockLedger.qtyOut,
        date: stockLedger.postingDate,
      })
      .from(stockLedger)
      .where(eq(stockLedger.documentId, documentId));
  }

  async function audits(action: string, entityId: string) {
    return tdb.db
      .select()
      .from(auditLog)
      .where(and(eq(auditLog.action, action), eq(auditLog.entityId, entityId)));
  }

  describe('drafts', () => {
    it('creates a draft: no number, no stock, lines with item and unit, audited', async () => {
      const rod = await kit.item('Draft Rod');
      const created = await draft([{ itemId: rod, qty: '12.5' }], { notes: ' first count ' });
      expect(created).toMatchObject({
        status: 'DRAFT',
        number: null,
        documentDate: '2026-11-02',
        warehouse: { id: kit.main, name: 'Main Store' },
        notes: 'first count',
        postedAt: null,
        cancelledAt: null,
        lines: [{ lineNo: 1, qty: '12.500', item: { id: rod, name: 'Draft Rod', uomDecimals: 3 } }],
      });
      expect(await ledgerRows(created.id)).toEqual([]);
      expect((await admin.browser.get(`${BASE}/${created.id}`)).json()).toEqual(created);
      const [audit] = await audits('inventory.openingStock.create', created.id);
      expect(audit).toMatchObject({
        userId: admin.session.user.id,
        changes: { warehouseId: { to: kit.main }, lines: { to: [`${rod} 12.500`] } },
      });
    });

    it('edits a draft (full input); an unchanged save writes no audit row', async () => {
      const a = await kit.item('Edit A');
      const b = await kit.item('Edit B');
      const created = await draft([{ itemId: a, qty: '5' }]);
      const body = {
        documentDate: '2026-11-03',
        warehouseId: kit.yard,
        notes: '',
        lines: [
          { itemId: b, qty: '2' },
          { itemId: a, qty: '5' },
        ],
      };
      const edited = await patch(created.id, body);
      expectStatus(edited, 200);
      expect(openingStockSchema.parse(edited.json())).toMatchObject({
        documentDate: '2026-11-03',
        warehouse: { id: kit.yard },
        lines: [
          { lineNo: 1, item: { id: b }, qty: '2.000' },
          { lineNo: 2, item: { id: a }, qty: '5.000' },
        ],
      });
      expectStatus(await patch(created.id, body), 200);
      expect(await audits('inventory.openingStock.update', created.id)).toHaveLength(1);
    });

    it('keeps an item that was deactivated after it was saved on the draft', async () => {
      const kept = await kit.item('Kept Item');
      const created = await draft([{ itemId: kept, qty: '1' }]);
      expectStatus(await admin.browser.post(`/api/masters/items/${kept}/deactivate`), 200);
      const edited = await patch(created.id, {
        documentDate: '2026-11-02',
        warehouseId: kit.main,
        lines: [{ itemId: kept, qty: '3' }],
      });
      expectStatus(edited, 200);
      // …but posting is new stock work: the inactive item is refused then.
      const posted = await post(created.id);
      expect(posted.statusCode).toBe(400);
      expect(fieldsOf(posted)).toEqual([
        expect.objectContaining({ path: 'lines.0.itemId', code: 'reference_inactive' }),
      ]);
    });

    it('deletes a draft (204, audited); a deleted id is 404', async () => {
      const item = await kit.item('Delete Me');
      const created = await draft([{ itemId: item, qty: '1' }]);
      expect((await remove(created.id)).statusCode).toBe(204);
      expect((await admin.browser.get(`${BASE}/${created.id}`)).statusCode).toBe(404);
      expect(await audits('inventory.openingStock.delete', created.id)).toHaveLength(1);
    });
  });

  describe('line rules', () => {
    it("refuses another company's item and warehouse, inactive ones, and unknown ids", async () => {
      const foreignItem = await otherKit.item('Foreign');
      const inactiveItem = await kit.item('Old Item', { active: false });
      const inactiveWarehouse = await kit.warehouse('Closed Store', false);

      const foreign = await admin.browser.post(BASE, {
        documentDate: '2026-11-02',
        warehouseId: otherKit.main,
        lines: [{ itemId: foreignItem, qty: '1' }],
      });
      expect(foreign.statusCode).toBe(400);
      expect(fieldsOf(foreign)).toEqual([
        expect.objectContaining({ path: 'warehouseId', code: 'reference_not_found' }),
      ]);

      const foreignLine = await admin.browser.post(BASE, {
        documentDate: '2026-11-02',
        warehouseId: kit.main,
        lines: [
          { itemId: foreignItem, qty: '1' },
          { itemId: inactiveItem, qty: '1' },
        ],
      });
      expect(fieldsOf(foreignLine)).toEqual([
        expect.objectContaining({ path: 'lines.0.itemId', code: 'reference_not_found' }),
        expect.objectContaining({ path: 'lines.1.itemId', code: 'reference_inactive' }),
      ]);

      const closed = await admin.browser.post(BASE, {
        documentDate: '2026-11-02',
        warehouseId: inactiveWarehouse,
        lines: [{ itemId: await kit.item('Any'), qty: '1' }],
      });
      expect(fieldsOf(closed)).toEqual([
        expect.objectContaining({ path: 'warehouseId', code: 'reference_inactive' }),
      ]);
    });

    it('refuses the same item twice and more decimals than the unit allows', async () => {
      const bolts = await kit.item('Bolts', { uom: 'NOS' });
      const response = await admin.browser.post(BASE, {
        documentDate: '2026-11-02',
        warehouseId: kit.main,
        lines: [
          { itemId: bolts, qty: '1.5' },
          { itemId: bolts, qty: '2' },
        ],
      });
      expect(response.statusCode).toBe(400);
      expect(fieldsOf(response)).toEqual([
        expect.objectContaining({ path: 'lines.0.qty', code: 'too_many_decimals' }),
        expect.objectContaining({ path: 'lines.1.itemId', code: 'duplicate_item' }),
      ]);
    });

    it('validates the body with the shared schema (no lines, zero quantity)', async () => {
      const empty = await admin.browser.post(BASE, {
        documentDate: '2026-11-02',
        warehouseId: kit.main,
        lines: [],
      });
      expect(fieldsOf(empty).map((f) => f.path)).toEqual(['lines']);
      const zero = await admin.browser.post(BASE, {
        documentDate: '2026-11-02',
        warehouseId: kit.main,
        lines: [{ itemId: await kit.item('Zero'), qty: '0' }],
      });
      expect(fieldsOf(zero).map((f) => f.path)).toEqual(['lines.0.qty']);
    });
  });

  describe('posting', () => {
    it('posts: OPS number of the document month, stock IN, audited; then read-only', async () => {
      const first = await kit.item('Post A');
      const second = await kit.item('Post B');
      const nov = await draft([{ itemId: first, qty: '10' }], { documentDate: '2026-11-15' });
      const posted = await post(nov.id);
      expectStatus(posted, 200);
      const body = openingStockSchema.parse(posted.json());
      expect(body.status).toBe('POSTED');
      expect(body.number).toMatch(/^OPS-1126-\d{4}$/);
      expect(body.postedAt).not.toBeNull();
      expect(await balance(first, kit.main)).toBe('10.000');
      expect(await ledgerRows(nov.id)).toEqual([
        { qtyIn: '10.000', qtyOut: '0.000', date: '2026-11-15' },
      ]);
      expect(await audits('inventory.openingStock.post', nov.id)).toHaveLength(1);

      // A back-dated / next-month document takes its own month's series.
      const dec = await draft([{ itemId: second, qty: '1' }], { documentDate: '2026-12-01' });
      const decBody = openingStockSchema.parse((await post(dec.id)).json());
      expect(decBody.number).toBe('OPS-1226-0000');

      for (const response of [
        await post(nov.id),
        await patch(nov.id, {
          documentDate: '2026-11-15',
          warehouseId: kit.main,
          lines: [{ itemId: first, qty: '1' }],
        }),
        await remove(nov.id),
      ]) {
        expect(response.statusCode).toBe(409);
        expect(errorOf(response).code).toBe('not_allowed');
      }
    });

    it('numbers consecutively within a month and a refused post uses up no number', async () => {
      const a = await kit.item('Seq A');
      const b = await kit.item('Seq B');
      const one = openingStockSchema.parse(
        (
          await post((await draft([{ itemId: a, qty: '1' }], { documentDate: '2027-01-05' })).id)
        ).json(),
      );
      expect(one.number).toBe('OPS-0127-0000');
      // Refused: `a` already has opening stock in Main Store.
      const refused = await draft([{ itemId: a, qty: '1' }], { documentDate: '2027-01-06' });
      expect((await post(refused.id)).statusCode).toBe(400);
      const two = openingStockSchema.parse(
        (
          await post((await draft([{ itemId: b, qty: '1' }], { documentDate: '2027-01-07' })).id)
        ).json(),
      );
      expect(two.number).toBe('OPS-0127-0001');
    });
  });

  describe('one-time start balance per item + warehouse', () => {
    it('refuses an item that already has posted opening stock in that warehouse', async () => {
      const rod = await kit.item('Once Rod');
      const firstDoc = await kit.openingStock(kit.main, [{ itemId: rod, qty: '5' }]);
      const again = await draft([{ itemId: rod, qty: '7' }]);
      const refused = await post(again.id);
      expect(refused.statusCode).toBe(400);
      const [field] = fieldsOf(refused);
      expect(field).toMatchObject({ path: 'lines.0.itemId', code: 'opening_stock_exists' });
      expect(field?.message).toContain(firstDoc.number ?? 'missing');
      // Nothing of the refused post stays behind.
      expect(await ledgerRows(again.id)).toEqual([]);
      expect(await balance(rod, kit.main)).toBe('5.000');
      const reread = openingStockSchema.parse(
        (await admin.browser.get(`${BASE}/${again.id}`)).json(),
      );
      expect(reread).toMatchObject({ status: 'DRAFT', number: null });

      // Another warehouse is its own start balance.
      await kit.openingStock(kit.yard, [{ itemId: rod, qty: '3' }]);
      expect(await balance(rod, kit.yard)).toBe('3.000');
    });

    it('refuses an item that already moved in that warehouse (opening stock comes first)', async () => {
      const pipe = await kit.item('Moved Pipe');
      await kit.adjustment(kit.main, [{ itemId: pipe, qty: '4', direction: 'IN' }]);
      const late = await draft([{ itemId: pipe, qty: '10' }]);
      const refused = await post(late.id);
      expect(fieldsOf(refused)).toEqual([
        expect.objectContaining({ path: 'lines.0.itemId', code: 'stock_already_moved' }),
      ]);
    });

    it('allows a new opening stock once the earlier one is cancelled', async () => {
      const wire = await kit.item('Recount Wire');
      const wrong = await kit.openingStock(kit.main, [{ itemId: wire, qty: '50' }]);
      expectStatus(await cancel(wrong.id), 200);
      const right = await kit.openingStock(kit.main, [{ itemId: wire, qty: '40' }]);
      expect(right.status).toBe('POSTED');
      expect(await balance(wire, kit.main)).toBe('40.000');
    });

    it('lets only one of two concurrent posts of the same item + warehouse through', async () => {
      const sheet = await kit.item('Race Sheet');
      const one = await draft([{ itemId: sheet, qty: '1' }]);
      const two = await draft([{ itemId: sheet, qty: '2' }]);
      const results = await Promise.all([post(one.id), post(two.id)]);
      expect(results.map((r) => r.statusCode).sort()).toEqual([200, 400]);
      const refused = results.find((r) => r.statusCode === 400);
      if (!refused) throw new Error('expected one refused post');
      expect(fieldsOf(refused)[0]?.code).toBe('opening_stock_exists');
      expect(['1.000', '2.000']).toContain(await balance(sheet, kit.main));
    });
  });

  describe('cancelling', () => {
    it('reverses the stock with the original posting date, audited; twice is refused', async () => {
      const nut = await kit.item('Cancel Nut');
      const doc = await kit.openingStock(kit.main, [{ itemId: nut, qty: '8' }], '2026-11-04');
      const cancelled = await cancel(doc.id);
      expectStatus(cancelled, 200);
      expect(openingStockSchema.parse(cancelled.json())).toMatchObject({
        status: 'CANCELLED',
        number: doc.number,
      });
      expect(await balance(nut, kit.main)).toBe('0.000');
      expect(await ledgerRows(doc.id)).toEqual(
        expect.arrayContaining([
          { qtyIn: '8.000', qtyOut: '0.000', date: '2026-11-04' },
          { qtyIn: '0.000', qtyOut: '8.000', date: '2026-11-04' },
        ]),
      );
      expect(await audits('inventory.openingStock.cancel', doc.id)).toHaveLength(1);
      const again = await cancel(doc.id);
      expect(again.statusCode).toBe(409);
    });

    it('refuses to cancel a draft', async () => {
      const created = await draft([{ itemId: await kit.item('Draft Cancel'), qty: '1' }]);
      expect((await cancel(created.id)).statusCode).toBe(409);
    });

    it('refuses with insufficient_stock when the stock was already used', async () => {
      const glue = await kit.item('Used Glue');
      const doc = await kit.openingStock(kit.main, [{ itemId: glue, qty: '6' }]);
      await kit.adjustment(kit.main, [{ itemId: glue, qty: '2', direction: 'OUT' }]);
      const refused = await cancel(doc.id);
      expect(refused.statusCode).toBe(422);
      expect(errorOf(refused).code).toBe('insufficient_stock');
      const reread = openingStockSchema.parse(
        (await admin.browser.get(`${BASE}/${doc.id}`)).json(),
      );
      expect(reread.status).toBe('POSTED');
      expect(await balance(glue, kit.main)).toBe('4.000');
    });
  });

  describe('list and export', () => {
    it('filters by status, warehouse and dates; rejects a reversed date range', async () => {
      const item = await kit.item('List Item');
      const posted = await kit.openingStock(kit.yard, [{ itemId: item, qty: '1' }], '2026-10-10');
      const open = await draft([{ itemId: await kit.item('List Draft'), qty: '1' }], {
        documentDate: '2026-10-11',
        warehouseId: kit.yard,
      });
      const page = openingStockListResponseSchema.parse(
        (
          await admin.browser.get(
            `${BASE}?warehouseId=${kit.yard}&dateFrom=2026-10-01&dateTo=2026-10-31&sort=documentDate`,
          )
        ).json(),
      );
      expect(page.items.map((row) => row.id)).toEqual([posted.id, open.id]);
      const drafts = openingStockListResponseSchema.parse(
        (
          await admin.browser.get(`${BASE}?status=DRAFT&warehouseId=${kit.yard}&dateTo=2026-10-31`)
        ).json(),
      );
      expect(drafts.items.map((row) => row.id)).toEqual([open.id]);
      const search = openingStockListResponseSchema.parse(
        (await admin.browser.get(`${BASE}?q=${encodeURIComponent(posted.number ?? '')}`)).json(),
      );
      expect(search.items.map((row) => row.id)).toEqual([posted.id]);

      const reversed = await admin.browser.get(`${BASE}?dateFrom=2026-10-31&dateTo=2026-10-01`);
      expect(fieldsOf(reversed).map((f) => f.path)).toEqual(['dateTo']);
    });

    it('exports every row of the filters as Excel, audited', async () => {
      const response = await admin.browser.get(`${BASE}/export?status=POSTED`);
      expect(response.statusCode).toBe(200);
      expect(response.headers['content-type']).toMatch(/spreadsheetml\.sheet/);
      expect(response.headers['content-disposition']).toMatch(
        /attachment; filename="opening-stock-\d{4}-\d{2}-\d{2}\.xlsx"/,
      );
      const rows = await readXlsxRows(response.rawPayload);
      expect(rows[0]).toEqual(['Number', 'Date', 'Warehouse', 'Status', 'Notes']);
      expect(rows.slice(1).every((row) => row[3] === 'Posted')).toBe(true);
      const exports = await tdb.db
        .select()
        .from(auditLog)
        .where(eq(auditLog.action, 'inventory.openingStock.export'));
      expect(exports.length).toBeGreaterThan(0);
    });
  });

  describe('isolation and permissions', () => {
    it("never shows or touches another company's document (404)", async () => {
      const doc = await draft([{ itemId: await kit.item('Mine'), qty: '1' }]);
      const theirs = await otherKit.item('Theirs');
      for (const response of [
        await other.browser.get(`${BASE}/${doc.id}`),
        await post(doc.id, other),
        await cancel(doc.id, other),
        await remove(doc.id, other),
        await patch(
          doc.id,
          {
            documentDate: '2026-11-02',
            warehouseId: otherKit.main,
            lines: [{ itemId: theirs, qty: '1' }],
          },
          other,
        ),
      ]) {
        expect(response.statusCode).toBe(404);
      }
      const list = openingStockListResponseSchema.parse((await other.browser.get(BASE)).json());
      expect(list.items.map((row) => row.id)).not.toContain(doc.id);
      expect((await admin.browser.get(`${BASE}/${doc.id}`)).statusCode).toBe(200);
    });

    it('checks each action against its own permission', async () => {
      await addRole(admin, 'OS Viewer', ['inventory.openingStock.view']);
      await addRole(admin, 'OS Clerk', [
        'inventory.openingStock.view',
        'inventory.openingStock.create',
        'inventory.openingStock.edit',
      ]);
      const viewer = await signInWithRole(app, admin, 'OS Viewer');
      const clerk = await signInWithRole(app, admin, 'OS Clerk');
      const item = await kit.item('Perm Item');
      const body = {
        documentDate: '2026-11-02',
        warehouseId: kit.main,
        lines: [{ itemId: item, qty: '1' }],
      };

      expect((await viewer.browser.get(BASE)).statusCode).toBe(200);
      expect((await viewer.browser.post(BASE, body)).statusCode).toBe(403);
      expect((await viewer.browser.get(`${BASE}/export`)).statusCode).toBe(403);

      const created = await clerk.browser.post(BASE, body);
      expectStatus(created, 201);
      const { id } = openingStockSchema.parse(created.json());
      expect((await post(id, clerk)).statusCode).toBe(403);
      expectStatus(await post(id, admin), 200);
      expect((await cancel(id, clerk)).statusCode).toBe(403);
    });
  });
});
