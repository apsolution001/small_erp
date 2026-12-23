/**
 * Buying defaults of an item: default supplier and warehouse (same company, active when newly
 * chosen, a saved one that was deactivated later may stay, clearing) and the two quantities, whose
 * decimals must both fit the unit.
 */
import { and, eq } from 'drizzle-orm';
import type { FastifyInstance } from 'fastify';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { buildTestApp } from '../../../core/testing.js';
import { auditLog } from '../../../db/schema/index.js';
import {
  acquireTestDatabase,
  DB_HOOK_TIMEOUT_MS,
  testDatabaseUrl,
  type TestDatabase,
} from '../../../db/testing/test-database.js';
import {
  addSupplier,
  addWarehouse,
  createItem,
  deactivate,
  editItem,
  fieldsOf,
  patchItem,
  readItem,
  setUpItemCompany,
  tryCreateItem,
  UNKNOWN_ID,
  type ItemCompany,
} from './test-support.js';

describe.skipIf(testDatabaseUrl() === null)('item defaults (needs the test database)', () => {
  let tdb: TestDatabase;
  let app: FastifyInstance;
  let a: ItemCompany;
  let b: ItemCompany;

  beforeAll(async () => {
    tdb = await acquireTestDatabase();
    app = await buildTestApp({ deps: { db: tdb.handle } });
    a = await setUpItemCompany(app, 'Defaults A');
    b = await setUpItemCompany(app, 'Defaults B');
  }, DB_HOOK_TIMEOUT_MS);

  afterAll(async () => {
    await app.close();
    await tdb.release();
  });

  it('saves both by id, answers their code and name, and clears them again', async () => {
    const supplier = await addSupplier(a, 'SUP-1');
    const warehouse = await addWarehouse(a, 'WH-1');
    const item = await createItem(a, 'BOTH', {
      defaultSupplierId: supplier.id,
      defaultWarehouseId: warehouse.id,
    });
    expect(item.defaultSupplier).toEqual({
      id: supplier.id,
      code: 'SUP-1',
      name: 'Supplier SUP-1',
    });
    expect(item.defaultWarehouse).toEqual({ id: warehouse.id, code: 'WH-1', name: 'Store WH-1' });

    const cleared = await editItem(a, item, { defaultSupplierId: null, defaultWarehouseId: null });
    expect(cleared).toMatchObject({ defaultSupplier: null, defaultWarehouse: null });
    expect(await readItem(a, item.id)).toEqual(cleared);

    const [audit] = await tdb.db
      .select()
      .from(auditLog)
      .where(and(eq(auditLog.action, 'masters.item.update'), eq(auditLog.entityId, item.id)));
    expect(audit?.changes).toEqual({
      defaultSupplierId: { from: supplier.id, to: null },
      defaultWarehouseId: { from: warehouse.id, to: null },
    });
  });

  it("another company's records, and unknown ones, are not found: on create and on edit", async () => {
    const theirs = {
      defaultSupplierId: (await addSupplier(b, 'SUP-B')).id,
      defaultWarehouseId: (await addWarehouse(b, 'WH-B')).id,
    };
    const unknown = { defaultSupplierId: UNKNOWN_ID, defaultWarehouseId: UNKNOWN_ID };
    const item = await createItem(a, 'FOREIGN');
    for (const ids of [theirs, unknown]) {
      for (const response of [
        await tryCreateItem(a, 'FOREIGN-NEW', ids),
        await patchItem(a, item, ids),
      ]) {
        expect(response.statusCode, response.body).toBe(400);
        // Both at once, and nothing that names the other company's record.
        expect(fieldsOf(response)).toEqual([
          {
            path: 'defaultSupplierId',
            code: 'reference_not_found',
            message: 'Supplier not found. Choose one from the list.',
          },
          {
            path: 'defaultWarehouseId',
            code: 'reference_not_found',
            message: 'Warehouse not found. Choose one from the list.',
          },
        ]);
      }
    }
    expect(await readItem(a, item.id)).toEqual(item);
  });

  it('inactive: refused when newly chosen, kept when it was saved before', async () => {
    const supplier = await addSupplier(a, 'SUP-OLD');
    const warehouse = await addWarehouse(a, 'WH-OLD');
    const ids = { defaultSupplierId: supplier.id, defaultWarehouseId: warehouse.id };
    const saved = await createItem(a, 'HAS-OLD', ids);
    const other = await createItem(a, 'WANTS-OLD');
    await deactivate(a, 'suppliers', supplier.id);
    await deactivate(a, 'warehouses', warehouse.id);

    const renamed = await editItem(a, saved, { name: 'Still the same defaults' });
    expect(renamed.defaultSupplier?.id).toBe(supplier.id);
    expect(renamed.defaultWarehouse?.id).toBe(warehouse.id);

    const expected = [
      {
        path: 'defaultSupplierId',
        code: 'reference_inactive',
        message: 'Supplier SUP-OLD is inactive. Choose an active one.',
      },
      {
        path: 'defaultWarehouseId',
        code: 'reference_inactive',
        message: 'Warehouse WH-OLD is inactive. Choose an active one.',
      },
    ];
    expect(fieldsOf(await patchItem(a, other, ids))).toEqual(expected);
    expect(fieldsOf(await tryCreateItem(a, 'NEW-OLD', ids))).toEqual(expected);

    // Once cleared, the inactive ones can't be chosen again.
    const cleared = await editItem(a, renamed, {
      defaultSupplierId: null,
      defaultWarehouseId: null,
    });
    expect(fieldsOf(await patchItem(a, cleared, ids))).toEqual(expected);
  });

  it('reports the decimals of both quantities together, on create and on a unit change', async () => {
    const tooFine = [
      { path: 'reorderLevel', code: 'too_many_decimals', message: 'NOS allows no decimals.' },
      { path: 'minOrderQty', code: 'too_many_decimals', message: 'NOS allows no decimals.' },
    ];
    const quantities = { reorderLevel: '1.5', minOrderQty: '2.25' };
    expect(fieldsOf(await tryCreateItem(a, 'FINE', quantities))).toEqual(tooFine);

    const item = await createItem(a, 'FINE', { ...quantities, uomId: a.kg.id });
    expect(item).toMatchObject({ reorderLevel: '1.500', minOrderQty: '2.250' });
    expect(fieldsOf(await patchItem(a, item, { uomId: a.nos.id }))).toEqual(tooFine);
    expect(fieldsOf(await patchItem(a, item, { uomId: a.nos.id, reorderLevel: '2.000' }))).toEqual([
      tooFine[1],
    ]);
  });

  it('refuses a negative minimum order quantity', async () => {
    const response = await tryCreateItem(a, 'NEGATIVE', { minOrderQty: '-1' });
    expect(response.statusCode).toBe(400);
    expect(fieldsOf(response)).toEqual([expect.objectContaining({ path: 'minOrderQty' })]);
  });
});
