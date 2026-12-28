/**
 * Bins end to end (REMAINING-WORK item 9): the bin master (CRUD, code unique per warehouse,
 * warehouse fixed, deactivate refused while it holds stock, options + usesBins, isolation, RLS,
 * permissions), the warehouse "Uses bins" switch rules, and bins on stock documents (required /
 * refused, bin-to-bin transfer, stock on hand and stock ledger by bin).
 */
import {
  binListResponseSchema,
  binOptionsResponseSchema,
  binSchema,
  openingStockSchema,
  stockLedgerResponseSchema,
  stockOnHandResponseSchema,
  stockTransferSchema,
  warehouseSchema,
  type Bin,
} from '@erp/shared';
import { and, eq, sql } from 'drizzle-orm';
import type { FastifyInstance } from 'fastify';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { bins, rolePermissions, roles } from '../../../db/schema/index.js';
import {
  acquireTestDatabase,
  DB_HOOK_TIMEOUT_MS,
  testDatabaseUrl,
  type TestDatabase,
} from '../../../db/testing/test-database.js';
import { withTenant } from '../../../core/tenant/with-tenant.js';
import { buildTestApp } from '../../../core/testing.js';
import {
  signInWithRole,
  signUpAdmin,
  type SignedInUser,
} from '../../settings/users/test-support.js';
import {
  ADJUSTMENT_URL,
  addRole,
  errorOf,
  expectStatus,
  fieldsOf,
  inventoryKit,
  OPENING_STOCK_URL,
  type InventoryKit,
} from '../test-support.js';

const BASE = '/api/inventory/bins';
const WAREHOUSES = '/api/masters/warehouses';
const TRANSFERS = '/api/inventory/stock-transfers';

const patch = (as: SignedInUser, url: string, payload: object) =>
  as.browser.request({ method: 'PATCH', url, payload });

