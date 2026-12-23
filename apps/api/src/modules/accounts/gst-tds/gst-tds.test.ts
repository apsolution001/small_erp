/**
 * GST & TDS summary: month-wise input GST from posted purchase bills (CGST / SGST / IGST), TDS on
 * posted payments per supplier per month, the company's GSTIN and TAN, exact totals, the date
 * rules, the Excel export (one worksheet per section), isolation and permissions. Also the new
 * master fields it relies on: the company TAN format, supplier TDS % and party opening balances.
 */
import {
  companySettingsSchema,
  gstTdsSummarySchema,
  supplierSchema,
  customerSchema,
} from '@erp/shared';
import type { FastifyInstance } from 'fastify';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  acquireTestDatabase,
  DB_HOOK_TIMEOUT_MS,
  testDatabaseUrl,
  type TestDatabase,
} from '../../../db/testing/test-database.js';
import { readXlsxSheets } from '../../../core/export/test-support.js';
import { buildTestApp } from '../../../core/testing.js';
import { addRole, fieldsOf } from '../../crm/lead/test-support.js';
import { signInWithRole, signUpAdmin } from '../../settings/users/test-support.js';
import {
  paymentBody,
  postedPayment,
  seedBill,
  setUpAccountsCompany,
  type AccountsCompany,
} from '../test-support.js';

const SUMMARY = '/api/accounts/gst-tds';

