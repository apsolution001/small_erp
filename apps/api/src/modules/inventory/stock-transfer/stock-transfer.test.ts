/**
 * Stock Transfer: draft life, the two-warehouse rule (differ, same company, active), line rules,
 * posting (STR number of the document month, OUT of FROM + IN to TO in one transaction), the
 * negative-stock block (nothing written, no number used), cancelling (reversal, blocked when the
 * moved stock was used), the stock ledger link, list filters, export, Row-Level Security and
 * cross-company isolation, permissions, audit rows and the ledger = balance rule.
 */
import {
  stockLedgerResponseSchema,
  stockTransferListResponseSchema,
  stockTransferSchema,
  type StockTransfer,
} from '@erp/shared';
import { and, eq, sql } from 'drizzle-orm';
import type { FastifyInstance } from 'fastify';
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import { readXlsxRows } from '../../../core/export/test-support.js';
import { balanceDrift } from '../../../core/stock/test-support.js';
import { buildTestApp } from '../../../core/testing.js';
import { withTenant } from '../../../core/tenant/with-tenant.js';
import {
  auditLog,
  rolePermissions,
  roles,
  stockBalances,
  stockLedger,
  stockTransferLines,
  stockTransfers,
} from '../../../db/schema/index.js';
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
  type InventoryKit,
  type LineBody,
} from '../test-support.js';

const BASE = '/api/inventory/stock-transfers';

