/**
 * Purchase order PDF (`GET /api/purchase/orders/:id/pdf`): permission `purchase.order.print`
 * (Admin and Manager yes, Staff no, anonymous 401), tenant isolation (another company's PO is
 * 404 and is never rendered; each company's PDF carries only its own name and logo), and what
 * the rendered page holds (number, supplier, HSN, CGST/SGST vs IGST, amount in words, watermark).
 *
 * The renderer is a recording fake (`app.pdf` is injectable), so these tests need no browser;
 * the real Chromium engine is tested in core/pdf/pdf-renderer.test.ts.
 */
import { itemSchema, purchaseOrderSchema, type PurchaseOrder } from '@erp/shared';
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
  setUpPurchaseCompany,
  type PurchaseCompany,
} from '../purchase-common/test-support.js';

const BASE = '/api/purchase/orders';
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

describe.skipIf(testDatabaseUrl() === null)('purchase order PDF (needs the test database)', () => {
  let tdb: TestDatabase;
  let app: FastifyInstance;
  let root: string;
  const renderer = recordingRenderer();
  let a: PurchaseCompany;
  let b: PurchaseCompany;

  beforeAll(async () => {
    tdb = await acquireTestDatabase();
    root = await mkdtemp(join(tmpdir(), 'erp-po-print-'));
    app = await buildTestApp({
      env: { RATE_LIMIT_MAX: '100000', FILE_STORAGE_DIR: root },
      deps: { db: tdb.handle, pdf: renderer },
    });
    a = await setUpPurchaseCompany(app, tdb.db, 'Print Company A');
    b = await setUpPurchaseCompany(app, tdb.db, 'Print Company B');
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

  async function hsnItem(co: PurchaseCompany, code: string, hsnCode: string) {
    const response = await co.admin.browser.post('/api/masters/items', {
      code,
      name: `Item ${code}`,
      itemType: 'RM',
      uomId: co.bolt.uom.id,
      gstRate: 18,
      hsnCode,
    });
    expectStatus(response, 201);
    return itemSchema.parse(response.json());
  }

  async function createPo(co: PurchaseCompany, supplierId: string, itemId: string) {
    const response = await co.admin.browser.post(BASE, {
      supplierId,
      documentDate: '2026-12-05',
      expectedDate: '2026-12-20',
      paymentTermId: co.paymentTermId,
      notes: 'Deliver to <Gate 2> & call first',
      lines: [
        { itemId, qty: '1000', rate: '100', discountPct: '0', gstRate: 18 },
        { itemId: co.steel.id, qty: '2.5', rate: '40', discountPct: '10', gstRate: 18 },
      ],
    });
    expectStatus(response, 201);
    return purchaseOrderSchema.parse(response.json());
  }

  async function postPo(co: PurchaseCompany, id: string): Promise<PurchaseOrder> {
    const response = await co.admin.browser.post(`${BASE}/${id}/post`);
    expectStatus(response, 200);
    return purchaseOrderSchema.parse(response.json());
  }

  function pdfOf(as: SignedInUser, id: string) {
    return as.browser.get(`${BASE}/${id}/pdf`);
  }

  it('renders a posted INTRA order: number, supplier, HSN, CGST + SGST, amount in words', async () => {
    const item = await hsnItem(a, 'HSN-A', '73181500');
    const po = await postPo(a, (await createPo(a, a.supplierMh.id, item.id)).id);

    const response = await pdfOf(a.admin, po.id);
    expect(response.statusCode, response.body).toBe(200);
    expect(response.headers['content-type']).toBe('application/pdf');
    expect(response.headers['content-disposition']).toBe(
      `inline; filename="${String(po.number)}.pdf"`,
    );
    expect(response.headers['cache-control']).toBe('private, no-store');
    expect(response.rawPayload.equals(FAKE_PDF)).toBe(true);

    expect(renderer.pages).toHaveLength(1);
    const page = renderer.pages[0] ?? '';
    expect(page).toContain('Print Company A');
    expect(page).toContain(String(po.number));
    expect(page).toContain('Mumbai Metals (SUP-MH)');
    expect(page).toContain('73181500');
    // 1000 × 100 = 1,00,000.00 + 2.5 × 40 − 10 % = 90.00 → taxable 1,00,090.00; GST 18 %.
    expect(po.taxableTotal).toBe('100090.00');
    expect(page).toContain('1,00,090.00');
    expect(page).toContain('CGST');
    expect(page).toContain('SGST');
    expect(page).not.toContain('IGST');
    expect(po.grandTotal).toBe('118106.20');
    expect(page).toContain('1,18,106.20');
    expect(page).toContain(
      'Rupees One Lakh Eighteen Thousand One Hundred Six and Twenty Paise Only',
    );
    // User text is escaped, never markup.
    expect(page).toContain('Deliver to &lt;Gate 2&gt; &amp; call first');
    expect(page).not.toContain('class="watermark"');
  });

  it('an INTER order prints IGST only; a draft prints with a DRAFT watermark and no number', async () => {
    const draft = await createPo(a, a.supplierGj.id, a.bolt.id);
    const response = await pdfOf(a.admin, draft.id);
    expect(response.statusCode, response.body).toBe(200);
    expect(response.headers['content-disposition']).toBe(
      'inline; filename="purchase-order-draft.pdf"',
    );
    const page = renderer.pages[0] ?? '';
    expect(page).toContain('IGST');
    expect(page).not.toContain('CGST');
    expect(page).toContain('<div class="watermark">DRAFT</div>');
    expect(page).toContain('Draft (no number yet)');
  });

  it('a cancelled order prints with a CANCELLED watermark', async () => {
    const po = await postPo(a, (await createPo(a, a.supplierMh.id, a.bolt.id)).id);
    expectStatus(await a.admin.browser.post(`${BASE}/${po.id}/cancel`), 200);
    expectStatus(await pdfOf(a.admin, po.id), 200);
    expect(renderer.pages[0]).toContain('<div class="watermark">CANCELLED</div>');
  });

  it("another company's order is 404 and is never rendered; an unknown id is 404", async () => {
    const po = await createPo(a, a.supplierMh.id, a.bolt.id);
    const response = await pdfOf(b.admin, po.id);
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

    const poA = await createPo(a, a.supplierMh.id, a.bolt.id);
    const poB = await createPo(b, b.supplierMh.id, b.bolt.id);
    expectStatus(await pdfOf(a.admin, poA.id), 200);
    expectStatus(await pdfOf(b.admin, poB.id), 200);

    const [pageA, pageB] = renderer.pages;
    expect(pageA).toContain(pngDataUri);
    expect(pageA).toContain('Print Company A');
    expect(pageA).not.toContain('Print Company B');
    expect(pageB).toContain('Print Company B');
    expect(pageB).not.toContain('Print Company A');
    expect(pageB).not.toContain('data:image/');
  });

  it('needs purchase.order.print: Manager yes, Staff 403, anonymous 401', async () => {
    const po = await createPo(a, a.supplierMh.id, a.bolt.id);
    const manager = await signInWithRole(app, a.admin, 'Manager');
    expectStatus(await pdfOf(manager, po.id), 200);

    const staff = await signInWithRole(app, a.admin, 'Staff');
    const denied = await pdfOf(staff, po.id);
    expect(denied.statusCode).toBe(403);
    expect(errorOf(denied).code).toBe('forbidden');

    const anonymous = await app.inject({ method: 'GET', url: `${BASE}/${po.id}/pdf` });
    expect(anonymous.statusCode).toBe(401);
    expect(renderer.pages).toHaveLength(1);
  });

  it('a busy or broken renderer answers 503 with its message', async () => {
    const po = await createPo(a, a.supplierMh.id, a.bolt.id);
    renderer.fail = new AppError('service_unavailable', 'Printing is busy right now.');
    const response = await pdfOf(a.admin, po.id);
    expect(response.statusCode).toBe(503);
    expect(errorOf(response)).toMatchObject({
      code: 'service_unavailable',
      message: 'Printing is busy right now.',
    });
  });
});