describe.skipIf(testDatabaseUrl() === null)('GST & TDS summary (needs the test database)', () => {
  let tdb: TestDatabase;
  let app: FastifyInstance;
  let co: AccountsCompany;

  beforeAll(async () => {
    tdb = await acquireTestDatabase();
    app = await buildTestApp({ deps: { db: tdb.handle } });
    co = await setUpAccountsCompany(app, tdb.db, 'GST TDS Co');
    const settings = companySettingsSchema.parse(
      (await co.admin.browser.get('/api/settings/company')).json(),
    );
    const saved = await co.admin.browser.request({
      method: 'PATCH',
      url: '/api/settings/company',
      payload: {
        name: settings.name,
        gstin: '27ABCDE1234F1Z5',
        stateCode: '27',
        tan: ' pnea12345b ',
        documentPrefixes: settings.documentPrefixes,
      },
    });
    expect(saved.statusCode, saved.body).toBe(200);

    const bill = (supplierId: string, documentDate: string, extra = {}) =>
      seedBill(tdb.db, co, { supplierId, documentDate, ...extra });
    // November: one CGST + SGST bill, one IGST bill; December: one bill. Draft / cancelled: never.
    const nov = await bill(co.supplierA, '2026-11-03');
    await bill(co.supplierB, '2026-11-20', {
      taxableTotal: '2000.00',
      igstTotal: '360.00',
      grandTotal: '2360.00',
    });
    const dec = await bill(co.supplierA, '2026-12-01', {
      taxableTotal: '500.50',
      cgstTotal: '45.05',
      sgstTotal: '45.04',
      grandTotal: '590.59',
    });
    await bill(co.supplierA, '2026-11-05', { status: 'DRAFT' });
    await bill(co.supplierA, '2026-11-06', { status: 'CANCELLED' });
    // Outside the range.
    await bill(co.supplierA, '2026-10-31');

    // TDS: supplier A twice in November, once in December; supplier B once in November without TDS.
    await postedPayment(
      co.admin,
      paymentBody(co.supplierA, {
        documentDate: '2026-11-10',
        amount: '590',
        tdsAmount: '5',
        allocations: [{ purchaseBillId: nov.id, amount: '595' }],
      }),
    );
    await postedPayment(
      co.admin,
      paymentBody(co.supplierA, {
        documentDate: '2026-11-25',
        amount: '575',
        tdsAmount: '5.00',
        allocations: [{ purchaseBillId: nov.id, amount: '580' }],
      }),
    );
    await postedPayment(
      co.admin,
      paymentBody(co.supplierA, {
        documentDate: '2026-12-05',
        amount: '585.59',
        tdsAmount: '5',
        allocations: [{ purchaseBillId: dec.id, amount: '590.59' }],
      }),
    );
    await postedPayment(co.admin, paymentBody(co.supplierB, { documentDate: '2026-11-21' }));
    const cancelled = await postedPayment(
      co.admin,
      paymentBody(co.supplierA, { documentDate: '2026-11-26', amount: '1', tdsAmount: '1' }),
    );
    await co.admin.browser.post(`/api/accounts/payments/${cancelled.id}/cancel`);
  }, DB_HOOK_TIMEOUT_MS);

  afterAll(async () => {
    await app.close();
    await tdb.release();
  });

  async function summary(query: string) {
    const response = await co.admin.browser.get(`${SUMMARY}?${query}`);
    expect(response.statusCode, response.body).toBe(200);
    return gstTdsSummarySchema.parse(response.json());
  }

  it('sums input GST per month and TDS per supplier per month, with GSTIN and TAN', async () => {
    const answer = await summary('dateFrom=2026-11-01&dateTo=2026-12-31');
    expect(answer.company).toMatchObject({ gstin: '27ABCDE1234F1Z5', tan: 'PNEA12345B' });
    expect(answer.gst.months).toEqual([
      {
        month: '2026-11',
        billCount: 2,
        taxable: '3000.00',
        cgst: '90.00',
        sgst: '90.00',
        igst: '360.00',
        totalTax: '540.00',
      },
      {
        month: '2026-12',
        billCount: 1,
        taxable: '500.50',
        cgst: '45.05',
        sgst: '45.04',
        igst: '0.00',
        totalTax: '90.09',
      },
    ]);
    expect(answer.gst.totals).toEqual({
      billCount: 3,
      taxable: '3500.50',
      cgst: '135.05',
      sgst: '135.04',
      igst: '360.00',
      totalTax: '630.09',
    });
    expect(
      answer.tds.rows.map((row) => [
        row.month,
        row.supplier.code,
        row.paymentCount,
        row.paid,
        row.tds,
      ]),
    ).toEqual([
      ['2026-11', 'SUP-A', 2, '1165.00', '10.00'],
      ['2026-12', 'SUP-A', 1, '585.59', '5.00'],
    ]);
    expect(answer.tds.totals).toEqual({ paid: '1750.59', tds: '15.00' });
  });

  it('requires both dates in order, at most 36 months', async () => {
    expect((await co.admin.browser.get(SUMMARY)).statusCode).toBe(400);
    const order = await co.admin.browser.get(`${SUMMARY}?dateFrom=2026-12-02&dateTo=2026-12-01`);
    expect(fieldsOf(order).map((f) => f.path)).toEqual(['dateTo']);
    const long = await co.admin.browser.get(`${SUMMARY}?dateFrom=2024-01-01&dateTo=2027-01-01`);
    expect(fieldsOf(long).map((f) => f.code)).toEqual(['range_too_long']);
    expect((await summary('dateFrom=2024-01-01&dateTo=2026-12-31')).gst.months).toHaveLength(3);
  });

  it('exports one Excel file with a sheet per section, each with the company title lines', async () => {
    const response = await co.admin.browser.get(
      `${SUMMARY}/export?dateFrom=2026-11-01&dateTo=2026-12-31`,
    );
    expect(response.statusCode).toBe(200);
    expect(response.headers['content-type']).toMatch(/spreadsheetml\.sheet/);
    expect(response.headers['content-disposition']).toMatch(/gst-tds-summary-.*\.xlsx/);
    const sheets = await readXlsxSheets(response.rawPayload);
    expect([...sheets.keys()]).toEqual(['Output GST', 'Input GST', 'Customer TDS', 'TDS']);

    // Rows 0-3: company, GSTIN, TAN, period; row 4 blank; row 5 the header.
    const gst = sheets.get('Input GST') ?? [];
    expect(gst[2]).toEqual(['TAN PNEA12345B']);
    expect(gst[3]).toEqual(['Period 2026-11-01 to 2026-12-31']);
    expect(gst[4]).toEqual([]);
    expect(gst[5]).toEqual(['Month', 'Bills', 'Taxable', 'CGST', 'SGST', 'IGST', 'Total GST']);
    // Amounts and counts are number cells ('360' for 360.00).
    expect(gst.at(-1)).toEqual(['Total', '3', '3500.5', '135.05', '135.04', '360', '630.09']);

    const tds = sheets.get('TDS') ?? [];
    expect(tds[2]).toEqual(['TAN PNEA12345B']);
    expect(tds[5]).toEqual(['Month', 'Supplier code', 'Supplier', 'Payments', 'Paid', 'TDS']);
    expect(tds.at(-1)).toEqual(['Total', '', '', '', '1750.59', '15']);

    // No sales in this company: the sales sheets hold the header and the zero Total line only.
    expect(sheets.get('Output GST')?.slice(5)).toEqual([
      ['Month', 'Invoices', 'Taxable', 'CGST', 'SGST', 'IGST', 'Total GST'],
      ['Total', '0', '0', '0', '0', '0', '0'],
    ]);
    expect(sheets.get('Customer TDS')?.[5]).toEqual([
      'Month',
      'Customer code',
      'Customer',
      'Receipts',
      'Received',
      'TDS',
    ]);
  });

  it('another company sees only its own figures; permissions per action', async () => {
    const other = await signUpAdmin(app, 'Other GST Co');
    const theirs = await other.browser.get(`${SUMMARY}?dateFrom=2026-11-01&dateTo=2026-12-31`);
    const parsed = gstTdsSummarySchema.parse(theirs.json());
    expect(parsed.gst.months).toEqual([]);
    expect(parsed.tds.rows).toEqual([]);
    expect(parsed.company.tan).toBeNull();

    await addRole(co.admin, 'GST viewer', ['accounts.gstTds.view']);
    const viewer = await signInWithRole(app, co.admin, 'GST viewer');
    const staff = await signInWithRole(app, co.admin, 'Staff');
    const range = 'dateFrom=2026-11-01&dateTo=2026-12-31';
    expect((await staff.browser.get(`${SUMMARY}?${range}`)).statusCode).toBe(403);
    expect((await viewer.browser.get(`${SUMMARY}?${range}`)).statusCode).toBe(200);
    expect((await viewer.browser.get(`${SUMMARY}/export?${range}`)).statusCode).toBe(403);
  });

  describe('master fields used by accounts', () => {
    it('validates the company TAN format', async () => {
      const settings = companySettingsSchema.parse(
        (await co.admin.browser.get('/api/settings/company')).json(),
      );
      const response = await co.admin.browser.request({
        method: 'PATCH',
        url: '/api/settings/company',
        payload: {
          name: settings.name,
          tan: 'ABC123',
          documentPrefixes: settings.documentPrefixes,
        },
      });
      expect(fieldsOf(response).map((f) => f.path)).toEqual(['tan']);
    });

    it('stores supplier TDS % and opening balance; a balance needs its date; 0 clears the date', async () => {
      const base = { name: 'Field Supplier', address: { stateCode: '27' } };
      const bad = await co.admin.browser.post('/api/masters/suppliers', {
        ...base,
        code: 'SUP-F1',
        tdsPct: '101',
        openingBalance: '-5',
      });
      expect(
        fieldsOf(bad)
          .map((f) => f.path)
          .sort(),
      ).toEqual(['openingBalance', 'tdsPct']);
      const noDate = await co.admin.browser.post('/api/masters/suppliers', {
        ...base,
        code: 'SUP-F2',
        openingBalance: '100',
      });
      expect(fieldsOf(noDate).map((f) => f.path)).toEqual(['openingBalanceDate']);
      const created = await co.admin.browser.post('/api/masters/suppliers', {
        ...base,
        code: 'SUP-F3',
        tdsPct: '0.75',
        openingBalance: '0',
        openingBalanceDate: '2026-04-01',
      });
      expect(created.statusCode, created.body).toBe(201);
      expect(supplierSchema.parse(created.json())).toMatchObject({
        tdsPct: '0.75',
        openingBalance: '0.00',
        openingBalanceDate: null,
      });
    });

    it('stores a customer opening balance with its date', async () => {
      const created = await co.admin.browser.post('/api/masters/customers', {
        code: 'CUS-F1',
        name: 'Field Customer',
        billing: { stateCode: '27' },
        openingBalance: '2500.5',
        openingBalanceDate: '2026-04-01',
      });
      expect(created.statusCode, created.body).toBe(201);
      expect(customerSchema.parse(created.json())).toMatchObject({
        openingBalance: '2500.50',
        openingBalanceDate: '2026-04-01',
      });
      const noDate = await co.admin.browser.post('/api/masters/customers', {
        code: 'CUS-F2',
        name: 'Field Customer 2',
        billing: { stateCode: '27' },
        openingBalance: '1',
      });
      expect(fieldsOf(noDate).map((f) => f.path)).toEqual(['openingBalanceDate']);
    });
  });
});
