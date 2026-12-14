/**
 * Sales invoice PDF (`GET /api/sales/invoices/:id/pdf`): permission `sales.invoice.print` (Admin
 * and Manager yes, Staff no, anonymous 401), tenant isolation (another company's invoice is 404
 * and is never rendered; each company's PDF carries only its own name and logo), and what the
 * rendered page holds (tax invoice title, number, bill to / ship to, HSN, CGST/SGST vs IGST,
 * amount in words, escaping, watermark).
 *
 * The renderer is a recording fake (`app.pdf` is injectable), so these tests need no browser;
 * the real Chromium engine is tested in core/pdf/pdf-renderer.test.ts.
 */
import {
  customerSchema,
  itemSchema,
  salesInvoiceSchema,
  type Customer,
  type SalesInvoice,
} from '@erp/shared';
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
import { seedChallan } from './test-support.js';

const BASE = '/api/sales/invoices';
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

describe.skipIf(testDatabaseUrl() === null)('sales invoice PDF (needs the test database)', () => {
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
    root = await mkdtemp(join(tmpdir(), 'erp-invoice-print-'));
    app = await buildTestApp({
      env: { RATE_LIMIT_MAX: '100000', FILE_STORAGE_DIR: root },
      deps: { db: tdb.handle, pdf: renderer },
    });
    a = await setUpSalesCompany(app, tdb.db, 'Print Company A');
    b = await setUpSalesCompany(app, tdb.db, 'Print Company B');
    for (const co of [a, b]) {
      await seedStock(tdb.db, co, co.steel.id, co.warehouse.id, '100000');
      await seedStock(tdb.db, co, co.bolt.id, co.warehouse.id, '100000');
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

  async function shippingCustomer(co: SalesCompany): Promise<Customer> {
    const response = await co.admin.browser.post('/api/masters/customers', {
      code: 'CUS-SHIP',
      name: 'Nashik <Works> & Co',
      billing: { address: 'Plot 4, MIDC', city: 'Pune', stateCode: '27', pincode: '411019' },
      shippingSameAsBilling: false,
      shipping: { address: 'Gate 9, Satpur', city: 'Nashik', stateCode: '27', pincode: '422007' },
    });
    expectStatus(response, 201);
    return customerSchema.parse(response.json());
  }

  /** A draft invoice of steel 10 KG @ 150 − 5 % (GST 18 %) + bolt 4 NOS @ 12.50 (GST 12 %). */
  async function createInvoice(
    co: SalesCompany,
    customerId = co.customerMh.id,
    steelId = co.steel.id,
  ): Promise<SalesInvoice> {
    const dc = await seedChallan(tdb.db, co, {
      customerId,
      lines: [
        { itemId: steelId, qty: '10' },
        { itemId: co.bolt.id, qty: '4' },
      ],
    });
    const response = await co.admin.browser.post(BASE, {
      customerId,
      deliveryChallanIds: [dc.id],
      documentDate: '2026-12-05',
      paymentTermId: co.paymentTermId,
      notes: 'Pay to <A/c 1> & quote the invoice',
      lines: [
        {
          itemId: steelId,
          qty: '10',
          rate: '150',
          discountPct: '5',
          gstRate: 18,
          deliveryChallanLineId: dc.lineIds[0] ?? '',
        },
        {
          itemId: co.bolt.id,
          qty: '4',
          rate: '12.5',
          gstRate: 12,
          deliveryChallanLineId: dc.lineIds[1] ?? '',
        },
      ],
    });
    expectStatus(response, 201);
    return salesInvoiceSchema.parse(response.json());
  }

  async function postInvoice(co: SalesCompany, id: string): Promise<SalesInvoice> {
    const response = await co.admin.browser.post(`${BASE}/${id}/post`);
    expectStatus(response, 200);
    return salesInvoiceSchema.parse(response.json());
  }

  function pdfOf(as: SignedInUser, id: string) {
    return as.browser.get(`${BASE}/${id}/pdf`);
  }

  it('renders a posted INTRA tax invoice: number, bill/ship to, HSN, CGST + SGST, amount in words', async () => {
    const steel = await hsnItem(a, 'HSN-S', '72142090');
    const customer = await shippingCustomer(a);
    const invoice = await postInvoice(a, (await createInvoice(a, customer.id, steel.id)).id);

    const response = await pdfOf(a.admin, invoice.id);
    expect(response.statusCode, response.body).toBe(200);
    expect(response.headers['content-type']).toBe('application/pdf');
    expect(response.headers['content-disposition']).toBe(
      `inline; filename="${String(invoice.number)}.pdf"`,
    );
    expect(response.headers['cache-control']).toBe('private, no-store');
    expect(response.rawPayload.equals(FAKE_PDF)).toBe(true);

    expect(renderer.pages).toHaveLength(1);
    const page = renderer.pages[0] ?? '';
    expect(page).toContain('Tax Invoice');
    expect(page).toContain('Print Company A');
    expect(page).toContain(String(invoice.number));
    expect(page).toContain('Bill to');
    expect(page).toContain('Ship to');
    expect(page).toContain('Gate 9, Satpur');
    expect(page).toContain('Place of supply');
    expect(page).toContain('Maharashtra (27)');
    expect(page).toContain(invoice.deliveryChallans[0]?.number ?? 'missing challan');
    expect(page).toContain('72142090');
    // 10 × 150 − 5 % = 1,425.00 + 4 × 12.50 = 50.00 → taxable 1,475.00; GST 256.50 + 6.00.
    expect(invoice.taxableTotal).toBe('1475.00');
    expect(page).toContain('1,475.00');
    expect(page).toContain('CGST');
    expect(page).toContain('SGST');
    expect(page).not.toContain('IGST');
    expect(invoice.grandTotal).toBe('1737.50');
    expect(page).toContain('1,737.50');
    expect(page).toContain('Rupees One Thousand Seven Hundred Thirty-Seven and Fifty Paise Only');
    // User text is escaped, never markup.
    expect(page).toContain('Nashik &lt;Works&gt; &amp; Co (CUS-SHIP)');
    expect(page).toContain('Pay to &lt;A/c 1&gt; &amp; quote the invoice');
    expect(page).not.toContain('<Works>');
    expect(page).not.toContain('class="watermark"');
  });

  it('an INTER invoice prints IGST only; a draft prints with a DRAFT watermark and no number', async () => {
    const draft = await createInvoice(a, a.customerGj.id);
    const response = await pdfOf(a.admin, draft.id);
    expect(response.statusCode, response.body).toBe(200);
    expect(response.headers['content-disposition']).toBe(
      'inline; filename="sales-invoice-draft.pdf"',
    );
    const page = renderer.pages[0] ?? '';
    expect(page).toContain('IGST');
    expect(page).not.toContain('CGST');
    expect(page).not.toContain('Ship to');
    expect(page).toContain('<div class="watermark">DRAFT</div>');
    expect(page).toContain('Draft (no number yet)');
  });

  it('a cancelled invoice prints with a CANCELLED watermark', async () => {
    const invoice = await postInvoice(a, (await createInvoice(a)).id);
    expectStatus(await a.admin.browser.post(`${BASE}/${invoice.id}/cancel`), 200);
    expectStatus(await pdfOf(a.admin, invoice.id), 200);
    expect(renderer.pages[0]).toContain('<div class="watermark">CANCELLED</div>');
  });

  it("another company's invoice is 404 and is never rendered; an unknown id is 404", async () => {
    const invoice = await createInvoice(a);
    const response = await pdfOf(b.admin, invoice.id);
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

    const invoiceA = await createInvoice(a);
    const invoiceB = await createInvoice(b);
    expectStatus(await pdfOf(a.admin, invoiceA.id), 200);
    expectStatus(await pdfOf(b.admin, invoiceB.id), 200);

    const [pageA, pageB] = renderer.pages;
    expect(pageA).toContain(pngDataUri);
    expect(pageA).toContain('Print Company A');
    expect(pageA).not.toContain('Print Company B');
    expect(pageB).toContain('Print Company B');
    expect(pageB).not.toContain('Print Company A');
    expect(pageB).not.toContain('data:image/');
  });

  it('needs sales.invoice.print: Manager yes, Staff 403, anonymous 401', async () => {
    const invoice = await createInvoice(a);
    expectStatus(await pdfOf(manager, invoice.id), 200);

    const denied = await pdfOf(staff, invoice.id);
    expect(denied.statusCode).toBe(403);
    expect(errorOf(denied).code).toBe('forbidden');

    const anonymous = await app.inject({ method: 'GET', url: `${BASE}/${invoice.id}/pdf` });
    expect(anonymous.statusCode).toBe(401);
    expect(renderer.pages).toHaveLength(1);
  });

  it('a busy or broken renderer answers 503 with its message', async () => {
    const invoice = await createInvoice(a);
    renderer.fail = new AppError('service_unavailable', 'Printing is busy right now.');
    const response = await pdfOf(a.admin, invoice.id);
    expect(response.statusCode).toBe(503);
    expect(errorOf(response)).toMatchObject({
      code: 'service_unavailable',
      message: 'Printing is busy right now.',
    });
  });
});
