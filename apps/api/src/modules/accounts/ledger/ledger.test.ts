/**
 * Party Ledger (supplier side): the opening balance line, posted bills (credit), posted payments
 * incl. TDS (debit), the running balance, the balance before a date range, totals and closing
 * balance over all pages, paging and order, Excel export, validation, isolation and permissions.
 */
import { partyLedgerResponseSchema } from '@erp/shared';
import type { FastifyInstance } from 'fastify';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  acquireTestDatabase,
  DB_HOOK_TIMEOUT_MS,
  testDatabaseUrl,
  type TestDatabase,
} from '../../../db/testing/test-database.js';
import { readXlsxRows } from '../../../core/export/test-support.js';
import { buildTestApp } from '../../../core/testing.js';
import { addRole, fieldsOf } from '../../crm/lead/test-support.js';
import { signInWithRole, signUpAdmin } from '../../settings/users/test-support.js';
import {
  createPayment,
  paymentBody,
  postedPayment,
  seedBill,
  setUpAccountsCompany,
  type AccountsCompany,
} from '../test-support.js';

const LEDGER = '/api/accounts/ledger';

describe.skipIf(testDatabaseUrl() === null)('party ledger (needs the test database)', () => {
  let tdb: TestDatabase;
  let app: FastifyInstance;
  let co: AccountsCompany;
  let bill1: { id: string; number: string | null };
  let bill2: { id: string; number: string | null };
  let p1: { id: string; number: string | null };
  let p2: { id: string; number: string | null };

  beforeAll(async () => {
    tdb = await acquireTestDatabase();
    app = await buildTestApp({ deps: { db: tdb.handle } });
    co = await setUpAccountsCompany(app, tdb.db, 'Ledger Co');
    // Supplier B: opening balance 5000.00 on 2026-04-01.
    bill1 = await seedBill(tdb.db, co, { supplierId: co.supplierB, documentDate: '2026-05-10' });
    p1 = await postedPayment(
      co.admin,
      paymentBody(co.supplierB, {
        documentDate: '2026-05-20',
        amount: '1170',
        tdsAmount: '10',
        referenceNo: 'UTR-1',
        allocations: [{ purchaseBillId: bill1.id, amount: '1180' }],
      }),
    );
    bill2 = await seedBill(tdb.db, co, {
      supplierId: co.supplierB,
      documentDate: '2026-06-05',
      grandTotal: '2360.00',
      taxableTotal: '2000.00',
      cgstTotal: '180.00',
      sgstTotal: '180.00',
    });
    p2 = await postedPayment(
      co.admin,
      paymentBody(co.supplierB, {
        documentDate: '2026-06-10',
        amount: '3000',
        allocations: [{ targetType: 'OPENING', amount: '3000' }],
      }),
    );
    // Never in the ledger: a cancelled bill, a draft bill, a draft payment, a cancelled payment.
    await seedBill(tdb.db, co, {
      supplierId: co.supplierB,
      documentDate: '2026-06-07',
      status: 'CANCELLED',
    });
    await seedBill(tdb.db, co, {
      supplierId: co.supplierB,
      documentDate: '2026-06-07',
      status: 'DRAFT',
    });
    await createPayment(co.admin, paymentBody(co.supplierB, { documentDate: '2026-06-08' }));
    const cancelled = await postedPayment(
      co.admin,
      paymentBody(co.supplierB, { documentDate: '2026-06-09', amount: '99' }),
    );
    await co.admin.browser.post(`/api/accounts/payments/${cancelled.id}/cancel`);
    // Another supplier's bill never shows either.
    await seedBill(tdb.db, co, { supplierId: co.supplierA, documentDate: '2026-06-06' });
  }, DB_HOOK_TIMEOUT_MS);

  afterAll(async () => {
    await app.close();
    await tdb.release();
  });

  async function ledger(query: string) {
    const response = await co.admin.browser.get(`${LEDGER}?partyId=${co.supplierB}&${query}`);
    expect(response.statusCode, response.body).toBe(200);
    return partyLedgerResponseSchema.parse(response.json());
  }

  it('lists opening, bills (credit) and payments incl. TDS (debit) with the running balance', async () => {
    const answer = await ledger('');
    expect(answer).toMatchObject({
      party: { id: co.supplierB, code: 'SUP-B', type: 'SUPPLIER' },
      nature: 'PAYABLE',
      openingBalance: '0.00',
      totalDebit: '4180.00',
      totalCredit: '8540.00',
      closingBalance: '4360.00',
      total: 5,
    });
    expect(
      answer.items.map((row) => [
        row.date,
        row.entryType,
        row.number,
        row.debit,
        row.credit,
        row.tds,
        row.balance,
      ]),
    ).toEqual([
      ['2026-04-01', 'OPENING', null, '0.00', '5000.00', '0.00', '5000.00'],
      ['2026-05-10', 'PURCHASE_BILL', bill1.number, '0.00', '1180.00', '0.00', '6180.00'],
      ['2026-05-20', 'PAYMENT', p1.number, '1180.00', '0.00', '10.00', '5000.00'],
      ['2026-06-05', 'PURCHASE_BILL', bill2.number, '0.00', '2360.00', '0.00', '7360.00'],
      ['2026-06-10', 'PAYMENT', p2.number, '3000.00', '0.00', '0.00', '4360.00'],
    ]);
    expect(answer.items[2]?.reference).toBe('UTR-1');
    expect(answer.items[2]?.documentId).toBe(p1.id);
  });

  it('starts a date range from the balance before it; totals cover the range', async () => {
    const answer = await ledger('dateFrom=2026-06-01&dateTo=2026-06-30');
    expect(answer).toMatchObject({
      openingBalance: '5000.00',
      totalDebit: '3000.00',
      totalCredit: '2360.00',
      closingBalance: '4360.00',
      total: 2,
    });
    expect(answer.items.map((row) => row.balance)).toEqual(['7360.00', '4360.00']);
    const before = await ledger('dateTo=2026-05-15');
    expect(before.closingBalance).toBe('6180.00');
  });

  it('pages and reverses without changing a row balance', async () => {
    const page2 = await ledger('pageSize=2&page=2');
    expect(page2.items.map((row) => row.balance)).toEqual(['5000.00', '7360.00']);
    expect(page2.closingBalance).toBe('4360.00');
    const desc = await ledger('dir=desc&pageSize=1');
    expect(desc.items.map((row) => [row.number, row.balance])).toEqual([[p2.number, '4360.00']]);
  });

  it('exports the range as Excel with the opening and closing lines (audited)', async () => {
    const response = await co.admin.browser.get(
      `${LEDGER}/export?partyId=${co.supplierB}&dateFrom=2026-06-01`,
    );
    expect(response.statusCode).toBe(200);
    expect(response.headers['content-type']).toMatch(/spreadsheetml\.sheet/);
    expect(response.headers['content-disposition']).toMatch(/ledger-SUP-B-.*\.xlsx/);
    const rows = await readXlsxRows(response.rawPayload);
    expect(rows[0]).toEqual([
      'Date',
      'Entry',
      'Number',
      'Reference',
      'Debit',
      'Credit',
      'TDS',
      'Balance',
    ]);
    // Balances are number cells: 5000.00 reads back as 5000.
    expect(rows[1]).toEqual(['2026-06-01', 'Balance before the range', '', '', '', '', '', '5000']);
    expect(rows.at(-1)).toEqual(['', 'Closing balance', '', '', '', '', '', '4360']);
    expect(rows).toHaveLength(5);
  });

  it('validates the filters: a party is required and must be of this company; dates in order', async () => {
    expect((await co.admin.browser.get(LEDGER)).statusCode).toBe(400);
    const unknown = await co.admin.browser.get(
      `${LEDGER}?partyId=00000000-0000-4000-8000-000000000009`,
    );
    expect(fieldsOf(unknown).map((f) => f.path)).toEqual(['partyId']);
    const order = await co.admin.browser.get(
      `${LEDGER}?partyId=${co.supplierB}&dateFrom=2026-06-02&dateTo=2026-06-01`,
    );
    expect(fieldsOf(order).map((f) => f.path)).toEqual(['dateTo']);
    const customers = await co.admin.browser.get(
      `${LEDGER}?partyId=${co.supplierB}&partyType=CUSTOMER`,
    );
    expect(customers.statusCode).toBe(400);
  });

  it('another company cannot read the supplier ledger; permissions per action', async () => {
    const other = await signUpAdmin(app, 'Other Ledger Co');
    const leak = await other.browser.get(`${LEDGER}?partyId=${co.supplierB}`);
    expect(fieldsOf(leak).map((f) => f.code)).toEqual(['reference_not_found']);

    await addRole(co.admin, 'Ledger viewer', ['accounts.ledger.view']);
    const viewer = await signInWithRole(app, co.admin, 'Ledger viewer');
    const staff = await signInWithRole(app, co.admin, 'Staff');
    expect((await staff.browser.get(`${LEDGER}?partyId=${co.supplierB}`)).statusCode).toBe(403);
    expect((await viewer.browser.get(`${LEDGER}?partyId=${co.supplierB}`)).statusCode).toBe(200);
    expect((await viewer.browser.get(`${LEDGER}/export?partyId=${co.supplierB}`)).statusCode).toBe(
      403,
    );
  });
});
