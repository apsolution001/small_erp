/**
 * GST & TDS summary, sales side: output GST from posted sales invoices per month (drafts,
 * cancelled and out-of-range invoices never count), TDS customers deducted on posted receipts per
 * customer per month, their two Excel worksheets, and company isolation.
 */
import { gstTdsSummarySchema } from '@erp/shared';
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
import { signUpAdmin } from '../../settings/users/test-support.js';
import {
  postedReceipt,
  receiptBody,
  RECEIPTS,
  seedInvoice,
  setUpReceivablesCompany,
  type ReceivablesCompany,
} from '../receivables-test-support.js';

const GST_TDS = '/api/accounts/gst-tds';
const RANGE = 'dateFrom=2026-10-01&dateTo=2026-11-30';

describe.skipIf(testDatabaseUrl() === null)(
  'GST & TDS, sales side (needs the test database)',
  () => {
    let tdb: TestDatabase;
    let app: FastifyInstance;
    let co: ReceivablesCompany;

    beforeAll(async () => {
      tdb = await acquireTestDatabase();
      app = await buildTestApp({ deps: { db: tdb.handle } });
      co = await setUpReceivablesCompany(app, tdb.db, 'Output GST Co');
      const invoice = (documentDate: string, extra: object = {}) =>
        seedInvoice(tdb.db, co, { customerId: co.customerA, documentDate, ...extra });
      await invoice('2026-10-05'); // 1000 + 90 + 90
      await invoice('2026-10-20', {
        taxableTotal: '2000.00',
        igstTotal: '360.00',
        grandTotal: '2360.00',
      });
      await invoice('2026-11-02');
      // Never counted: a draft, a cancelled invoice, one outside the range.
      await invoice('2026-11-03', { status: 'DRAFT' });
      await invoice('2026-11-04', { status: 'CANCELLED' });
      await invoice('2026-12-01');
      // Customer TDS: two receipts in October for A, one in November for B; one without TDS; one
      // cancelled.
      await postedReceipt(
        co.admin,
        receiptBody(co.customerA, { documentDate: '2026-10-10', amount: '990', tdsAmount: '10' }),
      );
      await postedReceipt(
        co.admin,
        receiptBody(co.customerA, { documentDate: '2026-10-25', amount: '495', tdsAmount: '5' }),
      );
      await postedReceipt(
        co.admin,
        receiptBody(co.customerB, { documentDate: '2026-11-15', amount: '198', tdsAmount: '2' }),
      );
      await postedReceipt(co.admin, receiptBody(co.customerB, { documentDate: '2026-11-16' }));
      const cancelled = await postedReceipt(
        co.admin,
        receiptBody(co.customerB, { documentDate: '2026-11-17', amount: '50', tdsAmount: '50' }),
      );
      await co.admin.browser.post(`${RECEIPTS}/${cancelled.id}/cancel`);
    }, DB_HOOK_TIMEOUT_MS);

    afterAll(async () => {
      await app.close();
      await tdb.release();
    });

    it('sums output GST per month and customer TDS per customer per month', async () => {
      const response = await co.admin.browser.get(`${GST_TDS}?${RANGE}`);
      expect(response.statusCode, response.body).toBe(200);
      const answer = gstTdsSummarySchema.parse(response.json());
      expect(answer.outputGst.months).toEqual([
        {
          month: '2026-10',
          billCount: 2,
          taxable: '3000.00',
          cgst: '90.00',
          sgst: '90.00',
          igst: '360.00',
          totalTax: '540.00',
        },
        {
          month: '2026-11',
          billCount: 1,
          taxable: '1000.00',
          cgst: '90.00',
          sgst: '90.00',
          igst: '0.00',
          totalTax: '180.00',
        },
      ]);
      expect(answer.outputGst.totals).toMatchObject({ billCount: 3, totalTax: '720.00' });
      expect(
        answer.customerTds.rows.map((row) => [
          row.month,
          row.customer.code,
          row.receiptCount,
          row.received,
          row.tds,
        ]),
      ).toEqual([
        ['2026-10', 'CUS-A', 2, '1485.00', '15.00'],
        ['2026-11', 'CUS-B', 1, '198.00', '2.00'],
      ]);
      expect(answer.customerTds.totals).toEqual({ received: '1683.00', tds: '17.00' });
      // The purchase side is still there (empty here).
      expect(answer.gst.months).toEqual([]);
      expect(answer.tds.rows).toEqual([]);
    });

    it('exports the output GST and customer TDS sheets in the Excel file', async () => {
      const response = await co.admin.browser.get(`${GST_TDS}/export?${RANGE}`);
      expect(response.statusCode).toBe(200);
      expect(response.headers['content-type']).toMatch(/spreadsheetml\.sheet/);
      expect(response.headers['content-disposition']).toMatch(/gst-tds-summary-.*\.xlsx/);
      const sheets = await readXlsxSheets(response.rawPayload);
      expect([...sheets.keys()]).toEqual(['Output GST', 'Input GST', 'Customer TDS', 'TDS']);

      // Rows 0-3 are the title lines, row 4 blank, row 5 the header.
      const output = sheets.get('Output GST') ?? [];
      expect(output[3]).toEqual(['Period 2026-10-01 to 2026-11-30']);
      expect(output[5]).toEqual([
        'Month',
        'Invoices',
        'Taxable',
        'CGST',
        'SGST',
        'IGST',
        'Total GST',
      ]);
      expect(output.at(-1)).toEqual(['Total', '3', '4000', '180', '180', '360', '720']);

      const tds = sheets.get('Customer TDS') ?? [];
      expect(tds[5]).toEqual(['Month', 'Customer code', 'Customer', 'Receipts', 'Received', 'TDS']);
      expect(tds.slice(6, -1).map((row) => [row[0], row[1], row[3], row[4], row[5]])).toEqual([
        ['2026-10', 'CUS-A', '2', '1485', '15'],
        ['2026-11', 'CUS-B', '1', '198', '2'],
      ]);
      expect(tds.at(-1)).toEqual(['Total', '', '', '', '1683', '17']);
    });

    it('another company sees none of these figures', async () => {
      const other = await signUpAdmin(app, 'Output GST other');
      const answer = gstTdsSummarySchema.parse(
        (await other.browser.get(`${GST_TDS}?${RANGE}`)).json(),
      );
      expect(answer.outputGst.months).toEqual([]);
      expect(answer.customerTds.rows).toEqual([]);
    });
  },
);
