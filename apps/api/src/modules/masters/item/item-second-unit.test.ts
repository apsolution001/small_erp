/**
 * Second unit of an item (stock in NOS, bought or sold in BOX of 12): both fields or neither,
 * another active unit of the same company, a size that fits the main unit's decimals, clearing it,
 * and the audit rows. Lines entered in it: the `*-second-unit.test.ts` files of the documents.
 */
import type { Uom } from '@erp/shared';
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
import { addUnit } from '../../documents/second-unit.test-support.js';
import {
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

describe.skipIf(testDatabaseUrl() === null)('item second unit (needs the test database)', () => {
  let tdb: TestDatabase;
  let app: FastifyInstance;
  let a: ItemCompany;
  let b: ItemCompany;
  let box: Uom;
  let theirBox: Uom;

  beforeAll(async () => {
    tdb = await acquireTestDatabase();
    app = await buildTestApp({ deps: { db: tdb.handle } });
    a = await setUpItemCompany(app, 'Second Unit A');
    b = await setUpItemCompany(app, 'Second Unit B');
    box = await addUnit(a, 'BOX', 0);
    theirBox = await addUnit(b, 'BOX', 0);
  }, DB_HOOK_TIMEOUT_MS);

  afterAll(async () => {
    await app.close();
    await tdb.release();
  });

  const boxOf = (secondUomFactor: string) => ({ secondUomId: box.id, secondUomFactor });

  const updates = (itemId: string) =>
    tdb.db
      .select()
      .from(auditLog)
      .where(and(eq(auditLog.action, 'masters.item.update'), eq(auditLog.entityId, itemId)));

  it('saves the unit and its size, and answers them on the item', async () => {
    const item = await createItem(a, 'CLIP', boxOf('12'));
    expect(item).toMatchObject({
      uom: { id: a.nos.id },
      secondUom: { id: box.id, code: 'BOX', name: 'BOX unit', decimals: 0 },
      secondUomFactor: '12.000',
    });
    expect(await readItem(a, item.id)).toEqual(item);
    const [audit] = await tdb.db
      .select()
      .from(auditLog)
      .where(and(eq(auditLog.action, 'masters.item.create'), eq(auditLog.entityId, item.id)));
    expect(audit?.changes).toMatchObject({
      secondUomId: { to: box.id },
      secondUomFactor: { to: '12.000' },
    });
  });

  it('takes both or neither, and never the main unit: on create and on edit', async () => {
    const plain = await createItem(a, 'PLAIN');
    expect(plain).toMatchObject({ secondUom: null, secondUomFactor: null });
    for (const [second, path, message] of [
      [
        { secondUomId: box.id },
        'secondUomFactor',
        'Enter how many main units the second unit holds.',
      ],
      [{ secondUomFactor: '12' }, 'secondUomId', 'Choose the second unit.'],
      [
        { secondUomId: a.nos.id, secondUomFactor: '12' },
        'secondUomId',
        'Choose a unit other than the main unit.',
      ],
      [boxOf('0'), 'secondUomFactor', 'Enter a number above 0.'],
    ] as const) {
      for (const response of [
        await tryCreateItem(a, 'HALF', second),
        await patchItem(a, plain, second),
      ]) {
        expect(response.statusCode, response.body).toBe(400);
        expect(fieldsOf(response)).toEqual([expect.objectContaining({ path, message })]);
      }
    }
    expect(await readItem(a, plain.id)).toEqual(plain);

    // The main unit can't become the second one either.
    const clip = await createItem(a, 'SWAP', boxOf('12'));
    expect(fieldsOf(await patchItem(a, clip, { uomId: box.id }))).toEqual([
      expect.objectContaining({ path: 'secondUomId' }),
    ]);
  });

  it("another company's unit, and an unknown one, are not found", async () => {
    const item = await createItem(a, 'FOREIGN');
    for (const secondUomId of [theirBox.id, UNKNOWN_ID]) {
      const second = { secondUomId, secondUomFactor: '12' };
      for (const response of [
        await tryCreateItem(a, 'FOREIGN-NEW', second),
        await patchItem(a, item, second),
      ]) {
        expect(response.statusCode, response.body).toBe(400);
        expect(fieldsOf(response)).toEqual([
          {
            path: 'secondUomId',
            code: 'reference_not_found',
            message: 'Unit not found. Choose one from the list.',
          },
        ]);
      }
    }
    expect(await readItem(a, item.id)).toEqual(item);
  });

  it('inactive: refused when newly chosen, kept when it was saved before', async () => {
    const crate = await addUnit(a, 'CRATE', 0);
    const second = { secondUomId: crate.id, secondUomFactor: '48' };
    const saved = await createItem(a, 'HAS-OLD', second);
    const other = await createItem(a, 'WANTS-OLD');
    await deactivate(a, 'uoms', crate.id);

    const edited = await editItem(a, saved, { secondUomFactor: '50' });
    expect(edited).toMatchObject({ secondUom: { id: crate.id }, secondUomFactor: '50.000' });
    for (const response of [
      await tryCreateItem(a, 'NEW-OLD', second),
      await patchItem(a, other, second),
    ]) {
      expect(fieldsOf(response)).toEqual([
        {
          path: 'secondUomId',
          code: 'reference_inactive',
          message: 'Unit CRATE is inactive. Choose an active one.',
        },
      ]);
    }
  });

  it('the size has no more decimals than the main unit, also when that unit changes', async () => {
    const tooFine = [
      { path: 'secondUomFactor', code: 'too_many_decimals', message: 'NOS allows no decimals.' },
    ];
    expect(fieldsOf(await tryCreateItem(a, 'FINE', boxOf('12.5')))).toEqual(tooFine);

    const coil = await createItem(a, 'COIL', { uomId: a.kg.id, ...boxOf('12.5') });
    expect(coil.secondUomFactor).toBe('12.500');
    expect(fieldsOf(await patchItem(a, coil, { uomId: a.nos.id }))).toEqual(tooFine);
    const whole = await editItem(a, coil, { uomId: a.nos.id, secondUomFactor: '12.0' });
    expect(whole).toMatchObject({ uom: { id: a.nos.id }, secondUomFactor: '12.000' });
  });

  it('is changed and cleared with an audit row each; the same size again writes none', async () => {
    const item = await createItem(a, 'CHANGES', boxOf('12'));
    await editItem(a, item, { secondUomFactor: '12' });
    expect(await updates(item.id)).toEqual([]);

    const smaller = await editItem(a, item, { secondUomFactor: '10' });
    const cleared = await editItem(a, smaller, { secondUomId: null, secondUomFactor: null });
    expect(cleared).toMatchObject({ secondUom: null, secondUomFactor: null });
    expect(await readItem(a, item.id)).toEqual(cleared);

    const changes = (await updates(item.id)).map((row) => row.changes);
    expect(changes).toHaveLength(2);
    expect(changes).toEqual(
      expect.arrayContaining([
        { secondUomFactor: { from: '12.000', to: '10.000' } },
        {
          secondUomId: { from: box.id, to: null },
          secondUomFactor: { from: '10.000', to: null },
        },
      ]),
    );
  });
});