describe.skipIf(testDatabaseUrl() === null)('bins (needs the test database)', () => {
  let tdb: TestDatabase;
  let app: FastifyInstance;
  let admin: SignedInUser;
  let other: SignedInUser;
  let kit: InventoryKit;
  let racks: string;
  let warehouseNo = 0;

  beforeAll(async () => {
    tdb = await acquireTestDatabase();
    app = await buildTestApp({ deps: { db: tdb.handle } });
    admin = await signUpAdmin(app, 'Bins Co');
    other = await signUpAdmin(app, 'Other Bins Co');
    kit = await inventoryKit(admin);
    racks = await binWarehouse('Racks');
  }, DB_HOOK_TIMEOUT_MS);

  afterAll(async () => {
    await app.close();
    await tdb.release();
  });

  /** A new (empty) warehouse with "Uses bins" on. */
  async function binWarehouse(name: string, as: SignedInUser = admin): Promise<string> {
    warehouseNo += 1;
    const response = await as.browser.post(WAREHOUSES, {
      code: `BW-${String(warehouseNo)}`,
      name,
      usesBins: true,
    });
    expectStatus(response, 201);
    return warehouseSchema.parse(response.json()).id;
  }

  async function createBin(
    warehouseId: string,
    code: string,
    as: SignedInUser = admin,
  ): Promise<Bin> {
    const response = await as.browser.post(BASE, { warehouseId, code, name: `Bin ${code}` });
    expectStatus(response, 201);
    return binSchema.parse(response.json());
  }

  async function postedOpening(
    warehouseId: string,
    lines: { itemId: string; qty: string; binId?: string | null }[],
  ) {
    const draft = await admin.browser.post(OPENING_STOCK_URL, {
      documentDate: '2026-12-01',
      warehouseId,
      lines,
    });
    expectStatus(draft, 201);
    const { id } = openingStockSchema.parse(draft.json());
    const posted = await admin.browser.post(`${OPENING_STOCK_URL}/${id}/post`);
    expectStatus(posted, 200);
    return openingStockSchema.parse(posted.json());
  }

  describe('bin master', () => {
    it('creates a bin (code upper-cased), unique per warehouse, same code in another warehouse', async () => {
      const bin = await createBin(racks, ' a-01-03 ');
      expect(bin).toMatchObject({ code: 'A-01-03', isActive: true, warehouse: { id: racks } });
      const duplicate = await admin.browser.post(BASE, {
        warehouseId: racks,
        code: 'A-01-03',
        name: 'Again',
      });
      expect(duplicate.statusCode).toBe(400);
      expect(fieldsOf(duplicate)[0]).toMatchObject({ path: 'code', code: 'duplicate' });
      const elsewhere = await binWarehouse('Second racks');
      await createBin(elsewhere, 'A-01-03');
    });

    it('keeps the warehouse on edit and lists / filters by warehouse', async () => {
      const bin = await createBin(racks, 'L-01');
      const moved = await patch(admin, `${BASE}/${bin.id}`, {
        warehouseId: kit.main,
        code: 'L-01',
        name: 'Moved',
      });
      expect(moved.statusCode).toBe(400);
      expect(fieldsOf(moved)[0]).toMatchObject({ path: 'warehouseId', code: 'warehouse_fixed' });
      const renamed = await patch(admin, `${BASE}/${bin.id}`, {
        warehouseId: racks,
        code: 'L-01',
        name: 'Renamed',
      });
      expectStatus(renamed, 200);
      expect(binSchema.parse(renamed.json()).name).toBe('Renamed');

      const list = binListResponseSchema.parse(
        (await admin.browser.get(`${BASE}?warehouseId=${racks}&q=L-01`)).json(),
      );
      expect(list.items.map((row) => row.id)).toEqual([bin.id]);
    });

    it('offers one warehouse’s active bins and tells whether it uses bins', async () => {
      const bin = await createBin(racks, 'O-01');
      const options = binOptionsResponseSchema.parse(
        (await admin.browser.get(`${BASE}/options?warehouseId=${racks}`)).json(),
      );
      expect(options.usesBins).toBe(true);
      expect(options.items.map((o) => o.id)).toContain(bin.id);
      const plain = binOptionsResponseSchema.parse(
        (await admin.browser.get(`${BASE}/options?warehouseId=${kit.main}`)).json(),
      );
      expect(plain).toEqual({ items: [], truncated: false, usesBins: false });
    });

    it('refuses to deactivate a bin that holds stock, allows it once empty', async () => {
      const bin = await createBin(racks, 'S-01');
      const rod = await kit.item('Bin stock rod');
      await postedOpening(racks, [{ itemId: rod, qty: '4', binId: bin.id }]);
      const refused = await admin.browser.post(`${BASE}/${bin.id}/deactivate`);
      expect(refused.statusCode).toBe(409);
      expect(errorOf(refused).code).toBe('not_allowed');

      const empty = await createBin(racks, 'S-02');
      expectStatus(await admin.browser.post(`${BASE}/${empty.id}/deactivate`), 200);
    });

    it('hides bins from another company (404, options empty) and Row-Level Security', async () => {
      const bin = await createBin(racks, 'X-01');
      expect((await other.browser.get(`${BASE}/${bin.id}`)).statusCode).toBe(404);
      expect(
        (
          await patch(other, `${BASE}/${bin.id}`, {
            warehouseId: racks,
            code: 'X-01',
            name: 'Hijack',
          })
        ).statusCode,
      ).toBe(404);
      expect((await other.browser.post(`${BASE}/${bin.id}/deactivate`)).statusCode).toBe(404);
      const list = binListResponseSchema.parse((await other.browser.get(BASE)).json());
      expect(list.items).toEqual([]);
      const options = binOptionsResponseSchema.parse(
        (await other.browser.get(`${BASE}/options?warehouseId=${racks}`)).json(),
      );
      expect(options).toEqual({ items: [], truncated: false, usesBins: false });
      // Creating a bin in another company's warehouse: that warehouse is "not found".
      const foreign = await other.browser.post(BASE, { warehouseId: racks, code: 'X', name: 'X' });
      expect(fieldsOf(foreign)[0]).toMatchObject({
        path: 'warehouseId',
        code: 'reference_not_found',
      });
      const seen = await withTenant(tdb.db, other.session.company.id, (t) =>
        t.tx.select().from(bins).where(eq(bins.id, bin.id)),
      );
      expect(seen).toEqual([]);
      const flags = await tdb.db.execute<{ relrowsecurity: boolean; relforcerowsecurity: boolean }>(
        sql`select relrowsecurity, relforcerowsecurity from pg_class where relname = 'bins'`,
      );
      expect([...flags]).toEqual([{ relrowsecurity: true, relforcerowsecurity: true }]);
    });

    it('checks each action against its own permission; Manager gets them all', async () => {
      await addRole(admin, 'Bin Viewer', ['inventory.bin.view']);
      const viewer = await signInWithRole(app, admin, 'Bin Viewer');
      expectStatus(await viewer.browser.get(BASE), 200);
      expect(
        (await viewer.browser.post(BASE, { warehouseId: racks, code: 'P-01', name: 'P' }))
          .statusCode,
      ).toBe(403);
      expect((await viewer.browser.get(`${BASE}/export`)).statusCode).toBe(403);
      const staff = await signInWithRole(app, admin, 'Staff');
      expect((await staff.browser.get(BASE)).statusCode).toBe(403);
      // The dropdown is for anyone signed in (stock screens).
      expectStatus(await staff.browser.get(`${BASE}/options?warehouseId=${racks}`), 200);

      const rows = await tdb.db
        .select({ permission: rolePermissions.permission })
        .from(rolePermissions)
        .innerJoin(roles, eq(roles.id, rolePermissions.roleId))
        .where(and(eq(roles.companyId, admin.session.company.id), eq(roles.name, 'Manager')));
      expect(rows.map((row) => row.permission)).toEqual(
        expect.arrayContaining([
          'inventory.bin.view',
          'inventory.bin.create',
          'inventory.bin.edit',
          'inventory.bin.deactivate',
          'inventory.bin.export',
        ]),
      );
    });
  });

  describe('warehouse "Uses bins" switch', () => {
    async function switchBins(id: string, usesBins: boolean) {
      const url = `${WAREHOUSES}/${id}`;
      const { code, name } = warehouseSchema.parse((await admin.browser.get(url)).json());
      return patch(admin, url, { code, name, usesBins });
    }

    /** The switch away from `usesBins` is refused and nothing changed. */
    async function expectFixed(id: string, usesBins: boolean) {
      const refused = await switchBins(id, !usesBins);
      expect(refused.statusCode, refused.body).toBe(400);
      expect(fieldsOf(refused)).toEqual([
        expect.objectContaining({ path: 'usesBins', code: 'warehouse_has_history' }),
      ]);
      const saved = await admin.browser.get(`${WAREHOUSES}/${id}`);
      expect(warehouseSchema.parse(saved.json()).usesBins).toBe(usesBins);
    }

    it('can be changed both ways while no stock ever moved (a draft moves none)', async () => {
      const id = await kit.warehouse('Never used');
      const draft = await admin.browser.post(OPENING_STOCK_URL, {
        documentDate: '2026-12-01',
        warehouseId: id,
        lines: [{ itemId: await kit.item('Never used rod'), qty: '1' }],
      });
      expectStatus(draft, 201);
      for (const usesBins of [true, false, true]) {
        const switched = await switchBins(id, usesBins);
        expectStatus(switched, 200);
        expect(warehouseSchema.parse(switched.json()).usesBins).toBe(usesBins);
      }
    });

    it('can no longer be turned on once stock moved, also after it went back to 0', async () => {
      const id = await kit.warehouse('Switch on');
      const rod = await kit.item('Switch rod');
      await kit.openingStock(id, [{ itemId: rod, qty: '1' }]);
      await expectFixed(id, false);
      const out = await kit.adjustment(id, [{ itemId: rod, qty: '1', direction: 'OUT' }]);
      await expectFixed(id, false);
      // The reason for the rule: cancelling the old document puts stock back where it was.
      expectStatus(await admin.browser.post(`${ADJUSTMENT_URL}/${out.id}/cancel`), 200);
      // The other fields can still be edited.
      const renamed = await patch(admin, `${WAREHOUSES}/${id}`, {
        code: 'SWITCH-ON',
        name: 'Renamed',
        usesBins: false,
      });
      expectStatus(renamed, 200);
    });

    it('can no longer be turned off once stock moved, also after it went back to 0', async () => {
      const id = await binWarehouse('Switch off');
      const bin = await createBin(id, 'F-01');
      const rod = await kit.item('Switch off rod');
      const opening = await postedOpening(id, [{ itemId: rod, qty: '2', binId: bin.id }]);
      await expectFixed(id, true);
      expectStatus(await admin.browser.post(`${OPENING_STOCK_URL}/${opening.id}/cancel`), 200);
      await expectFixed(id, true);
    });
  });

  describe('bins on stock documents', () => {
    it('opening stock: bin required in a bins warehouse, refused elsewhere (on draft save)', async () => {
      const rod = await kit.item('Doc rod');
      const missing = await admin.browser.post(OPENING_STOCK_URL, {
        documentDate: '2026-12-01',
        warehouseId: racks,
        lines: [{ itemId: rod, qty: '1' }],
      });
      expect(missing.statusCode).toBe(400);
      expect(fieldsOf(missing)[0]).toMatchObject({ path: 'lines.0.binId', code: 'bin_required' });
      const bin = await createBin(racks, 'D-01');
      const forbidden = await admin.browser.post(OPENING_STOCK_URL, {
        documentDate: '2026-12-01',
        warehouseId: kit.main,
        lines: [{ itemId: rod, qty: '1', binId: bin.id }],
      });
      expect(fieldsOf(forbidden)[0]).toMatchObject({
        path: 'lines.0.binId',
        code: 'bin_not_allowed',
      });
    });

    it('opening stock: one item in two bins, shown per bin in stock on hand and the ledger', async () => {
      const rod = await kit.item('Two bin rod');
      const b1 = await createBin(racks, 'T-01');
      const b2 = await createBin(racks, 'T-02');
      const posted = await postedOpening(racks, [
        { itemId: rod, qty: '5', binId: b1.id },
        { itemId: rod, qty: '7', binId: b2.id },
      ]);
      expect(posted.lines.map((l) => l.bin?.code)).toEqual(['T-01', 'T-02']);

      const onHand = stockOnHandResponseSchema.parse(
        (await admin.browser.get(`/api/inventory/stock-on-hand?q=Two bin rod&sort=bin`)).json(),
      );
      expect(onHand.items.map((row) => [row.bin?.code, row.qty])).toEqual([
        ['T-01', '5.000'],
        ['T-02', '7.000'],
      ]);
      const byBin = stockOnHandResponseSchema.parse(
        (await admin.browser.get(`/api/inventory/stock-on-hand?binId=${b2.id}`)).json(),
      );
      expect(byBin.items.map((row) => row.qty)).toEqual(['7.000']);

      const ledger = stockLedgerResponseSchema.parse(
        (
          await admin.browser.get(
            `/api/inventory/stock-ledger?itemId=${rod}&warehouseId=${racks}&binId=${b1.id}`,
          )
        ).json(),
      );
      expect(ledger.items.map((row) => [row.bin?.code, row.qtyIn])).toEqual([['T-01', '5.000']]);
      const wrong = await admin.browser.get(
        `/api/inventory/stock-ledger?itemId=${rod}&warehouseId=${kit.main}&binId=${b1.id}`,
      );
      expect(fieldsOf(wrong)[0]).toMatchObject({ path: 'binId' });
    });

    it('transfer: bin to bin inside one warehouse, same bin refused, same plain warehouse refused', async () => {
      const rod = await kit.item('Move rod');
      const from = await createBin(racks, 'M-01');
      const to = await createBin(racks, 'M-02');
      await postedOpening(racks, [{ itemId: rod, qty: '10', binId: from.id }]);

      const sameBin = await admin.browser.post(TRANSFERS, {
        documentDate: '2026-12-05',
        fromWarehouseId: racks,
        toWarehouseId: racks,
        lines: [{ itemId: rod, qty: '1', fromBinId: from.id, toBinId: from.id }],
      });
      expect(fieldsOf(sameBin)[0]).toMatchObject({ path: 'lines.0.toBinId', code: 'same_bin' });

      const samePlain = await admin.browser.post(TRANSFERS, {
        documentDate: '2026-12-05',
        fromWarehouseId: kit.main,
        toWarehouseId: kit.main,
        lines: [{ itemId: rod, qty: '1' }],
      });
      expect(fieldsOf(samePlain)[0]).toMatchObject({
        path: 'toWarehouseId',
        code: 'same_warehouse',
      });

      const draft = await admin.browser.post(TRANSFERS, {
        documentDate: '2026-12-05',
        fromWarehouseId: racks,
        toWarehouseId: racks,
        lines: [{ itemId: rod, qty: '4', fromBinId: from.id, toBinId: to.id }],
      });
      expectStatus(draft, 201);
      const { id } = stockTransferSchema.parse(draft.json());
      const posted = await admin.browser.post(`${TRANSFERS}/${id}/post`);
      expectStatus(posted, 200);
      const transfer = stockTransferSchema.parse(posted.json());
      expect(transfer.lines[0]).toMatchObject({
        fromBin: { code: 'M-01' },
        toBin: { code: 'M-02' },
      });
      const onHand = stockOnHandResponseSchema.parse(
        (await admin.browser.get(`/api/inventory/stock-on-hand?q=Move rod&sort=bin`)).json(),
      );
      expect(onHand.items.map((row) => [row.bin?.code, row.qty])).toEqual([
        ['M-01', '6.000'],
        ['M-02', '4.000'],
      ]);

      // Out of a bin that does not hold enough: refused per bin.
      const tooMuch = await admin.browser.post(TRANSFERS, {
        documentDate: '2026-12-06',
        fromWarehouseId: racks,
        toWarehouseId: racks,
        lines: [{ itemId: rod, qty: '5', fromBinId: to.id, toBinId: from.id }],
      });
      expectStatus(tooMuch, 201);
      const refused = await admin.browser.post(
        `${TRANSFERS}/${stockTransferSchema.parse(tooMuch.json()).id}/post`,
      );
      expect(refused.statusCode).toBe(422);
      expect(errorOf(refused).message).toContain('bin M-02');
    });

    it('transfer between warehouses: from bin required on the bins side, none on the other', async () => {
      const rod = await kit.item('Cross rod');
      const bin = await createBin(racks, 'C-01');
      await kit.openingStock(kit.main, [{ itemId: rod, qty: '3' }]);
      const missing = await admin.browser.post(TRANSFERS, {
        documentDate: '2026-12-05',
        fromWarehouseId: kit.main,
        toWarehouseId: racks,
        lines: [{ itemId: rod, qty: '1', fromBinId: bin.id }],
      });
      expect(fieldsOf(missing).map((f) => [f.path, f.code])).toEqual([
        ['lines.0.fromBinId', 'bin_not_allowed'],
        ['lines.0.toBinId', 'bin_required'],
      ]);
    });
  });
});
