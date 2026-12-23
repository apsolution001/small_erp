/**
 * GST rate and tax type of an item (owner, 2026-12-23): 12% and 28% can't be newly chosen but stay
 * on an item saved with them; 40% is a current rate, also on a document line; only a Taxable item
 * has a rate above 0.
 */
import { ITEM_TAX_TYPES, itemSchema, quotationSchema, type ItemTaxType } from '@erp/shared';
import type { FastifyInstance, LightMyRequestResponse } from 'fastify';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { buildTestApp } from '../../../core/testing.js';
import {
  acquireTestDatabase,
  DB_HOOK_TIMEOUT_MS,
  testDatabaseUrl,
  type TestDatabase,
} from '../../../db/testing/test-database.js';
import { quotationInput, QUOTATIONS_URL } from '../../sales/quotation/test-support.js';
import { setUpSalesCompany } from '../../sales/sales-common/test-support.js';
import {
  createItem,
  editItem,
  expectStatus,
  fieldsOf,
  insertOldRateItem,
  patchItem,
  readItem,
  setUpItemCompany,
  tryCreateItem,
  type ItemCompany,
} from './test-support.js';

const RATE_ENDED = {
  path: 'gstRate',
  code: 'gst_rate_ended',
  message: 'The 12% and 28% GST rates ended on 22 September 2025. Choose 0, 5, 18 or 40.',
};
const NOT_TAXABLE: ItemTaxType[] = ['NIL_RATED', 'EXEMPT', 'NON_GST'];

function expectRefused(response: LightMyRequestResponse, field: object): void {
  expect(response.statusCode, response.body).toBe(400);
  expect(fieldsOf(response)).toEqual([field]);
}

describe.skipIf(testDatabaseUrl() === null)('item GST rules (needs the test database)', () => {
  let tdb: TestDatabase;
  let app: FastifyInstance;
  let co: ItemCompany;

  beforeAll(async () => {
    tdb = await acquireTestDatabase();
    app = await buildTestApp({ deps: { db: tdb.handle } });
    co = await setUpItemCompany(app, 'GST Items Co');
  }, DB_HOOK_TIMEOUT_MS);

  afterAll(async () => {
    await app.close();
    await tdb.release();
  });

  const oldItem = (code: string, gstRate: 12 | 28) =>
    insertOldRateItem(tdb.db, co.admin, { code, uomId: co.nos.id, gstRate });

  describe('GST rates', () => {
    it.each([0, 5, 18, 40])('a new item takes %i%%', async (gstRate) => {
      expect((await createItem(co, `RATE-${gstRate}`, { gstRate })).gstRate).toBe(gstRate);
    });

    it.each([12, 28])('a new item is refused %i%%', async (gstRate) => {
      expectRefused(await tryCreateItem(co, `ENDED-${gstRate}`, { gstRate }), RATE_ENDED);
    });

    it.each([12, 28] as const)('an item saved with %i%% keeps it on other edits', async (rate) => {
      const item = await oldItem(`KEEP-${rate}`, rate);
      const edited = await editItem(co, item, { name: 'Renamed', salePrice: '10' });
      expect(edited).toMatchObject({ name: 'Renamed', salePrice: '10.00', gstRate: rate });
    });

    it('an old rate is never newly chosen: not from the other old one, nor from a current one', async () => {
      const twelve = await oldItem('SWAP-12', 12);
      expectRefused(await patchItem(co, twelve, { gstRate: 28 }), RATE_ENDED);
      expect((await readItem(co, twelve.id)).gstRate).toBe(12);

      const current = await createItem(co, 'SWAP-18');
      expectRefused(await patchItem(co, current, { gstRate: 12 }), RATE_ENDED);

      // Once moved to a current rate, there is no way back.
      const moved = await editItem(co, twelve, { gstRate: 5 });
      expectRefused(await patchItem(co, moved, { gstRate: 12 }), RATE_ENDED);
    });

    it('a document line takes 40%, and still the old rates', async () => {
      const sales = await setUpSalesCompany(app, tdb.db, 'GST Lines Co');
      const totals: string[] = [];
      for (const gstRate of [40, 12, 28] as const) {
        const line = { itemId: sales.steel.id, qty: '10', rate: '150', discountPct: '0', gstRate };
        const response = await sales.admin.browser.post(
          QUOTATIONS_URL,
          quotationInput(sales, { lines: [line] }),
        );
        expectStatus(response, 201);
        const quotation = quotationSchema.parse(response.json());
        expect(quotation.lines[0]?.gstRate).toBe(gstRate);
        totals.push(quotation.grandTotal);
      }
      expect(totals).toEqual(['2100.00', '1680.00', '1920.00']);
    });
  });

  describe('tax type', () => {
    it.each(NOT_TAXABLE)('%s takes only a rate of 0', async (taxType) => {
      const code = taxType.replace('_', '-');
      expectRefused(await tryCreateItem(co, code, { taxType, gstRate: 5 }), {
        path: 'gstRate',
        code: 'tax_type_rate',
        message: `The GST rate must be 0 when the tax type is ${ITEM_TAX_TYPES[taxType]}.`,
      });
      const item = await createItem(co, code, { taxType, gstRate: 0 });
      expect(item).toMatchObject({ taxType, gstRate: 0 });
    });

    it('changing the type of a rated item needs the rate changed with it', async () => {
      const item = await createItem(co, 'TO-EXEMPT');
      const refused = await patchItem(co, item, { taxType: 'EXEMPT' });
      expect(fieldsOf(refused)).toEqual([
        expect.objectContaining({ path: 'gstRate', code: 'tax_type_rate' }),
      ]);
      const exempt = await editItem(co, item, { taxType: 'EXEMPT', gstRate: 0 });
      expect(exempt).toMatchObject({ taxType: 'EXEMPT', gstRate: 0 });
      expect(await editItem(co, exempt, { taxType: 'TAXABLE', gstRate: 40 })).toMatchObject({
        taxType: 'TAXABLE',
        gstRate: 40,
      });
    });

    it('an old rate does not survive a type that is not taxable', async () => {
      const item = await oldItem('OLD-EXEMPT', 28);
      const refused = await patchItem(co, item, { taxType: 'EXEMPT' });
      expect(fieldsOf(refused)).toEqual([expect.objectContaining({ code: 'tax_type_rate' })]);
    });

    it('a Taxable item may have 0%; the type is Taxable when it is not sent', async () => {
      expect(await createItem(co, 'ZERO', { gstRate: 0 })).toMatchObject({
        taxType: 'TAXABLE',
        gstRate: 0,
      });
    });

    it('refuses a type outside the fixed list', async () => {
      const response = await co.admin.browser.post('/api/masters/items', {
        code: 'BAD-TYPE',
        name: 'Bad type',
        itemType: 'RM',
        uomId: co.nos.id,
        gstRate: 0,
        taxType: 'ZERO_RATED',
      });
      expect(response.statusCode).toBe(400);
      expect(fieldsOf(response)).toEqual([
        expect.objectContaining({ path: 'taxType', message: 'Choose a tax type.' }),
      ]);
    });

    it('an empty HSN code never blocks a save', async () => {
      const response = await tryCreateItem(co, 'NO-HSN', { hsnCode: '' });
      expectStatus(response, 201);
      expect(itemSchema.parse(response.json()).hsnCode).toBeNull();
    });
  });
});