describe.skipIf(testDatabaseUrl() === null)('stock transfer (needs the test database)', () => {
  let tdb: TestDatabase;
  let app: FastifyInstance;
  let admin: SignedInUser;
  let other: SignedInUser;
  let kit: InventoryKit;
  let otherKit: InventoryKit;

  beforeAll(async () => {
    tdb = await acquireTestDatabase();
    app = await buildTestApp({ deps: { db: tdb.handle } });
    admin = await signUpAdmin(app, 'Transfer Co');
    other = await signUpAdmin(app, 'Other Transfer Co');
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

  interface Overrides {
    fromWarehouseId?: string;
    toWarehouseId?: string;
    documentDate?: string;
    notes?: string;
  }

  function body(lines: LineBody[], overrides: Overrides = {}) {
    return {
      documentDate: overrides.documentDate ?? '2026-11-20',
      fromWarehouseId: overrides.fromWarehouseId ?? kit.main,
      toWarehouseId: overrides.toWarehouseId ?? kit.yard,
      notes: overrides.notes ?? '',
      lines,
    };
  }

  async function draft(lines: LineBody[], overrides: Overrides = {}): Promise<StockTransfer> {
    const response = await admin.browser.post(BASE, body(lines, overrides));
    expectStatus(response, 201);
    return stockTransferSchema.parse(response.json());
  }

  const post = (id: string, as: SignedInUser = admin) => as.browser.post(`${BASE}/${id}/post`);
  const cancel = (id: string, as: SignedInUser = admin) => as.browser.post(`${BASE}/${id}/cancel`);
  const patch = (id: string, payload: object, as: SignedInUser = admin) =>
    as.browser.request({ method: 'PATCH', url: `${BASE}/${id}`, payload });
  const remove = (id: string, as: SignedInUser = admin) =>
    as.browser.request({ method: 'DELETE', url: `${BASE}/${id}` });

  /** A POSTED transfer. */
  async function transfer(lines: LineBody[], overrides: Overrides = {}): Promise<StockTransfer> {
    const created = await draft(lines, overrides);
    const posted = await post(created.id);
    expectStatus(posted, 200);
    return stockTransferSchema.parse(posted.json());
  }

  async function balance(itemId: string, warehouseId: string): Promise<string> {
    const [row] = await tdb.db
      .select({ qty: stockBalances.qty })
      .from(stockBalances)
      .where(and(eq(stockBalances.itemId, itemId), eq(stockBalances.warehouseId, warehouseId)));
    return row?.qty ?? '0.000';
  }

  async function ledgerRowsOf(documentId: string) {
    return tdb.db
      .select({
        warehouseId: stockLedger.warehouseId,
        qtyIn: stockLedger.qtyIn,
        qtyOut: stockLedger.qtyOut,
        documentType: stockLedger.documentType,
        documentLineId: stockLedger.documentLineId,
        postingDate: stockLedger.postingDate,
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

  describe('drafts and header / line rules', () => {
    it('creates, edits and deletes a draft (audited); no stock moves', async () => {
      const a = await kit.item('Trf Draft A');
      const b = await kit.item('Trf Draft B');
      const created = await draft([{ itemId: a, qty: '3' }], { notes: 'To the yard' });
      expect(created).toMatchObject({
        status: 'DRAFT',
        number: null,
        notes: 'To the yard',
        fromWarehouse: { id: kit.main, name: 'Main Store' },
        toWarehouse: { id: kit.yard, name: 'Yard' },
        lines: [{ lineNo: 1, qty: '3.000', item: { id: a } }],
      });
      const edited = await patch(
        created.id,
        body(
          [
            { itemId: a, qty: '1' },
            { itemId: b, qty: '2.5' },
          ],
          { fromWarehouseId: kit.yard, toWarehouseId: kit.main },
        ),
      );
      expectStatus(edited, 200);
      expect(stockTransferSchema.parse(edited.json())).toMatchObject({
        fromWarehouse: { id: kit.yard },
        toWarehouse: { id: kit.main },
        lines: [
          { lineNo: 1, qty: '1.000', item: { id: a } },
          { lineNo: 2, qty: '2.500', item: { id: b } },
        ],
      });
      expect(await ledgerRowsOf(created.id)).toEqual([]);
      expect((await remove(created.id)).statusCode).toBe(204);
      expect((await admin.browser.get(`${BASE}/${created.id}`)).statusCode).toBe(404);
      expect(await audits('inventory.stockTransfer.create', created.id)).toHaveLength(1);
      expect(await audits('inventory.stockTransfer.update', created.id)).toHaveLength(1);
      expect(await audits('inventory.stockTransfer.delete', created.id)).toHaveLength(1);
    });

    it('an unchanged save writes nothing and adds no audit row', async () => {
      const item = await kit.item('Trf Same Save');
      const created = await draft([{ itemId: item, qty: '2' }]);
      expectStatus(await patch(created.id, body([{ itemId: item, qty: '2.000' }])), 200);
      expect(await audits('inventory.stockTransfer.update', created.id)).toHaveLength(0);
    });

    it('requires both warehouses, at least one line and a quantity above 0', async () => {
      const item = await kit.item('Trf Shape');
      const response = await admin.browser.post(BASE, {
        documentDate: '2026-11-20',
        fromWarehouseId: '',
        lines: [{ itemId: item, qty: '0' }],
      });
      expect(response.statusCode).toBe(400);
      expect(fieldsOf(response).map((f) => f.path)).toEqual(
        expect.arrayContaining(['fromWarehouseId', 'toWarehouseId', 'lines.0.qty']),
      );
      const noLines = await admin.browser.post(BASE, body([]));
      expect(fieldsOf(noLines).map((f) => f.path)).toEqual(['lines']);
    });

    // Since bins (migration 0032) the database allows the same warehouse on both sides: a bin-to-bin
    // move inside a warehouse that uses bins is a transfer (covered in core/stock/bin-stock.test.ts).
    // For a warehouse without bins the service refuses it.
    it('refuses the same warehouse on both sides when the warehouse has no bins', async () => {
      const item = await kit.item('Trf Same Wh');
      const response = await admin.browser.post(
        BASE,
        body([{ itemId: item, qty: '1' }], { toWarehouseId: kit.main }),
      );
      expect(response.statusCode).toBe(400);
      expect(fieldsOf(response)).toEqual([
        expect.objectContaining({ path: 'toWarehouseId', code: 'same_warehouse' }),
      ]);
      const created = await draft([{ itemId: item, qty: '1' }]);
      const edit = await patch(
        created.id,
        body([{ itemId: item, qty: '1' }], { fromWarehouseId: kit.yard }),
      );
      expect(fieldsOf(edit)).toEqual([
        expect.objectContaining({ path: 'toWarehouseId', code: 'same_warehouse' }),
      ]);
    });

    it("refuses inactive and another company's warehouses and items", async () => {
      const item = await kit.item('Trf Refs');
      const shut = await kit.warehouse('Trf Shut', false);
      const inactive = await admin.browser.post(
        BASE,
        body([{ itemId: item, qty: '1' }], { toWarehouseId: shut }),
      );
      expect(fieldsOf(inactive)).toEqual([
        expect.objectContaining({ path: 'toWarehouseId', code: 'reference_inactive' }),
      ]);
      const foreign = await admin.browser.post(
        BASE,
        body([{ itemId: item, qty: '1' }], { fromWarehouseId: otherKit.main }),
      );
      expect(fieldsOf(foreign)).toEqual([
        expect.objectContaining({ path: 'fromWarehouseId', code: 'reference_not_found' }),
      ]);
      const foreignItem = await admin.browser.post(
        BASE,
        body([{ itemId: await otherKit.item('Trf Foreign Item'), qty: '1' }]),
      );
      expect(fieldsOf(foreignItem)).toEqual([
        expect.objectContaining({ path: 'lines.0.itemId', code: 'reference_not_found' }),
      ]);
    });

    it('refuses the same item on two lines and more decimals than the unit allows', async () => {
      const item = await kit.item('Trf Twice');
      const boxes = await kit.item('Trf Boxes', { uom: 'NOS' });
      const response = await admin.browser.post(
        BASE,
        body([
          { itemId: item, qty: '1' },
          { itemId: item, qty: '2' },
          { itemId: boxes, qty: '0.5' },
        ]),
      );
      expect(response.statusCode).toBe(400);
      expect(fieldsOf(response)).toEqual([
        expect.objectContaining({ path: 'lines.1.itemId', code: 'duplicate_item' }),
        expect.objectContaining({ path: 'lines.2.qty', code: 'too_many_decimals' }),
      ]);
    });

    it('ignores a company_id sent in the body', async () => {
      const item = await kit.item('Trf Body Company');
      const response = await admin.browser.post(BASE, {
        ...body([{ itemId: item, qty: '1' }]),
        companyId: other.session.company.id,
        company_id: other.session.company.id,
      });
      expectStatus(response, 201);
      const { id } = stockTransferSchema.parse(response.json());
      const [row] = await tdb.db
        .select({ companyId: stockTransfers.companyId })
        .from(stockTransfers)
        .where(eq(stockTransfers.id, id));
      expect(row?.companyId).toBe(admin.session.company.id);
    });
  });

  describe('posting', () => {
    it('moves stock OUT of FROM and IN to TO with an STR number of the document month', async () => {
      const rod = await kit.item('Trf Rod');
      const bolt = await kit.item('Trf Bolt', { uom: 'NOS' });
      await kit.openingStock(kit.main, [
        { itemId: rod, qty: '10' },
        { itemId: bolt, qty: '50' },
      ]);
      const created = await draft(
        [
          { itemId: rod, qty: '4.25' },
          { itemId: bolt, qty: '20' },
        ],
        { documentDate: '2026-11-21' },
      );
      const posted = await post(created.id);
      expectStatus(posted, 200);
      const result = stockTransferSchema.parse(posted.json());
      expect(result.status).toBe('POSTED');
      expect(result.number).toMatch(/^STR-1126-\d{4}$/);
      expect(result.postedAt).not.toBeNull();
      expect(await balance(rod, kit.main)).toBe('5.750');
      expect(await balance(rod, kit.yard)).toBe('4.250');
      expect(await balance(bolt, kit.main)).toBe('30.000');
      expect(await balance(bolt, kit.yard)).toBe('20.000');

      const rows = await ledgerRowsOf(created.id);
      expect(rows).toHaveLength(4);
      const rodLine = result.lines[0]?.id;
      expect(rows).toEqual(
        expect.arrayContaining([
          {
            warehouseId: kit.main,
            qtyIn: '0.000',
            qtyOut: '4.250',
            documentType: 'stockTransfer',
            documentLineId: rodLine,
            postingDate: '2026-11-21',
          },
          {
            warehouseId: kit.yard,
            qtyIn: '4.250',
            qtyOut: '0.000',
            documentType: 'stockTransfer',
            documentLineId: rodLine,
            postingDate: '2026-11-21',
          },
        ]),
      );
      expect(await audits('inventory.stockTransfer.post', created.id)).toHaveLength(1);

      for (const response of [
        await post(created.id),
        await patch(created.id, body([{ itemId: rod, qty: '1' }])),
        await remove(created.id),
      ]) {
        expect(response.statusCode).toBe(409);
      }
    });

    it('numbers per month from 0000, by the document date', async () => {
      const item = await kit.item('Trf Numbered');
      await kit.openingStock(kit.main, [{ itemId: item, qty: '10' }], '2026-11-01');
      const first = await transfer([{ itemId: item, qty: '1' }], { documentDate: '2027-03-05' });
      const second = await transfer([{ itemId: item, qty: '1' }], { documentDate: '2027-03-06' });
      const backDated = await transfer([{ itemId: item, qty: '1' }], {
        documentDate: '2027-01-31',
      });
      expect([first.number, second.number, backDated.number]).toEqual([
        'STR-0327-0000',
        'STR-0327-0001',
        'STR-0127-0000',
      ]);
    });

    it('blocks a transfer that would make FROM negative: nothing written, no number used', async () => {
      const scarce = await kit.item('Trf Scarce');
      const plenty = await kit.item('Trf Plenty');
      await kit.openingStock(kit.main, [
        { itemId: scarce, qty: '3' },
        { itemId: plenty, qty: '100' },
      ]);
      const tooMuch = await draft(
        [
          { itemId: plenty, qty: '10' },
          { itemId: scarce, qty: '3.5' },
        ],
        { documentDate: '2027-04-02' },
      );
      const refused = await post(tooMuch.id);
      expect(refused.statusCode).toBe(422);
      const error = errorOf(refused);
      expect(error.code).toBe('insufficient_stock');
      expect(error.message).toContain('Only 3');
      expect(error.message).toContain('Main Store');
      expect(error.details?.shortages).toEqual([
        expect.objectContaining({
          itemId: scarce,
          warehouseId: kit.main,
          available: '3.000',
          requested: '3.500',
          paths: ['lines.1'],
        }),
      ]);
      // The whole post rolled back: the line that fitted moved nothing either.
      expect(await ledgerRowsOf(tooMuch.id)).toEqual([]);
      expect(await balance(plenty, kit.main)).toBe('100.000');
      expect(await balance(plenty, kit.yard)).toBe('0.000');
      expect(await balance(scarce, kit.main)).toBe('3.000');
      const reread = stockTransferSchema.parse(
        (await admin.browser.get(`${BASE}/${tooMuch.id}`)).json(),
      );
      expect(reread).toMatchObject({ status: 'DRAFT', number: null });

      const fits = await transfer([{ itemId: scarce, qty: '3' }], { documentDate: '2027-04-03' });
      expect(fits.number).toBe('STR-0427-0000');
      expect(await balance(scarce, kit.main)).toBe('0.000');
      expect(await balance(scarce, kit.yard)).toBe('3.000');
    });

    it('blocks moving an item that has no stock in FROM, even if TO has plenty', async () => {
      const item = await kit.item('Trf Wrong Side');
      await kit.openingStock(kit.yard, [{ itemId: item, qty: '50' }]);
      const created = await draft([{ itemId: item, qty: '1' }]);
      const refused = await post(created.id);
      expect(refused.statusCode).toBe(422);
      expect(errorOf(refused).code).toBe('insufficient_stock');
      expect(await balance(item, kit.yard)).toBe('50.000');
    });

    it('two concurrent posts of the last stock: exactly one wins', async () => {
      const item = await kit.item('Trf Race');
      await kit.openingStock(kit.main, [{ itemId: item, qty: '5' }]);
      const a = await draft([{ itemId: item, qty: '4' }]);
      const b = await draft([{ itemId: item, qty: '4' }]);
      const results = await Promise.all([post(a.id), post(b.id)]);
      expect(results.map((r) => r.statusCode).sort()).toEqual([200, 422]);
      expect(await balance(item, kit.main)).toBe('1.000');
      expect(await balance(item, kit.yard)).toBe('4.000');
    });

    it('refuses to post when a warehouse was deactivated after the draft was saved', async () => {
      const item = await kit.item('Trf Late Shut');
      const target = await kit.warehouse('Trf Closing Soon');
      await kit.openingStock(kit.main, [{ itemId: item, qty: '5' }]);
      const created = await draft([{ itemId: item, qty: '1' }], { toWarehouseId: target });
      expectStatus(await admin.browser.post(`/api/masters/warehouses/${target}/deactivate`), 200);
      const refused = await post(created.id);
      expect(refused.statusCode).toBe(400);
      expect(fieldsOf(refused)).toEqual([
        expect.objectContaining({ path: 'toWarehouseId', code: 'reference_inactive' }),
      ]);
      expect(await ledgerRowsOf(created.id)).toEqual([]);
    });
  });

  describe('cancelling', () => {
    it('reverses both rows of every line (stock back to FROM), audited', async () => {
      const item = await kit.item('Trf Cancel');
      await kit.openingStock(kit.main, [{ itemId: item, qty: '10' }]);
      const done = await transfer([{ itemId: item, qty: '6' }]);
      expect(await balance(item, kit.main)).toBe('4.000');
      const cancelled = await cancel(done.id);
      expectStatus(cancelled, 200);
      const result = stockTransferSchema.parse(cancelled.json());
      expect(result).toMatchObject({ status: 'CANCELLED', number: done.number });
      expect(result.cancelledAt).not.toBeNull();
      expect(await balance(item, kit.main)).toBe('10.000');
      expect(await balance(item, kit.yard)).toBe('0.000');
      // Append-only: 2 posted rows + 2 reversal rows, netting to zero per warehouse.
      const rows = await ledgerRowsOf(done.id);
      expect(rows).toHaveLength(4);
      expect(await audits('inventory.stockTransfer.cancel', done.id)).toHaveLength(1);
      expect((await cancel(done.id)).statusCode).toBe(409);
    });

    it('refuses to cancel when the moved stock was already used in TO', async () => {
      const item = await kit.item('Trf Used');
      await kit.openingStock(kit.main, [{ itemId: item, qty: '5' }]);
      const done = await transfer([{ itemId: item, qty: '5' }]);
      await kit.adjustment(kit.yard, [{ itemId: item, qty: '2', direction: 'OUT' }]);
      const refused = await cancel(done.id);
      expect(refused.statusCode).toBe(422);
      const error = errorOf(refused);
      expect(error.code).toBe('insufficient_stock');
      expect(error.details?.shortages).toEqual([
        expect.objectContaining({ itemId: item, warehouseId: kit.yard, available: '3.000' }),
      ]);
      expect(await balance(item, kit.main)).toBe('0.000');
      expect(await balance(item, kit.yard)).toBe('3.000');
      const reread = stockTransferSchema.parse(
        (await admin.browser.get(`${BASE}/${done.id}`)).json(),
      );
      expect(reread.status).toBe('POSTED');
    });

    it('refuses to cancel a draft', async () => {
      const created = await draft([{ itemId: await kit.item('Trf Draft Cancel'), qty: '1' }]);
      expect((await cancel(created.id)).statusCode).toBe(409);
    });
  });

  describe('stock ledger', () => {
    it('shows the transfer number on both rows', async () => {
      const item = await kit.item('Trf Ledger');
      await kit.openingStock(kit.main, [{ itemId: item, qty: '8' }], '2026-11-02');
      const done = await transfer([{ itemId: item, qty: '3' }], { documentDate: '2026-11-22' });
      const ledger = stockLedgerResponseSchema.parse(
        (await admin.browser.get(`/api/inventory/stock-ledger?itemId=${item}`)).json(),
      );
      const rows = ledger.items.filter((row) => row.documentType === 'stockTransfer');
      expect(rows).toHaveLength(2);
      for (const row of rows) {
        expect(row).toMatchObject({ documentId: done.id, documentNumber: done.number });
      }
      expect(ledger.items.at(-1)?.balance).toBe('8.000');
    });
  });

  describe('list, export, isolation, permissions', () => {
    it('filters by status, FROM, TO and dates; exports with labels, audited', async () => {
      const item = await kit.item('Trf Listed');
      const dock = await kit.warehouse('Trf Dock');
      await kit.openingStock(dock, [{ itemId: item, qty: '5' }]);
      const listed = await transfer([{ itemId: item, qty: '1' }], {
        fromWarehouseId: dock,
        toWarehouseId: kit.yard,
        documentDate: '2026-09-15',
      });
      const page = stockTransferListResponseSchema.parse(
        (
          await admin.browser.get(
            `${BASE}?status=POSTED&fromWarehouseId=${dock}&toWarehouseId=${kit.yard}&dateFrom=2026-09-01&dateTo=2026-09-30`,
          )
        ).json(),
      );
      expect(page.items.map((row) => row.id)).toEqual([listed.id]);
      expect(page.items[0]).toMatchObject({
        fromWarehouse: { id: dock, name: 'Trf Dock' },
        toWarehouse: { id: kit.yard },
      });
      const wrongSide = stockTransferListResponseSchema.parse(
        (await admin.browser.get(`${BASE}?toWarehouseId=${dock}`)).json(),
      );
      expect(wrongSide.items.map((row) => row.id)).not.toContain(listed.id);
      const search = stockTransferListResponseSchema.parse(
        (await admin.browser.get(`${BASE}?q=${listed.number ?? 'missing'}`)).json(),
      );
      expect(search.items.map((row) => row.id)).toEqual([listed.id]);

      const exported = await admin.browser.get(`${BASE}/export?fromWarehouseId=${dock}`);
      expect(exported.statusCode).toBe(200);
      expect(exported.headers['content-type']).toMatch(/spreadsheetml\.sheet/);
      expect(exported.headers['content-disposition']).toMatch(
        /attachment; filename="stock-transfers-\d{4}-\d{2}-\d{2}\.xlsx"/,
      );
      const rows = await readXlsxRows(exported.rawPayload);
      expect(rows[0]).toEqual([
        'Number',
        'Date',
        'From warehouse',
        'To warehouse',
        'Status',
        'Notes',
      ]);
      expect(rows.slice(1).map((row) => row[0])).toContain(listed.number ?? 'missing');
      expect(rows.slice(1).every((row) => row[2]?.includes('Trf Dock'))).toBe(true);
      expect(rows.slice(1).map((row) => row[4])).toContain('Posted');
      const exports = await tdb.db
        .select()
        .from(auditLog)
        .where(eq(auditLog.action, 'inventory.stockTransfer.export'));
      expect(exports).toHaveLength(1);

      const badRange = await admin.browser.get(`${BASE}?dateFrom=2026-10-01&dateTo=2026-09-01`);
      expect(fieldsOf(badRange)).toEqual([expect.objectContaining({ path: 'dateTo' })]);
    });

    it("never shows or touches another company's transfer (404)", async () => {
      const item = await kit.item('Trf Mine');
      await kit.openingStock(kit.main, [{ itemId: item, qty: '5' }]);
      const mineDraft = await draft([{ itemId: item, qty: '1' }]);
      const minePosted = await transfer([{ itemId: item, qty: '1' }]);
      const theirs = await otherKit.item('Trf Theirs');
      const otherBody = {
        ...body([{ itemId: theirs, qty: '1' }]),
        fromWarehouseId: otherKit.main,
        toWarehouseId: otherKit.yard,
      };
      for (const response of [
        await other.browser.get(`${BASE}/${mineDraft.id}`),
        await post(mineDraft.id, other),
        await remove(mineDraft.id, other),
        await patch(mineDraft.id, otherBody, other),
        await cancel(minePosted.id, other),
      ]) {
        expect(response.statusCode).toBe(404);
      }
      const list = stockTransferListResponseSchema.parse((await other.browser.get(BASE)).json());
      expect(list.items.map((row) => row.id)).not.toContain(mineDraft.id);
      expect(list.items.map((row) => row.id)).not.toContain(minePosted.id);
      const exported = await readXlsxRows((await other.browser.get(`${BASE}/export`)).rawPayload);
      expect(exported.map((row) => row[0])).not.toContain(minePosted.number ?? 'missing');
      // Still posted and still a draft: B touched nothing.
      expect(await balance(item, kit.yard)).toBe('1.000');

      // The same number works in both companies (per-company series).
      const theirsStock = await otherKit.item('Trf Theirs Stock');
      await otherKit.openingStock(otherKit.main, [{ itemId: theirsStock, qty: '2' }]);
      const mineMay = await transfer([{ itemId: item, qty: '1' }], {
        documentDate: '2027-05-10',
      });
      const created = await other.browser.post(BASE, {
        ...body([{ itemId: theirsStock, qty: '1' }], { documentDate: '2027-05-10' }),
        fromWarehouseId: otherKit.main,
        toWarehouseId: otherKit.yard,
      });
      expectStatus(created, 201);
      const theirsPosted = await post(stockTransferSchema.parse(created.json()).id, other);
      expectStatus(theirsPosted, 200);
      expect(stockTransferSchema.parse(theirsPosted.json()).number).toBe(mineMay.number);
    });

    it('Row-Level Security hides the tables from another tenant transaction', async () => {
      const item = await kit.item('Trf RLS');
      const created = await draft([{ itemId: item, qty: '1' }]);
      const flags = await tdb.db.execute<{
        relname: string;
        relrowsecurity: boolean;
        relforcerowsecurity: boolean;
      }>(sql`select relname, relrowsecurity, relforcerowsecurity from pg_class
             where relname in ('stock_transfers', 'stock_transfer_lines') order by relname`);
      expect([...flags]).toEqual([
        { relname: 'stock_transfer_lines', relrowsecurity: true, relforcerowsecurity: true },
        { relname: 'stock_transfers', relrowsecurity: true, relforcerowsecurity: true },
      ]);
      const seen = await withTenant(tdb.db, other.session.company.id, async (t) => ({
        headers: await t.tx.select().from(stockTransfers).where(eq(stockTransfers.id, created.id)),
        lines: await t.tx
          .select()
          .from(stockTransferLines)
          .where(eq(stockTransferLines.documentId, created.id)),
      }));
      expect(seen).toEqual({ headers: [], lines: [] });
    });

    it('checks each action against its own permission', async () => {
      await addRole(admin, 'Trf Clerk', [
        'inventory.stockTransfer.view',
        'inventory.stockTransfer.create',
      ]);
      const clerk = await signInWithRole(app, admin, 'Trf Clerk');
      const item = await kit.item('Trf Perm');
      await kit.openingStock(kit.main, [{ itemId: item, qty: '5' }]);
      const created = await clerk.browser.post(BASE, body([{ itemId: item, qty: '1' }]));
      expectStatus(created, 201);
      const { id } = stockTransferSchema.parse(created.json());
      expect((await patch(id, body([{ itemId: item, qty: '2' }]), clerk)).statusCode).toBe(403);
      expect((await remove(id, clerk)).statusCode).toBe(403);
      expect((await post(id, clerk)).statusCode).toBe(403);
      expect((await clerk.browser.get(`${BASE}/export`)).statusCode).toBe(403);
      expectStatus(await post(id), 200);
      expect((await cancel(id, clerk)).statusCode).toBe(403);

      const staff = await signInWithRole(app, admin, 'Staff');
      expect((await staff.browser.get(BASE)).statusCode).toBe(403);
      expect((await staff.browser.get(`${BASE}/${id}`)).statusCode).toBe(403);
    });

    it('gives the default Manager role every stock transfer permission', async () => {
      const rows = await tdb.db
        .select({ permission: rolePermissions.permission })
        .from(rolePermissions)
        .innerJoin(roles, eq(roles.id, rolePermissions.roleId))
        .where(and(eq(roles.companyId, admin.session.company.id), eq(roles.name, 'Manager')));
      expect(rows.map((row) => row.permission)).toEqual(
        expect.arrayContaining([
          'inventory.stockTransfer.view',
          'inventory.stockTransfer.create',
          'inventory.stockTransfer.edit',
          'inventory.stockTransfer.post',
          'inventory.stockTransfer.cancel',
          'inventory.stockTransfer.export',
        ]),
      );
    });
  });
});
