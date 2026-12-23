/**
 * Production templates (`GET /templates`): the latest POSTED entry of each set of items, newest
 * first, without entries that could not be saved again; per company, with the view permission.
 * Every test has its own company, so it checks the whole answer.
 */
import { dailyProductionTemplatesResponseSchema } from '@erp/shared';
import type { FastifyInstance } from 'fastify';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { buildTestApp } from '../../../core/testing.js';
import {
  acquireTestDatabase,
  DB_HOOK_TIMEOUT_MS,
  testDatabaseUrl,
  type TestDatabase,
} from '../../../db/testing/test-database.js';
import { addRole, errorOf, expectStatus } from '../../inventory/test-support.js';
import {
  signInWithRole,
  signUpAdmin,
  type SignedInUser,
} from '../../settings/users/test-support.js';
import { PRODUCTION_URL, productionKit } from './test-support.js';

const TEMPLATES_URL = `${PRODUCTION_URL}/templates`;

describe.skipIf(testDatabaseUrl() === null)(
  'daily production templates (needs the test database)',
  () => {
    let tdb: TestDatabase;
    let app: FastifyInstance;

    beforeAll(async () => {
      tdb = await acquireTestDatabase();
      app = await buildTestApp({ env: { RATE_LIMIT_MAX: '100000' }, deps: { db: tdb.handle } });
    }, DB_HOOK_TIMEOUT_MS);

    afterAll(async () => {
      await app.close();
      await tdb.release();
    });

    /** A company with two finished goods, two raw materials in stock and a scrap item. */
    async function setUp(companyName: string) {
      const admin = await signUpAdmin(app, companyName);
      const kit = await productionKit(admin);
      const items = {
        bracket: await kit.item('Bracket', { itemType: 'FG' }),
        hinge: await kit.item('Hinge', { itemType: 'FG' }),
        steel: await kit.item('Steel', { itemType: 'RM' }),
        paint: await kit.item('Paint', { itemType: 'RM' }),
        offcut: await kit.item('Offcut', { itemType: 'SCRAP' }),
      };
      const stock = [
        { itemId: items.steel, qty: '100' },
        { itemId: items.paint, qty: '100' },
      ];
      await kit.openingStock(kit.main, stock);
      return { admin, kit, ...items };
    }

    async function templates(as: SignedInUser) {
      const response = await as.browser.get(TEMPLATES_URL);
      expectStatus(response, 200);
      return dailyProductionTemplatesResponseSchema.parse(response.json()).items;
    }
    const entryIds = async (as: SignedInUser) =>
      (await templates(as)).map((template) => template.entryId);

    async function deactivate(
      as: SignedInUser,
      master: 'items' | 'warehouses',
      id: string,
    ): Promise<void> {
      expectStatus(await as.browser.post(`/api/masters/${master}/${id}/deactivate`), 200);
    }

    const line = (itemId: string, qty = '1') => ({ itemId, qty });

    it('offers a posted entry with its items by section; never a draft or a cancelled one', async () => {
      const { admin, kit, bracket, hinge, steel, paint, offcut } = await setUp('Templates Status');
      expect(await templates(admin)).toEqual([]);

      const entry = await kit.posted({
        fgLines: [line(bracket, '10')],
        rmLines: [line(steel, '4')],
        scrapLines: [line(offcut, '0.5')],
      });
      await kit.draft({ fgLines: [line(hinge)], rmLines: [line(steel)] });
      const cancelled = await kit.posted({ fgLines: [line(hinge)], rmLines: [line(paint)] });
      expect(await entryIds(admin)).toContain(cancelled.id);
      expectStatus(await admin.browser.post(`${PRODUCTION_URL}/${cancelled.id}/cancel`), 200);

      const answer = await templates(admin);
      expect(answer).toHaveLength(1);
      expect(answer[0]).toMatchObject({
        entryId: entry.id,
        number: entry.number,
        documentDate: entry.documentDate,
        finishedGoods: [{ id: bracket, name: 'Bracket' }],
        rawMaterials: [{ id: steel, name: 'Steel' }],
        scrap: [{ id: offcut, name: 'Offcut' }],
      });
    });

    it('the same items in another order and other quantities are one template: the latest', async () => {
      const { admin, kit, bracket, hinge, steel, paint } = await setUp('Templates Same');
      await kit.posted({
        documentDate: '2026-12-08',
        fgLines: [line(bracket, '10'), line(hinge, '5')],
        rmLines: [line(steel, '4'), line(paint, '2')],
      });
      const latest = await kit.posted({
        documentDate: '2026-12-09',
        fgLines: [line(hinge, '7'), line(bracket, '3')],
        rmLines: [line(paint, '1'), line(steel, '6')],
      });
      expect(await entryIds(admin)).toEqual([latest.id]);
    });

    it('different items are different templates, newest first', async () => {
      const { admin, kit, bracket, steel, paint } = await setUp('Templates Different');
      const older = await kit.posted({
        documentDate: '2026-12-08',
        fgLines: [line(bracket)],
        rmLines: [line(steel)],
      });
      // One raw material more is another set of items.
      const newer = await kit.posted({
        documentDate: '2026-12-09',
        fgLines: [line(bracket)],
        rmLines: [line(steel), line(paint)],
      });
      expect(await entryIds(admin)).toEqual([newer.id, older.id]);
    });

    it('leaves out an entry with an inactive item or an inactive warehouse', async () => {
      const { admin, kit, bracket, hinge, steel, paint } = await setUp('Templates Inactive');
      const closing = await kit.warehouse('Closing Store');
      const usable = await kit.posted({ fgLines: [line(bracket)], rmLines: [line(steel)] });
      const oldItem = await kit.posted({ fgLines: [line(hinge)], rmLines: [line(steel)] });
      const oldWarehouse = await kit.posted({
        fgWarehouseId: closing,
        fgLines: [line(bracket)],
        rmLines: [line(paint)],
      });
      expect((await entryIds(admin)).sort()).toEqual(
        [usable.id, oldItem.id, oldWarehouse.id].sort(),
      );

      await deactivate(admin, 'items', hinge);
      await deactivate(admin, 'warehouses', closing);
      expect(await entryIds(admin)).toEqual([usable.id]);
    });

    it('an older entry stands in when the latest with the same items has an inactive warehouse', async () => {
      const { admin, kit, bracket, steel } = await setUp('Templates Stand In');
      const closing = await kit.warehouse('Closing Store');
      const lines = { fgLines: [line(bracket)], rmLines: [line(steel)] };
      const older = await kit.posted({ ...lines, documentDate: '2026-12-08' });
      const latest = await kit.posted({
        ...lines,
        documentDate: '2026-12-09',
        fgWarehouseId: closing,
      });
      expect(await entryIds(admin)).toEqual([latest.id]);
      await deactivate(admin, 'warehouses', closing);
      expect(await entryIds(admin)).toEqual([older.id]);
    });

    it("another company sees none of them, only the company's own", async () => {
      const a = await setUp('Templates A');
      const b = await setUp('Templates B');
      const mine = await a.kit.posted({ fgLines: [line(a.bracket)], rmLines: [line(a.steel)] });
      expect(await entryIds(a.admin)).toEqual([mine.id]);
      expect(await templates(b.admin)).toEqual([]);

      const theirs = await b.kit.posted({ fgLines: [line(b.bracket)], rmLines: [line(b.steel)] });
      expect(await entryIds(b.admin)).toEqual([theirs.id]);
      expect(await entryIds(a.admin)).toEqual([mine.id]);
    });

    it('needs the permission to view daily production', async () => {
      const { admin, kit, bracket, steel } = await setUp('Templates Permission');
      const entry = await kit.posted({ fgLines: [line(bracket)], rmLines: [line(steel)] });
      await addRole(admin, 'Production Viewer', ['production.dailyProduction.view']);
      await addRole(admin, 'No Production', ['masters.item.view']);

      const viewer = await signInWithRole(app, admin, 'Production Viewer');
      expect(await entryIds(viewer)).toEqual([entry.id]);

      const outsider = await signInWithRole(app, admin, 'No Production');
      const refused = await outsider.browser.get(TEMPLATES_URL);
      expectStatus(refused, 403);
      expect(errorOf(refused).code).toBe('forbidden');
    });
  },
);
