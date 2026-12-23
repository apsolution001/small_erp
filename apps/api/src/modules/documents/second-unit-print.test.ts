/**
 * PDFs of documents entered in boxes of 12 (purchase order, delivery challan, sales invoice): the
 * page shows the quantity, unit and rate as entered (2 BOX at 120.00), never the pieces behind
 * them; another company's document is 404 and never rendered. The renderer is a recording fake.
 */
import type { Uom } from '@erp/shared';
import type { FastifyInstance } from 'fastify';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { buildTestApp } from '../../core/testing.js';
import {
  acquireTestDatabase,
  DB_HOOK_TIMEOUT_MS,
  testDatabaseUrl,
  type TestDatabase,
} from '../../db/testing/test-database.js';
import {
  setUpPurchaseCompany,
  type PurchaseCompany,
} from '../purchase/purchase-common/test-support.js';
import {
  seedStock,
  setUpSalesCompany,
  type SalesCompany,
} from '../sales/sales-common/test-support.js';
import {
  addBoxedItem,
  addUnit,
  create,
  DELIVERY_CHALLAN,
  first,
  posted,
  priced,
  PURCHASE_ORDER,
  quantity,
  SALES_INVOICE,
  type DocumentApi,
  type UnitCompany,
} from './second-unit.test-support.js';
import { expectStatus } from './test-support.js';

/** The quantity and unit cells of the document's lines, in order. */
function quantityCells(page: string): string[][] {
  const cells = page.matchAll(/<td class="num">([\d.,]+)<\/td>\s*<td>([A-Z]+)<\/td>/g);
  return [...cells].map((match) => [match[1] ?? '', match[2] ?? '']);
}

describe.skipIf(testDatabaseUrl() === null)(
  'PDFs of lines in a second unit (needs the test database)',
  () => {
    let tdb: TestDatabase;
    let app: FastifyInstance;
    let buyer: PurchaseCompany;
    let seller: SalesCompany;
    const pages: string[] = [];

    beforeAll(async () => {
      tdb = await acquireTestDatabase();
      const pdf = {
        render(html: string) {
          pages.push(html);
          return Promise.resolve(Buffer.from('%PDF-1.7 fake'));
        },
        close: () => Promise.resolve(),
      };
      app = await buildTestApp({
        env: { RATE_LIMIT_MAX: '100000' },
        deps: { db: tdb.handle, pdf },
      });
      buyer = await setUpPurchaseCompany(app, tdb.db, 'Print Boxes Buyer');
      seller = await setUpSalesCompany(app, tdb.db, 'Print Boxes Seller');
    }, DB_HOOK_TIMEOUT_MS);

    beforeEach(() => {
      pages.length = 0;
    });

    afterAll(async () => {
      await app.close();
      await tdb.release();
    });

    async function pageOf(
      co: UnitCompany,
      stranger: UnitCompany,
      doc: DocumentApi<unknown>,
      id: string,
    ): Promise<string> {
      const url = `${doc.url}/${id}/pdf`;
      expect((await stranger.admin.browser.get(url)).statusCode).toBe(404);
      expect(pages).toEqual([]);
      expectStatus(await co.admin.browser.get(url), 200);
      return first(pages);
    }

    it('purchase order: 2 BOX at 120.00, next to a line in the main unit', async () => {
      const box: Uom = await addUnit(buyer, 'BOX', 0);
      const clip = await addBoxedItem(buyer, 'CLIP', box);
      const po = await create(buyer, PURCHASE_ORDER, {
        supplierId: buyer.supplierMh.id,
        documentDate: '2026-12-05',
        lines: [priced(clip, '2', '120', box), priced(clip, '5', '11')],
      });
      const page = await pageOf(buyer, seller, PURCHASE_ORDER, po.id);
      expect(quantityCells(page)).toEqual([
        ['2', 'BOX'],
        ['5', 'NOS'],
      ]);
      expect(page).toContain('120.00');
      expect(page).toContain('240.00');
    });

    it('delivery challan and sales invoice: the boxes delivered and billed', async () => {
      const box = await addUnit(seller, 'BOX', 0);
      const clip = await addBoxedItem(seller, 'CLIP', box);
      await seedStock(tdb.db, seller, clip.id, seller.warehouse.id, '100');
      const challan = await posted(seller, DELIVERY_CHALLAN, {
        customerId: seller.customerMh.id,
        documentDate: '2026-12-06',
        warehouseId: seller.warehouse.id,
        lines: [quantity(clip, '2', box)],
      });
      const challanPage = await pageOf(seller, buyer, DELIVERY_CHALLAN, challan.id);
      expect(quantityCells(challanPage)).toEqual([['2', 'BOX']]);

      pages.length = 0;
      const invoice = await create(seller, SALES_INVOICE, {
        customerId: seller.customerMh.id,
        deliveryChallanIds: [challan.id],
        documentDate: '2026-12-07',
        lines: [
          { ...priced(clip, '2', '120', box), deliveryChallanLineId: first(challan.lines).id },
        ],
      });
      const invoicePage = await pageOf(seller, buyer, SALES_INVOICE, invoice.id);
      expect(quantityCells(invoicePage)).toEqual([['2', 'BOX']]);
      expect(invoicePage).toContain('120.00');
      expect(invoicePage).toContain('240.00');
    });
  },
);
