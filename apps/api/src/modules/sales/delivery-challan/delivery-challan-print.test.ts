/**
 * Delivery challan PDF (`GET /api/sales/delivery-challans/:id/pdf`): permission
 * `sales.deliveryChallan.print` (Admin and Manager yes, Staff no, anonymous 401), tenant isolation
 * (another company's challan is 404 and is never rendered; each company's PDF carries only its own
 * name and logo), and what the rendered page holds (number, customer, dispatch details, HSN,
 * quantities and NO amounts, escaping, watermark).
 *
 * The renderer is a recording fake (`app.pdf` is injectable), so these tests need no browser;
 * the real Chromium engine is tested in core/pdf/pdf-renderer.test.ts.
 */
import { deliveryChallanSchema, itemSchema, type DeliveryChallan } from '@erp/shared';
import type { FastifyInstance } from 'fastify';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { AppError } from '../../../core/http/app-error.js';
import type { PdfRenderer } from '../../../core/pdf/pdf-renderer.js';
import { buildTestApp } from '../../../core/testing.js';
import {
  acquireTestDatabase,
  DB_HOOK_TIMEOUT_MS,
  testDatabaseUrl,
  type TestDatabase,
} from '../../../db/testing/test-database.js';
import { logoUpload, PNG } from '../../settings/company/company-logo.test-support.js';
import { signInWithRole, type SignedInUser } from '../../settings/users/test-support.js';
import {
  errorOf,
  expectStatus,
  seedStock,
  setUpSalesCompany,
  type SalesCompany,
} from '../sales-common/test-support.js';

const BASE = '/api/sales/delivery-challans';
const FAKE_PDF = Buffer.from('%PDF-1.7 fake');

/** Records every HTML page it is asked to render. */
function recordingRenderer(): PdfRenderer & { pages: string[]; fail: AppError | null } {
  const renderer = {
    pages: [] as string[],
    fail: null as AppError | null,
    render(html: string) {
      if (renderer.fail !== null) return Promise.reject(renderer.fail);
      renderer.pages.push(html);
      return Promise.resolve(FAKE_PDF);
    },
    close: () => Promise.resolve(),
  };
  return renderer;
}

