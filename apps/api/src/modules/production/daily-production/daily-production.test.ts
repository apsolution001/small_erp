/**
 * Daily Production Entry (`daily-production-entry` skill) against the real test database: draft
 * life, section item types, the at-least-one FG / RM rule, posting (PRD number, FG and scrap IN,
 * RM OUT, each in its line's own warehouse), the RM negative-stock block with full rollback,
 * cancelling (reversal, blocked once the finished goods were used), one-warehouse companies, Copy to
 * New, list filters, export, the stock ledger link, cross-company isolation and permissions.
 */
import {
  dailyProductionListResponseSchema,
  dailyProductionSchema,
  optionsResponseSchema,
  stockLedgerResponseSchema,
} from '@erp/shared';
import { and, asc, eq } from 'drizzle-orm';
import type { FastifyInstance } from 'fastify';
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import { balanceDrift } from '../../../core/stock/test-support.js';
import { readXlsxRows } from '../../../core/export/test-support.js';
import { buildTestApp } from '../../../core/testing.js';
import { auditLog, stockBalances, stockLedger } from '../../../db/schema/index.js';
import {
  acquireTestDatabase,
  DB_HOOK_TIMEOUT_MS,
  testDatabaseUrl,
  type TestDatabase,
} from '../../../db/testing/test-database.js';
import { addRole, errorOf, expectStatus, fieldsOf } from '../../inventory/test-support.js';
import {
  signInWithRole,
  signUpAdmin,
  type SignedInUser,
} from '../../settings/users/test-support.js';
import { PRODUCTION_URL as BASE, productionKit, type ProductionKit } from './test-support.js';

