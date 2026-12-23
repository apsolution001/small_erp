/**
 * Saved production templates: create, list, read and delete; the item and name rules; per company,
 * with the view / create / edit permissions. Every test has its own company.
 */
import {
  productionTemplateSchema,
  productionTemplatesResponseSchema,
  type ProductionTemplate,
} from '@erp/shared';
import type { FastifyInstance } from 'fastify';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { buildTestApp } from '../../../core/testing.js';
import {
  acquireTestDatabase,
  DB_HOOK_TIMEOUT_MS,
  testDatabaseUrl,
  type TestDatabase,
} from '../../../db/testing/test-database.js';
import { addRole, expectStatus } from '../../inventory/test-support.js';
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

    async function setUp(companyName: string) {
      const admin = await signUpAdmin(app, companyName);
      const kit = await productionKit(admin);
      const bracket = await kit.item('Bracket', { itemType: 'FG' });
      const steel = await kit.item('Steel', { itemType: 'RM' });
      const offcut = await kit.item('Offcut', { itemType: 'SCRAP' });
      const body = {
        name: 'Bracket daily',
        fgLines: [{ itemId: bracket, warehouseId: kit.yard }],
        rmLines: [{ itemId: steel, warehouseId: kit.main }],
        scrapLines: [{ itemId: offcut }],
      };
      return { admin, kit, bracket, steel, offcut, body };
    }

    async function save(as: SignedInUser, body: object): Promise<ProductionTemplate> {
      const response = await as.browser.post(TEMPLATES_URL, body);
      expectStatus(response, 201);
      return productionTemplateSchema.parse(response.json());
    }
    async function names(as: SignedInUser): Promise<string[]> {
      const response = await as.browser.get(TEMPLATES_URL);
      expectStatus(response, 200);
      return productionTemplatesResponseSchema.parse(response.json()).items.map((t) => t.name);
    }
    async function refused(as: SignedInUser, body: object, path: string): Promise<void> {
      const response = await as.browser.post(TEMPLATES_URL, body);
      expectStatus(response, 400);
      expect(JSON.stringify(response.json())).toContain(`"path":"${path}"`);
    }

    it('saves the three sections with the warehouse of each line, lists by name, reads and deletes', async () => {
      const { admin, kit, bracket, steel, offcut, body } = await setUp('Templates Save');
      // The same item and warehouse twice count once.
      const saved = await save(admin, { ...body, fgLines: [...body.fgLines, ...body.fgLines] });
      expect(saved).toMatchObject({
        name: 'Bracket daily',
        fgLines: [{ item: { id: bracket, name: 'Bracket' }, warehouse: { id: kit.yard } }],
        rmLines: [{ item: { id: steel, name: 'Steel' }, warehouse: { id: kit.main } }],
        scrapLines: [{ item: { id: offcut, name: 'Offcut' }, warehouse: null }],
      });
      expect(saved.fgLines).toHaveLength(1);
      await save(admin, {
        name: 'assembly',
        fgLines: [{ itemId: bracket }],
        rmLines: [{ itemId: steel }],
      });
      expect(await names(admin)).toEqual(['assembly', 'Bracket daily']);

      const one = await admin.browser.get(`${TEMPLATES_URL}/${saved.id}`);
      expectStatus(one, 200);
      expect(productionTemplateSchema.parse(one.json())).toEqual(saved);

      expectStatus(
        await admin.browser.request({ method: 'DELETE', url: `${TEMPLATES_URL}/${saved.id}` }),
        204,
      );
      expectStatus(await admin.browser.get(`${TEMPLATES_URL}/${saved.id}`), 404);
      expect(await names(admin)).toEqual(['assembly']);
    });

    it('refuses an empty or used name, a missing section and an item of another type', async () => {
      const { admin, steel, body } = await setUp('Templates Rules');
      await save(admin, body);
      await refused(admin, { ...body, name: 'BRACKET DAILY' }, 'name');
      await refused(admin, { ...body, name: ' ' }, 'name');
      await refused(admin, { ...body, name: 'No goods', fgLines: [] }, 'fgLines');
      await refused(admin, { ...body, name: 'No material', rmLines: [] }, 'rmLines');
      await refused(
        admin,
        { ...body, name: 'Wrong type', fgLines: [{ itemId: steel }] },
        'fgLines.0.itemId',
      );
      expect(await names(admin)).toEqual(['Bracket daily']);
    });

    it("never shows, uses or deletes another company's records", async () => {
      const a = await setUp('Templates A');
      const b = await setUp('Templates B');
      const mine = await save(a.admin, a.body);
      expect(await names(b.admin)).toEqual([]);
      expectStatus(await b.admin.browser.get(`${TEMPLATES_URL}/${mine.id}`), 404);
      expectStatus(
        await b.admin.browser.request({ method: 'DELETE', url: `${TEMPLATES_URL}/${mine.id}` }),
        404,
      );
      await refused(b.admin, { ...b.body, fgLines: [{ itemId: a.bracket }] }, 'fgLines.0.itemId');
      const theirStore = [{ itemId: b.steel, warehouseId: a.kit.main }];
      await refused(b.admin, { ...b.body, rmLines: theirStore }, 'rmLines.0.warehouseId');
      // The same name is free in another company.
      await save(b.admin, b.body);
      expect(await names(a.admin)).toEqual(['Bracket daily']);
    });

    it('viewing, saving and deleting each need their permission', async () => {
      const { admin, body } = await setUp('Templates Permission');
      const saved = await save(admin, body);
      await addRole(admin, 'Production Viewer', ['production.dailyProduction.view']);
      await addRole(admin, 'No Production', ['masters.item.view']);

      const viewer = await signInWithRole(app, admin, 'Production Viewer');
      expect(await names(viewer)).toEqual(['Bracket daily']);
      expectStatus(await viewer.browser.post(TEMPLATES_URL, { ...body, name: 'Mine' }), 403);
      expectStatus(
        await viewer.browser.request({ method: 'DELETE', url: `${TEMPLATES_URL}/${saved.id}` }),
        403,
      );

      const outsider = await signInWithRole(app, admin, 'No Production');
      expectStatus(await outsider.browser.get(TEMPLATES_URL), 403);
    });
  },
);
