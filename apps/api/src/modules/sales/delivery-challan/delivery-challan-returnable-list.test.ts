/**
 * `returnable=true` on the delivery challan list (used to choose the delivery challan of a sales
 * return): only POSTED ones with something left to return on at least one line. The total and the
 * Excel export must match the list, and every listed document must answer lines on
 * `GET :id/returnable`.
 */
import {
  deliveryChallanListResponseSchema,
  deliveryChallanReturnableSchema,
  deliveryChallanSchema,
  type DeliveryChallan,
} from '@erp/shared';
import type { FastifyInstance } from 'fastify';
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import { readXlsxRows } from '../../../core/export/test-support.js';
import { balanceDrift } from '../../../core/stock/test-support.js';
import { buildTestApp } from '../../../core/testing.js';
import {
  acquireTestDatabase,
  DB_HOOK_TIMEOUT_MS,
  testDatabaseUrl,
  type TestDatabase,
} from '../../../db/testing/test-database.js';
import {
  expectStatus,
  seedStock,
  setUpSalesCompany,
  type SalesCompany,
} from '../sales-common/test-support.js';

const BASE = '/api/sales/delivery-challans';
const RETURNS = '/api/sales/returns';

describe.skipIf(testDatabaseUrl() === null)(
  'returnable delivery challans list (needs the test database)',
  () => {
    let tdb: TestDatabase;
    let app: FastifyInstance;
    let co: SalesCompany;
    let other: SalesCompany;

    // One document per case, dated in this order.
    let untouched: DeliveryChallan;
    let partly: DeliveryChallan;
    let fully: DeliveryChallan;
    let oneLineLeft: DeliveryChallan;
    let returnCancelled: DeliveryChallan;
    let returnDraft: DeliveryChallan;
    let draft: DeliveryChallan;
    let cancelled: DeliveryChallan;

    async function create(day: string, as: SalesCompany = co): Promise<DeliveryChallan> {
      const response = await as.admin.browser.post(BASE, {
        customerId: as.customerMh.id,
        documentDate: `2026-12-${day}`,
        warehouseId: as.warehouse.id,
        lines: [
          { itemId: as.steel.id, qty: '10' },
          { itemId: as.bolt.id, qty: '4' },
        ],
      });
      expectStatus(response, 201);
      return deliveryChallanSchema.parse(response.json());
    }

    async function posted(day: string, as: SalesCompany = co): Promise<DeliveryChallan> {
      const { id } = await create(day, as);
      const response = await as.admin.browser.post(`${BASE}/${id}/post`);
      expectStatus(response, 200);
      return deliveryChallanSchema.parse(response.json());
    }

    /** Returns `qtys` of the document's lines in line order (null = line not returned). */
    async function giveBack(
      document: DeliveryChallan,
      qtys: (string | null)[],
      post = true,
    ): Promise<string> {
      const response = await co.admin.browser.post(RETURNS, {
        deliveryChallanId: document.id,
        documentDate: '2026-12-20',
        lines: qtys.flatMap((qty, index) =>
          qty === null ? [] : [{ deliveryChallanLineId: document.lines[index]?.id, qty }],
        ),
      });
      expectStatus(response, 201);
      const { id } = response.json<{ id: string }>();
      if (post) expectStatus(await co.admin.browser.post(`${RETURNS}/${id}/post`), 200);
      return id;
    }

    async function list(query = '', as: SalesCompany = co) {
      const response = await as.admin.browser.get(
        `${BASE}?returnable=true&sort=documentDate${query}`,
      );
      expectStatus(response, 200);
      const { items, total } = deliveryChallanListResponseSchema.parse(response.json());
      return { ids: items.map((row) => row.id), total };
    }

    async function linesLeft(id: string): Promise<string[]> {
      const response = await co.admin.browser.get(`${BASE}/${id}/returnable`);
      expectStatus(response, 200);
      return deliveryChallanReturnableSchema
        .parse(response.json())
        .lines.map((line) => `${line.returnableQty} ${line.item.code}`);
    }

    async function exportedNumbers(query: string): Promise<(string | undefined)[]> {
      const response = await co.admin.browser.get(`${BASE}/export?${query}`);
      expectStatus(response, 200);
      const [header, ...rows] = await readXlsxRows(response.rawPayload);
      expect(header?.[0]).toBe('Number');
      return rows.map((row) => row[0]);
    }

    beforeAll(async () => {
      tdb = await acquireTestDatabase();
      app = await buildTestApp({ env: { RATE_LIMIT_MAX: '100000' }, deps: { db: tdb.handle } });
      co = await setUpSalesCompany(app, tdb.db, 'Returnable Co');
      other = await setUpSalesCompany(app, tdb.db, 'Other Returnable Co');
      for (const company of [co, other]) {
        for (const item of [company.steel, company.bolt]) {
          await seedStock(tdb.db, company, item.id, company.warehouse.id, '100');
        }
      }
      untouched = await posted('01');
      partly = await posted('02');
      await giveBack(partly, ['4', '1']);
      fully = await posted('03');
      await giveBack(fully, ['6', '4']);
      await giveBack(fully, ['4', null]);
      oneLineLeft = await posted('04');
      await giveBack(oneLineLeft, ['10', null]);
      returnCancelled = await posted('05');
      const undone = await giveBack(returnCancelled, ['10', '4']);
      expect((await list()).ids).not.toContain(returnCancelled.id);
      expectStatus(await co.admin.browser.post(`${RETURNS}/${undone}/cancel`), 200);
      returnDraft = await posted('06');
      await giveBack(returnDraft, ['10', '4'], false);
      draft = await create('07');
      cancelled = await posted('08');
      expectStatus(await co.admin.browser.post(`${BASE}/${cancelled.id}/cancel`), 200);
    }, DB_HOOK_TIMEOUT_MS);

    afterEach(async () => {
      expect(await balanceDrift(tdb.db, co.companyId)).toEqual([]);
    });

    afterAll(async () => {
      await app.close();
      await tdb.release();
    });

    const expected = () => [untouched, partly, oneLineLeft, returnCancelled, returnDraft];

    it('lists posted ones with something left; not fully returned, draft or cancelled', async () => {
      const ids = expected().map((document) => document.id);
      expect(await list()).toEqual({ ids, total: 5 });
      // Without the filter all eight are there.
      const all = await co.admin.browser.get(BASE);
      expect(deliveryChallanListResponseSchema.parse(all.json()).total).toBe(8);
    });

    it('agrees with the returnable lines of every document', async () => {
      expect(await linesLeft(untouched.id)).toEqual(['10.000 STEEL', '4.000 BOLT']);
      expect(await linesLeft(partly.id)).toEqual(['6.000 STEEL', '3.000 BOLT']);
      expect(await linesLeft(oneLineLeft.id)).toEqual(['4.000 BOLT']);
      expect(await linesLeft(returnCancelled.id)).toEqual(['10.000 STEEL', '4.000 BOLT']);
      expect(await linesLeft(returnDraft.id)).toEqual(['10.000 STEEL', '4.000 BOLT']);
      for (const { id } of [fully, draft, cancelled]) expect(await linesLeft(id)).toEqual([]);
    });

    it('counts and pages only what it lists', async () => {
      expect(await list('&pageSize=2&page=1')).toEqual({
        ids: [untouched.id, partly.id],
        total: 5,
      });
      expect(await list('&pageSize=2&page=3')).toEqual({ ids: [returnDraft.id], total: 5 });
    });

    it('exports exactly the documents of the list', async () => {
      const numbers = expected().map((document) => document.number);
      expect(await exportedNumbers('returnable=true&sort=documentDate')).toEqual(numbers);
      expect(await exportedNumbers('sort=documentDate')).toHaveLength(8);
    });

    it('combines with the other filters and refuses any value but true', async () => {
      expect(await list('&status=DRAFT')).toEqual({ ids: [], total: 0 });
      expect(await list('&status=CANCELLED')).toEqual({ ids: [], total: 0 });
      expect((await list('&dateFrom=2026-12-02&dateTo=2026-12-04')).ids).toEqual([
        partly.id,
        oneLineLeft.id,
      ]);
      expect((await list(`&q=${String(partly.number)}`)).ids).toEqual([partly.id]);
      expect((await list(`&q=${String(fully.number)}`)).ids).toEqual([]);
      expect((await list(`&customerId=${co.customerGj.id}`)).ids).toEqual([]);
      expect((await co.admin.browser.get(`${BASE}?returnable=false`)).statusCode).toBe(400);
    });

    it("never lists or counts another company's documents", async () => {
      expect(await list('', other)).toEqual({ ids: [], total: 0 });
      const theirs = await posted('01', other);
      expect(await list('', other)).toEqual({ ids: [theirs.id], total: 1 });
      expect((await list()).total).toBe(5);
      const lines = await other.admin.browser.get(`${BASE}/${partly.id}/returnable`);
      expect(lines.statusCode).toBe(404);
    });

    it('drops a document when its last quantity goes back', async () => {
      await giveBack(oneLineLeft, [null, '4']);
      expect((await list()).ids).toEqual(
        [untouched, partly, returnCancelled, returnDraft].map((document) => document.id),
      );
    });
  },
);