describe.skipIf(testDatabaseUrl() === null)(
  'daily production entry (needs the test database)',
  () => {
    let tdb: TestDatabase;
    let app: FastifyInstance;
    let admin: SignedInUser;
    let other: SignedInUser;
    let kit: ProductionKit;
    let otherKit: ProductionKit;

    beforeAll(async () => {
      tdb = await acquireTestDatabase();
      app = await buildTestApp({ deps: { db: tdb.handle } });
      admin = await signUpAdmin(app, 'Make Co');
      other = await signUpAdmin(app, 'Other Make Co');
      kit = await productionKit(admin);
      otherKit = await productionKit(other);
    }, DB_HOOK_TIMEOUT_MS);

    afterEach(async () => {
      expect(await balanceDrift(tdb.db, admin.session.company.id)).toEqual([]);
      expect(await balanceDrift(tdb.db, other.session.company.id)).toEqual([]);
    });

    afterAll(async () => {
      await app.close();
      await tdb.release();
    });

    const post = (id: string, as: SignedInUser = admin) => as.browser.post(`${BASE}/${id}/post`);
    const cancel = (id: string, as: SignedInUser = admin) =>
      as.browser.post(`${BASE}/${id}/cancel`);
    const get = (id: string, as: SignedInUser = admin) => as.browser.get(`${BASE}/${id}`);
    const patch = (id: string, payload: object, as: SignedInUser = admin) =>
      as.browser.request({ method: 'PATCH', url: `${BASE}/${id}`, payload });
    const remove = (id: string, as: SignedInUser = admin) =>
      as.browser.request({ method: 'DELETE', url: `${BASE}/${id}` });

    async function balance(itemId: string, warehouseId: string): Promise<string> {
      const [row] = await tdb.db
        .select({ qty: stockBalances.qty })
        .from(stockBalances)
        .where(and(eq(stockBalances.itemId, itemId), eq(stockBalances.warehouseId, warehouseId)));
      return row?.qty ?? '0.000';
    }

    async function ledgerOf(documentId: string) {
      return tdb.db
        .select({
          itemId: stockLedger.itemId,
          warehouseId: stockLedger.warehouseId,
          qtyIn: stockLedger.qtyIn,
          qtyOut: stockLedger.qtyOut,
          documentType: stockLedger.documentType,
          documentLineId: stockLedger.documentLineId,
          postingDate: stockLedger.postingDate,
        })
        .from(stockLedger)
        .where(eq(stockLedger.documentId, documentId))
        .orderBy(asc(stockLedger.createdAt), asc(stockLedger.id));
    }

    async function audits(action: string, entityId: string) {
      return tdb.db
        .select()
        .from(auditLog)
        .where(and(eq(auditLog.action, action), eq(auditLog.entityId, entityId)));
    }

    /** One FG, one RM and one scrap item; the RM gets opening stock in Main Store. */
    async function trio(name: string, rmStock = '100') {
      const fg = await kit.item(`${name} FG`, { itemType: 'FG' });
      const rm = await kit.item(`${name} RM`, { itemType: 'RM' });
      const scrap = await kit.item(`${name} Scrap`, { itemType: 'SCRAP' });
      if (rmStock !== '0') await kit.openingStock(kit.main, [{ itemId: rm, qty: rmStock }]);
      return { fg, rm, scrap };
    }

    describe('drafts and line rules', () => {
      it('creates, edits and deletes a draft (audited); sections keep their own line numbers; no stock moves', async () => {
        const { fg, rm, scrap } = await trio('Draft');
        const fg2 = await kit.item('Draft FG 2', { itemType: 'FG' });
        const night = await kit.shift('Night');
        const created = await kit.draft({
          shiftId: night,
          notes: 'First run',
          fgLines: [
            { itemId: fg, qty: '10' },
            { itemId: fg2, qty: '5' },
          ],
          rmLines: [{ itemId: rm, qty: '4.5' }],
          scrapLines: [{ itemId: scrap, qty: '0.25' }],
        });
        expect(created).toMatchObject({
          status: 'DRAFT',
          number: null,
          shift: { id: night, name: 'Night' },
          notes: 'First run',
          fgLines: [
            { lineNo: 1, qty: '10.000', item: { id: fg }, warehouse: { id: kit.yard } },
            { lineNo: 2, qty: '5.000', item: { id: fg2 } },
          ],
          rmLines: [{ lineNo: 1, qty: '4.500', item: { id: rm } }],
          scrapLines: [{ lineNo: 1, qty: '0.250', item: { id: scrap } }],
        });

        const edited = await patch(
          created.id,
          kit.body({ fgLines: [{ itemId: fg2, qty: '7' }], rmLines: [{ itemId: rm, qty: '3' }] }),
        );
        expectStatus(edited, 200);
        expect(dailyProductionSchema.parse(edited.json())).toMatchObject({
          shift: null,
          notes: null,
          fgLines: [{ lineNo: 1, qty: '7.000', item: { id: fg2 } }],
          rmLines: [{ qty: '3.000' }],
          scrapLines: [],
        });
        expect(await ledgerOf(created.id)).toEqual([]);

        expect((await remove(created.id)).statusCode).toBe(204);
        expect((await get(created.id)).statusCode).toBe(404);
        for (const action of ['create', 'update', 'delete']) {
          expect(await audits(`production.dailyProduction.${action}`, created.id)).toHaveLength(1);
        }
      });

      it('needs at least one finished good and one raw material; scrap is optional; quantities above 0', async () => {
        const { fg, rm } = await trio('Need', '0');
        const empty = await admin.browser.post(BASE, kit.body({}));
        expect(empty.statusCode).toBe(400);
        expect(fieldsOf(empty).map((field) => field.path)).toEqual(
          expect.arrayContaining(['fgLines', 'rmLines']),
        );
        expect(fieldsOf(empty).map((field) => field.path)).not.toContain('scrapLines');

        const zero = await admin.browser.post(
          BASE,
          kit.body({
            fgLines: [{ itemId: fg, qty: '0' }],
            rmLines: [{ itemId: rm, qty: '0.000' }],
          }),
        );
        expect(zero.statusCode).toBe(400);
        expect(fieldsOf(zero).map((field) => field.path)).toEqual(
          expect.arrayContaining(['fgLines.0.qty', 'rmLines.0.qty']),
        );

        const noScrapKey = await admin.browser.post(BASE, {
          documentDate: '2026-12-10',
          fgLines: [{ itemId: fg, warehouseId: kit.yard, qty: '1' }],
          rmLines: [{ itemId: rm, warehouseId: kit.main, qty: '1' }],
        });
        expectStatus(noScrapKey, 201);
      });

      it('takes only FG items as finished goods, RM as raw material and SCRAP as scrap', async () => {
        const { fg, rm, scrap } = await trio('Typed', '0');
        const response = await admin.browser.post(
          BASE,
          kit.body({
            fgLines: [{ itemId: rm, qty: '1' }],
            rmLines: [{ itemId: scrap, qty: '1' }],
            scrapLines: [{ itemId: fg, qty: '1' }],
          }),
        );
        expect(response.statusCode).toBe(400);
        expect(fieldsOf(response)).toEqual([
          expect.objectContaining({
            path: 'fgLines.0.itemId',
            code: 'wrong_item_type',
            message: expect.stringContaining('Choose a finished good item.') as unknown,
          }),
          expect.objectContaining({ path: 'rmLines.0.itemId', code: 'wrong_item_type' }),
          expect.objectContaining({ path: 'scrapLines.0.itemId', code: 'wrong_item_type' }),
        ]);
      });

      it('refuses unit decimals, inactive warehouses and other companies’ items', async () => {
        const { rm } = await trio('Refs', '0');
        const boxes = await kit.item('Boxes FG', { itemType: 'FG', uom: 'NOS' });
        const decimals = await admin.browser.post(
          BASE,
          kit.body({
            fgLines: [{ itemId: boxes, qty: '1.5' }],
            rmLines: [{ itemId: rm, qty: '1' }],
          }),
        );
        expect(fieldsOf(decimals)).toEqual([
          expect.objectContaining({ path: 'fgLines.0.qty', code: 'too_many_decimals' }),
        ]);

        const shut = await kit.warehouse('Shut Floor', false);
        const warehouses = await admin.browser.post(
          BASE,
          kit.body({
            rmWarehouseId: shut,
            fgWarehouseId: otherKit.main,
            fgLines: [{ itemId: boxes, qty: '1' }],
            rmLines: [{ itemId: rm, qty: '1' }],
          }),
        );
        expect(fieldsOf(warehouses)).toEqual([
          expect.objectContaining({ path: 'fgLines.0.warehouseId', code: 'reference_not_found' }),
          expect.objectContaining({ path: 'rmLines.0.warehouseId', code: 'reference_inactive' }),
        ]);

        const foreign = await otherKit.item('Foreign RM', { itemType: 'RM' });
        const foreignLine = await admin.browser.post(
          BASE,
          kit.body({
            fgLines: [{ itemId: boxes, qty: '1' }],
            rmLines: [{ itemId: foreign, qty: '1' }],
          }),
        );
        expect(fieldsOf(foreignLine)).toEqual([
          expect.objectContaining({ path: 'rmLines.0.itemId', code: 'reference_not_found' }),
        ]);
      });
    });

    describe('posting', () => {
      it('posts FG IN and scrap IN to the FG warehouse, RM OUT of the RM warehouse, with a PRD number of the document month', async () => {
        const { fg, rm, scrap } = await trio('Post', '50');
        const created = await kit.draft({
          documentDate: '2026-11-28',
          fgLines: [{ itemId: fg, qty: '12' }],
          rmLines: [{ itemId: rm, qty: '20.5' }],
          scrapLines: [{ itemId: scrap, qty: '1.5' }],
        });
        const response = await post(created.id);
        expectStatus(response, 200);
        const entry = dailyProductionSchema.parse(response.json());
        expect(entry.status).toBe('POSTED');
        expect(entry.number).toMatch(/^PRD-1126-\d{4}$/);

        expect(await balance(fg, kit.yard)).toBe('12.000');
        expect(await balance(scrap, kit.yard)).toBe('1.500');
        expect(await balance(rm, kit.main)).toBe('29.500');

        const [fgLine] = entry.fgLines;
        const [rmLine] = entry.rmLines;
        const [scrapLine] = entry.scrapLines;
        expect(await ledgerOf(created.id)).toEqual(
          expect.arrayContaining([
            {
              itemId: fg,
              warehouseId: kit.yard,
              qtyIn: '12.000',
              qtyOut: '0.000',
              documentType: 'dailyProduction',
              documentLineId: fgLine?.id,
              postingDate: '2026-11-28',
            },
            {
              itemId: rm,
              warehouseId: kit.main,
              qtyIn: '0.000',
              qtyOut: '20.500',
              documentType: 'dailyProduction',
              documentLineId: rmLine?.id,
              postingDate: '2026-11-28',
            },
            {
              itemId: scrap,
              warehouseId: kit.yard,
              qtyIn: '1.500',
              qtyOut: '0.000',
              documentType: 'dailyProduction',
              documentLineId: scrapLine?.id,
              postingDate: '2026-11-28',
            },
          ]),
        );
        expect(await ledgerOf(created.id)).toHaveLength(3);
        expect(await audits('production.dailyProduction.post', created.id)).toHaveLength(1);

        for (const response of [
          await post(created.id),
          await patch(
            created.id,
            kit.body({ fgLines: [{ itemId: fg, qty: '1' }], rmLines: [{ itemId: rm, qty: '1' }] }),
          ),
          await remove(created.id),
        ]) {
          expect(response.statusCode).toBe(409);
        }
      });

      it('blocks raw material above the stock of its warehouse: nothing is saved, no number is used', async () => {
        const { fg, rm, scrap } = await trio('Short', '5');
        // Stock in another warehouse does not count: only the line's warehouse.
        await kit.openingStock(kit.yard, [{ itemId: rm, qty: '100' }]);
        const first = await kit.posted({
          documentDate: '2027-03-01',
          fgLines: [{ itemId: fg, qty: '1' }],
          rmLines: [{ itemId: rm, qty: '1' }],
        });
        expect(first.number).toBe('PRD-0327-0000');

        const tooMuch = await kit.draft({
          documentDate: '2027-03-02',
          fgLines: [{ itemId: fg, qty: '10' }],
          rmLines: [{ itemId: rm, qty: '4.5' }],
          scrapLines: [{ itemId: scrap, qty: '1' }],
        });
        const refused = await post(tooMuch.id);
        expect(refused.statusCode).toBe(422);
        const error = errorOf(refused);
        expect(error.code).toBe('insufficient_stock');
        expect(error.message).toContain('Only 4');
        expect(error.details?.shortages).toEqual([
          expect.objectContaining({
            itemId: rm,
            warehouseId: kit.main,
            available: '4.000',
            requested: '4.500',
            paths: ['rmLines.0'],
          }),
        ]);

        // Rollback: no FG / scrap IN, no ledger rows, still a draft without a number.
        expect(await ledgerOf(tooMuch.id)).toEqual([]);
        expect(await balance(fg, kit.yard)).toBe('1.000');
        expect(await balance(scrap, kit.yard)).toBe('0.000');
        expect(await balance(rm, kit.main)).toBe('4.000');
        expect(dailyProductionSchema.parse((await get(tooMuch.id)).json())).toMatchObject({
          status: 'DRAFT',
          number: null,
        });

        const next = await kit.posted({
          documentDate: '2027-03-03',
          fgLines: [{ itemId: fg, qty: '2' }],
          rmLines: [{ itemId: rm, qty: '4' }],
        });
        expect(next.number).toBe('PRD-0327-0001');
        expect(await balance(rm, kit.main)).toBe('0.000');
      });

      it('takes and adds every line in its own warehouse, and cancelling reverses each there', async () => {
        const { fg, rm, scrap } = await trio('Per Line', '10');
        const fg2 = await kit.item('Per Line FG 2', { itemType: 'FG' });
        const rm2 = await kit.item('Per Line RM 2', { itemType: 'RM' });
        await kit.openingStock(kit.yard, [{ itemId: rm2, qty: '20' }]);
        const entry = await kit.posted({
          fgLines: [
            { itemId: fg, warehouseId: kit.main, qty: '3' },
            { itemId: fg2, warehouseId: kit.yard, qty: '4' },
          ],
          rmLines: [
            { itemId: rm, warehouseId: kit.main, qty: '6' },
            { itemId: rm2, warehouseId: kit.yard, qty: '7' },
          ],
          scrapLines: [{ itemId: scrap, warehouseId: kit.main, qty: '1' }],
        });
        expect(entry.rmLines.map((line) => line.warehouse.id)).toEqual([kit.main, kit.yard]);
        expect(await balance(fg, kit.main)).toBe('3.000');
        expect(await balance(fg2, kit.yard)).toBe('4.000');
        expect(await balance(rm, kit.main)).toBe('4.000');
        expect(await balance(rm2, kit.yard)).toBe('13.000');
        expect(await balance(scrap, kit.main)).toBe('1.000');

        expectStatus(await cancel(entry.id), 200);
        expect(await balance(fg, kit.main)).toBe('0.000');
        expect(await balance(rm, kit.main)).toBe('10.000');
        expect(await balance(rm2, kit.yard)).toBe('20.000');
      });

      it('refuses a line without a warehouse', async () => {
        const { fg, rm } = await trio('No Store');
        const response = await admin.browser.post(BASE, {
          documentDate: '2026-12-10',
          fgLines: [{ itemId: fg, warehouseId: kit.yard, qty: '1' }],
          rmLines: [{ itemId: rm, qty: '1' }],
        });
        expect(fieldsOf(response)).toEqual([
          expect.objectContaining({ path: 'rmLines.0.warehouseId' }),
        ]);
      });

      it('works with one warehouse for both RM and FG', async () => {
        const { fg, rm, scrap } = await trio('One Store', '8');
        const entry = await kit.posted({
          rmWarehouseId: kit.main,
          fgWarehouseId: kit.main,
          fgLines: [{ itemId: fg, qty: '3' }],
          rmLines: [{ itemId: rm, qty: '8' }],
          scrapLines: [{ itemId: scrap, qty: '0.5' }],
        });
        expect(entry.rmLines[0]?.warehouse.id).toBe(kit.main);
        expect(entry.fgLines[0]?.warehouse.id).toBe(kit.main);
        expect(await balance(rm, kit.main)).toBe('0.000');
        expect(await balance(fg, kit.main)).toBe('3.000');
        expect(await balance(scrap, kit.main)).toBe('0.500');
      });

      it('refuses to post when an item was deactivated after the draft was saved', async () => {
        const { fg, rm } = await trio('Later Off', '10');
        const created = await kit.draft({
          fgLines: [{ itemId: fg, qty: '1' }],
          rmLines: [{ itemId: rm, qty: '1' }],
        });
        expectStatus(await admin.browser.post(`/api/masters/items/${fg}/deactivate`), 200);
        const refused = await post(created.id);
        expect(refused.statusCode).toBe(400);
        expect(fieldsOf(refused)).toEqual([
          expect.objectContaining({ path: 'fgLines.0.itemId', code: 'reference_inactive' }),
        ]);
        expect(await ledgerOf(created.id)).toEqual([]);
      });
    });

    describe('cancelling', () => {
      it('reverses every line: finished goods and scrap out again, raw material back', async () => {
        const { fg, rm, scrap } = await trio('Undo', '10');
        const entry = await kit.posted({
          fgLines: [{ itemId: fg, qty: '4' }],
          rmLines: [{ itemId: rm, qty: '6' }],
          scrapLines: [{ itemId: scrap, qty: '1' }],
        });
        const response = await cancel(entry.id);
        expectStatus(response, 200);
        expect(dailyProductionSchema.parse(response.json()).status).toBe('CANCELLED');
        expect(await balance(fg, kit.yard)).toBe('0.000');
        expect(await balance(scrap, kit.yard)).toBe('0.000');
        expect(await balance(rm, kit.main)).toBe('10.000');
        expect(await ledgerOf(entry.id)).toHaveLength(6);
        expect(await audits('production.dailyProduction.cancel', entry.id)).toHaveLength(1);
        expect((await cancel(entry.id)).statusCode).toBe(409);
      });

      it('refuses to cancel once the finished goods were used (insufficient_stock), and refuses a draft', async () => {
        const { fg, rm } = await trio('Used FG', '10');
        const entry = await kit.posted({
          fgLines: [{ itemId: fg, qty: '5' }],
          rmLines: [{ itemId: rm, qty: '2' }],
        });
        await kit.adjustment(kit.yard, [{ itemId: fg, qty: '3', direction: 'OUT' }]);
        const refused = await cancel(entry.id);
        expect(refused.statusCode).toBe(422);
        expect(errorOf(refused).code).toBe('insufficient_stock');
        expect(await balance(fg, kit.yard)).toBe('2.000');
        expect(await balance(rm, kit.main)).toBe('8.000');

        const draft = await kit.draft({
          fgLines: [{ itemId: fg, qty: '1' }],
          rmLines: [{ itemId: rm, qty: '1' }],
        });
        expect((await cancel(draft.id)).statusCode).toBe(409);
      });
    });

    it('takes an active shift of the company; a saved one may stay on a draft but not be posted', async () => {
      const { fg, rm } = await trio('Shifts');
      const evening = await kit.shift('Evening');
      const lines = { fgLines: [{ itemId: fg, qty: '1' }], rmLines: [{ itemId: rm, qty: '1' }] };
      const draft = await kit.draft({ ...lines, shiftId: evening });
      const off = await admin.browser.post(`/api/masters/shifts/${evening}/deactivate`);
      expectStatus(off, 200);

      const body = kit.body({ ...lines, shiftId: evening });
      expectStatus(await patch(draft.id, { ...body, notes: 'Checked' }), 200);
      for (const refused of [
        await admin.browser.post(BASE, body),
        await post(draft.id),
        await admin.browser.post(BASE, { ...body, shiftId: fg }),
      ]) {
        expectStatus(refused, 400);
        expect(refused.body).toContain('shiftId');
      }
    });

    describe('Copy to New', () => {
      it('a copy with the same items and warehouses and new quantities is a new entry; the original never changes', async () => {
        const { fg, rm, scrap } = await trio('Recipe', '30');
        const original = await kit.posted({
          documentDate: '2026-12-09',
          shiftId: await kit.shift('Day'),
          rmWarehouseId: kit.main,
          fgWarehouseId: kit.yard,
          fgLines: [{ itemId: fg, qty: '10' }],
          rmLines: [{ itemId: rm, qty: '10' }],
          scrapLines: [{ itemId: scrap, qty: '1' }],
        });
        const copy = await kit.posted({
          documentDate: '2026-12-10',
          rmWarehouseId: kit.main,
          fgWarehouseId: kit.yard,
          fgLines: original.fgLines.map((line) => ({ itemId: line.item.id, qty: '6' })),
          rmLines: original.rmLines.map((line) => ({ itemId: line.item.id, qty: '7' })),
          scrapLines: original.scrapLines.map((line) => ({ itemId: line.item.id, qty: '0.5' })),
        });
        expect(copy.id).not.toBe(original.id);
        expect(copy.number).not.toBe(original.number);
        expect(dailyProductionSchema.parse((await get(original.id)).json())).toEqual(original);
        expect(await balance(fg, kit.yard)).toBe('16.000');
        expect(await balance(rm, kit.main)).toBe('13.000');
      });
    });

    describe('list, export, ledger link and item pickers', () => {
      it('lists finished goods with warehouses and quantities and filters by item (any section), status and date', async () => {
        const { fg, rm } = await trio('Listed', '20');
        const fg2 = await kit.item('Listed FG 2', { itemType: 'FG' });
        const entry = await kit.posted({
          documentDate: '2026-08-14',
          fgLines: [
            { itemId: fg, qty: '3', warehouseId: kit.yard },
            { itemId: fg2, qty: '2', warehouseId: kit.main },
          ],
          rmLines: [{ itemId: rm, qty: '1' }],
        });
        const draft = await kit.draft({
          documentDate: '2026-08-20',
          fgLines: [{ itemId: fg2, qty: '1' }],
          rmLines: [{ itemId: rm, qty: '1' }],
        });

        const byRm = dailyProductionListResponseSchema.parse(
          (await admin.browser.get(`${BASE}?itemId=${rm}&sort=documentDate&dir=asc`)).json(),
        );
        expect(byRm.items.map((row) => row.id)).toEqual([entry.id, draft.id]);
        expect(byRm.items[0]?.finishedGoods).toEqual([
          {
            item: expect.objectContaining({ id: fg }) as unknown,
            warehouse: expect.objectContaining({ id: kit.yard, name: 'Yard' }) as unknown,
            qty: '3.000',
          },
          {
            item: expect.objectContaining({ id: fg2 }) as unknown,
            warehouse: expect.objectContaining({ id: kit.main, name: 'Main Store' }) as unknown,
            qty: '2.000',
          },
        ]);

        const filtered = dailyProductionListResponseSchema.parse(
          (
            await admin.browser.get(
              `${BASE}?itemId=${fg2}&status=POSTED&dateFrom=2026-08-01&dateTo=2026-08-31`,
            )
          ).json(),
        );
        expect(filtered.items.map((row) => row.id)).toEqual([entry.id]);
        expect(filtered.total).toBe(1);

        const badRange = await admin.browser.get(`${BASE}?dateFrom=2026-09-01&dateTo=2026-08-01`);
        expect(badRange.statusCode).toBe(400);

        const exported = await admin.browser.get(`${BASE}/export?itemId=${fg2}&status=POSTED`);
        expect(exported.statusCode).toBe(200);
        expect(exported.headers['content-type']).toMatch(/spreadsheetml\.sheet/);
        expect(exported.headers['content-disposition']).toMatch(/daily-production-.*\.xlsx/);
        const rows = await readXlsxRows(exported.rawPayload);
        expect(rows[0]?.slice(0, 4)).toEqual(['Number', 'Date', 'Shift', 'Finished goods']);
        expect(rows).toHaveLength(2);
        expect(rows[1]?.[0]).toBe(entry.number ?? 'missing');
        expect(rows[1]?.[3]).toContain('Listed FG 2 2 ');
        expect(
          await tdb.db
            .select()
            .from(auditLog)
            .where(eq(auditLog.action, 'production.dailyProduction.export')),
        ).toHaveLength(1);
      });

      it('shows the entry number on its stock ledger rows', async () => {
        const { fg, rm } = await trio('Ledger', '5');
        const entry = await kit.posted({
          fgLines: [{ itemId: fg, qty: '2' }],
          rmLines: [{ itemId: rm, qty: '1' }],
        });
        const ledger = stockLedgerResponseSchema.parse(
          (await admin.browser.get(`/api/inventory/stock-ledger?itemId=${fg}`)).json(),
        );
        expect(ledger.items).toEqual([
          expect.objectContaining({
            documentType: 'dailyProduction',
            documentId: entry.id,
            documentNumber: entry.number,
            qtyIn: '2.000',
          }),
        ]);
      });

      it('item dropdown can be limited to one item type', async () => {
        const { fg, rm, scrap } = await trio('Picker', '0');
        const fgOnly = optionsResponseSchema.parse(
          (await admin.browser.get('/api/masters/items/options?itemType=FG&q=Picker')).json(),
        );
        expect(fgOnly.items.map((option) => option.id)).toEqual([fg]);
        const all = optionsResponseSchema.parse(
          (await admin.browser.get('/api/masters/items/options?q=Picker')).json(),
        );
        expect(all.items.map((option) => option.id).sort()).toEqual([fg, rm, scrap].sort());
        const bad = await admin.browser.get('/api/masters/items/options?itemType=TOOL');
        expect(bad.statusCode).toBe(400);
      });
    });

    describe('isolation and permissions', () => {
      it("never shows or touches another company's entry (404)", async () => {
        const { fg, rm } = await trio('Mine', '5');
        const mine = await kit.draft({
          fgLines: [{ itemId: fg, qty: '1' }],
          rmLines: [{ itemId: rm, qty: '1' }],
        });
        const theirFg = await otherKit.item('Theirs FG', { itemType: 'FG' });
        const theirRm = await otherKit.item('Theirs RM', { itemType: 'RM' });
        const otherBody = otherKit.body({
          fgLines: [{ itemId: theirFg, qty: '1' }],
          rmLines: [{ itemId: theirRm, qty: '1' }],
        });
        for (const response of [
          await get(mine.id, other),
          await post(mine.id, other),
          await cancel(mine.id, other),
          await remove(mine.id, other),
          await patch(mine.id, otherBody, other),
        ]) {
          expect(response.statusCode).toBe(404);
        }
        const list = dailyProductionListResponseSchema.parse(
          (await other.browser.get(BASE)).json(),
        );
        expect(list.items.map((row) => row.id)).not.toContain(mine.id);
        const byMyItem = dailyProductionListResponseSchema.parse(
          (await other.browser.get(`${BASE}?itemId=${fg}`)).json(),
        );
        expect(byMyItem.items).toEqual([]);
        expect(dailyProductionSchema.parse((await get(mine.id)).json()).status).toBe('DRAFT');
      });

      it('checks each action against its own permission', async () => {
        await addRole(admin, 'Shop Floor', [
          'production.dailyProduction.view',
          'production.dailyProduction.create',
        ]);
        const clerk = await signInWithRole(app, admin, 'Shop Floor');
        const { fg, rm } = await trio('Perm', '5');
        const lines = { fgLines: [{ itemId: fg, qty: '1' }], rmLines: [{ itemId: rm, qty: '1' }] };
        const { id } = await kit.draft(lines, clerk);
        expect((await patch(id, kit.body(lines), clerk)).statusCode).toBe(403);
        expect((await remove(id, clerk)).statusCode).toBe(403);
        expect((await post(id, clerk)).statusCode).toBe(403);
        expect((await clerk.browser.get(`${BASE}/export`)).statusCode).toBe(403);
        expectStatus(await post(id), 200);
        expect((await cancel(id, clerk)).statusCode).toBe(403);

        await addRole(admin, 'No Production', ['masters.item.view']);
        const outsider = await signInWithRole(app, admin, 'No Production');
        expect((await outsider.browser.get(BASE)).statusCode).toBe(403);
        expect((await outsider.browser.post(BASE, kit.body(lines))).statusCode).toBe(403);
      });
    });
  },
);