describe.skipIf(testDatabaseUrl() === null)(
  'delivery challan PDF (needs the test database)',
  () => {
    let tdb: TestDatabase;
    let app: FastifyInstance;
    let root: string;
    const renderer = recordingRenderer();
    let a: SalesCompany;
    let b: SalesCompany;
    // Signed in once here (password hashing is slow), not inside the permission test.
    let manager: SignedInUser;
    let staff: SignedInUser;

    beforeAll(async () => {
      tdb = await acquireTestDatabase();
      root = await mkdtemp(join(tmpdir(), 'erp-challan-print-'));
      app = await buildTestApp({
        env: { RATE_LIMIT_MAX: '100000', FILE_STORAGE_DIR: root },
        deps: { db: tdb.handle, pdf: renderer },
      });
      a = await setUpSalesCompany(app, tdb.db, 'Print Company A');
      b = await setUpSalesCompany(app, tdb.db, 'Print Company B');
      for (const co of [a, b]) {
        await seedStock(tdb.db, co, co.steel.id, co.warehouse.id, '1000');
        await seedStock(tdb.db, co, co.bolt.id, co.warehouse.id, '1000');
      }
      manager = await signInWithRole(app, a.admin, 'Manager');
      staff = await signInWithRole(app, a.admin, 'Staff');
    }, DB_HOOK_TIMEOUT_MS);

    beforeEach(() => {
      renderer.pages.length = 0;
      renderer.fail = null;
    });

    afterAll(async () => {
      await app.close();
      await tdb.release();
      await rm(root, { recursive: true, force: true });
    });

    async function hsnItem(co: SalesCompany, code: string, hsnCode: string) {
      const response = await co.admin.browser.post('/api/masters/items', {
        code,
        name: `Item ${code}`,
        itemType: 'FG',
        uomId: co.steel.uom.id,
        gstRate: 18,
        hsnCode,
      });
      expectStatus(response, 201);
      const item = itemSchema.parse(response.json());
      await seedStock(tdb.db, co, item.id, co.warehouse.id, '1000');
      return item;
    }

    /** A draft challan of steel 2.5 KG + bolt 3 NOS from the main warehouse. */
    async function createDc(co: SalesCompany, steelId = co.steel.id): Promise<DeliveryChallan> {
      const response = await co.admin.browser.post(BASE, {
        customerId: co.customerMh.id,
        documentDate: '2026-12-06',
        warehouseId: co.warehouse.id,
        vehicleNo: 'MH12AB1234',
        transporter: 'Speed <Logistics> & Sons',
        notes: 'Unload at <Gate 2> & call first',
        lines: [
          { itemId: steelId, qty: '2.5' },
          { itemId: co.bolt.id, qty: '3' },
        ],
      });
      expectStatus(response, 201);
      return deliveryChallanSchema.parse(response.json());
    }

    async function postDc(co: SalesCompany, id: string): Promise<DeliveryChallan> {
      const response = await co.admin.browser.post(`${BASE}/${id}/post`);
      expectStatus(response, 200);
      return deliveryChallanSchema.parse(response.json());
    }

    function pdfOf(as: SignedInUser, id: string) {
      return as.browser.get(`${BASE}/${id}/pdf`);
    }

    it('renders a posted challan: number, customer, dispatch details, HSN, quantities, no amounts', async () => {
      const steel = await hsnItem(a, 'HSN-S', '72142090');
      const dc = await postDc(a, (await createDc(a, steel.id)).id);

      const response = await pdfOf(a.admin, dc.id);
      expect(response.statusCode, response.body).toBe(200);
      expect(response.headers['content-type']).toBe('application/pdf');
      expect(response.headers['content-disposition']).toBe(
        `inline; filename="${String(dc.number)}.pdf"`,
      );
      expect(response.headers['cache-control']).toBe('private, no-store');
      expect(response.rawPayload.equals(FAKE_PDF)).toBe(true);

      expect(renderer.pages).toHaveLength(1);
      const page = renderer.pages[0] ?? '';
      expect(page).toContain('Delivery Challan');
      expect(page).toContain('Print Company A');
      expect(page).toContain(String(dc.number));
      expect(page).toContain('Pune Engineering (CUS-MH)');
      expect(page).toContain('Main Store');
      expect(page).toContain('MH12AB1234');
      expect(page).toContain('72142090');
      expect(page).toContain('2.500');
      // A challan carries no prices: no rate, GST or amount in words.
      expect(page).not.toContain('Rate');
      expect(page).not.toContain('GST %');
      expect(page).not.toContain('Amount in words');
      // User text is escaped, never markup.
      expect(page).toContain('Speed &lt;Logistics&gt; &amp; Sons');
      expect(page).toContain('Unload at &lt;Gate 2&gt; &amp; call first');
      expect(page).not.toContain('<Gate 2>');
      expect(page).not.toContain('class="watermark"');
    });

    it('a draft prints with a DRAFT watermark and no number', async () => {
      const draft = await createDc(a);
      const response = await pdfOf(a.admin, draft.id);
      expect(response.statusCode, response.body).toBe(200);
      expect(response.headers['content-disposition']).toBe(
        'inline; filename="delivery-challan-draft.pdf"',
      );
      const page = renderer.pages[0] ?? '';
      expect(page).toContain('<div class="watermark">DRAFT</div>');
      expect(page).toContain('Draft (no number yet)');
    });

    it('a cancelled challan prints with a CANCELLED watermark', async () => {
      const dc = await postDc(a, (await createDc(a)).id);
      expectStatus(await a.admin.browser.post(`${BASE}/${dc.id}/cancel`), 200);
      expectStatus(await pdfOf(a.admin, dc.id), 200);
      expect(renderer.pages[0]).toContain('<div class="watermark">CANCELLED</div>');
    });

    it("another company's challan is 404 and is never rendered; an unknown id is 404", async () => {
      const dc = await createDc(a);
      const response = await pdfOf(b.admin, dc.id);
      expect(response.statusCode).toBe(404);
      expect(errorOf(response).code).toBe('not_found');
      expectStatus(await pdfOf(a.admin, '00000000-0000-4000-8000-000000000000'), 404);
      expectStatus(await a.admin.browser.get(`${BASE}/not-a-uuid/pdf`), 404);
      expect(renderer.pages).toHaveLength(0);
    });

    it('each company prints only its own name and logo', async () => {
      const upload = logoUpload(PNG);
      const uploaded = await a.admin.browser.request({
        method: 'PUT',
        url: '/api/settings/company/logo',
        ...upload,
      });
      expectStatus(uploaded, 200);
      const pngDataUri = `data:image/png;base64,${PNG.toString('base64')}`;

      const dcA = await createDc(a);
      const dcB = await createDc(b);
      expectStatus(await pdfOf(a.admin, dcA.id), 200);
      expectStatus(await pdfOf(b.admin, dcB.id), 200);

      const [pageA, pageB] = renderer.pages;
      expect(pageA).toContain(pngDataUri);
      expect(pageA).toContain('Print Company A');
      expect(pageA).not.toContain('Print Company B');
      expect(pageB).toContain('Print Company B');
      expect(pageB).not.toContain('Print Company A');
      expect(pageB).not.toContain('data:image/');
    });

    it('needs sales.deliveryChallan.print: Manager yes, Staff 403, anonymous 401', async () => {
      const dc = await createDc(a);
      expectStatus(await pdfOf(manager, dc.id), 200);

      const denied = await pdfOf(staff, dc.id);
      expect(denied.statusCode).toBe(403);
      expect(errorOf(denied).code).toBe('forbidden');

      const anonymous = await app.inject({ method: 'GET', url: `${BASE}/${dc.id}/pdf` });
      expect(anonymous.statusCode).toBe(401);
      expect(renderer.pages).toHaveLength(1);
    });

    it('a busy or broken renderer answers 503 with its message', async () => {
      const dc = await createDc(a);
      renderer.fail = new AppError('service_unavailable', 'Printing is busy right now.');
      const response = await pdfOf(a.admin, dc.id);
      expect(response.statusCode).toBe(503);
      expect(errorOf(response)).toMatchObject({
        code: 'service_unavailable',
        message: 'Printing is busy right now.',
      });
    });
  },
);
