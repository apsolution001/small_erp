/**
 * The customer side of the Party Ledger and Outstanding reports (`partyType=CUSTOMER`): the opening
 * balance and posted invoices are debits, posted receipts incl. TDS are credits, balances are
 * RECEIVABLE; outstanding lists open invoices and the open part of the opening balance with ageing
 * and the money on account; drafts and cancelled documents never count; a supplier id is not a
 * customer; another company's customer is refused.
 */
import { outstandingResponseSchema, partyLedgerResponseSchema } from '@erp/shared';
import type { FastifyInstance } from 'fastify';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  acquireTestDatabase,
  DB_HOOK_TIMEOUT_MS,
  testDatabaseUrl,
  type TestDatabase,
} from '../../db/testing/test-database.js';
import { readXlsxRows } from '../../core/export/test-support.js';
import { buildTestApp } from '../../core/testing.js';
import { fieldsOf } from '../crm/lead/test-support.js';
import { signUpAdmin } from '../settings/users/test-support.js';
import {
  createReceipt,
  postedReceipt,
  receiptBody,
  RECEIPTS,
  seedInvoice,
  setUpReceivablesCompany,
  type ReceivablesCompany,
} from './receivables-test-support.js';
import { addAccountsSupplier } from './test-support.js';

describe.skipIf(testDatabaseUrl() === null)('receivable reports (needs the test database)', () => {
  let tdb: TestDatabase;
  let app: FastifyInstance;
  let co: ReceivablesCompany;
  let inv1: { id: string; number: string | null };
  let inv2: { id: string; number: string | null };
  let r1: { id: string; number: string | null };

  beforeAll(async () => {
    tdb = await acquireTestDatabase();
    app = await buildTestApp({ deps: { db: tdb.handle } });
    co = await setUpReceivablesCompany(app, tdb.db, 'Receivables Co');
    // Customer B: opening balance 5000.00 on 2026-04-01.
    inv1 = await seedInvoice(tdb.db, co, {
      customerId: co.customerB,
      documentDate: '2026-05-10',
      dueDate: '2026-05-25',
    });
    r1 = await postedReceipt(
      co.admin,
      receiptBody(co.customerB, {
        documentDate: '2026-05-20',
        amount: '1170',
        tdsAmount: '10',
        referenceNo: 'UTR-1',
        allocations: [
          { salesInvoiceId: inv1.id, amount: '1000' },
          { targetType: 'OPENING', amount: '180' },
        ],
      }),
    );
    inv2 = await seedInvoice(tdb.db, co, {
      customerId: co.customerB,
      documentDate: '2026-11-20',
      dueDate: '2026-12-20',
      grandTotal: '2360.00',
    });
    // An advance on account: 300.00.
    await postedReceipt(
      co.admin,
      receiptBody(co.customerB, { documentDate: '2026-11-25', amount: '300' }),
    );
    // Never counted: a cancelled / draft invoice, a draft receipt, a cancelled receipt.
    await seedInvoice(tdb.db, co, {
      customerId: co.customerB,
      documentDate: '2026-06-07',
      status: 'CANCELLED',
    });
    await seedInvoice(tdb.db, co, {
      customerId: co.customerB,
      documentDate: '2026-06-07',
      status: 'DRAFT',
    });
    await createReceipt(co.admin, receiptBody(co.customerB, { documentDate: '2026-06-08' }));
    const cancelled = await postedReceipt(
      co.admin,
      receiptBody(co.customerB, { documentDate: '2026-06-09', amount: '99' }),
    );
    await co.admin.browser.post(`${RECEIPTS}/${cancelled.id}/cancel`);
  }, DB_HOOK_TIMEOUT_MS);

  afterAll(async () => {
    await app.close();
    await tdb.release();
  });

  it('customer ledger: opening and invoices are debits, receipts incl. TDS are credits', async () => {
    const response = await co.admin.browser.get(
      `/api/accounts/ledger?partyType=CUSTOMER&partyId=${co.customerB}`,
    );
    expect(response.statusCode, response.body).toBe(200);
    const answer = partyLedgerResponseSchema.parse(response.json());
    expect(answer).toMatchObject({
      party: { id: co.customerB, code: 'CUS-B', type: 'CUSTOMER' },
      nature: 'RECEIVABLE',
      totalDebit: '8540.00',
      totalCredit: '1480.00',
      closingBalance: '7060.00',
    });
    expect(
      answer.items.map((row) => [
        row.entryType,
        row.number,
        row.debit,
        row.credit,
        row.tds,
        row.balance,
      ]),
    ).toEqual([
      ['OPENING', null, '5000.00', '0.00', '0.00', '5000.00'],
      ['SALES_INVOICE', inv1.number, '1180.00', '0.00', '0.00', '6180.00'],
      ['RECEIPT', r1.number, '0.00', '1180.00', '10.00', '5000.00'],
      ['SALES_INVOICE', inv2.number, '2360.00', '0.00', '0.00', '7360.00'],
      ['RECEIPT', expect.any(String), '0.00', '300.00', '0.00', '7060.00'],
    ]);
    // A dated range starts from the balance before it.
    const ranged = partyLedgerResponseSchema.parse(
      (
        await co.admin.browser.get(
          `/api/accounts/ledger?partyType=CUSTOMER&partyId=${co.customerB}&dateFrom=2026-06-01`,
        )
      ).json(),
    );
    expect(ranged).toMatchObject({ openingBalance: '5000.00', closingBalance: '7060.00' });
  });

  it('a supplier id is not a customer, and another company cannot read the customer', async () => {
    const supplier = await addAccountsSupplier(co.admin, 'SUP-NOT-CUS');
    const wrongType = await co.admin.browser.get(
      `/api/accounts/ledger?partyType=CUSTOMER&partyId=${supplier}`,
    );
    expect(fieldsOf(wrongType).map((f) => [f.path, f.code])).toEqual([
      ['partyId', 'reference_not_found'],
    ]);
    const other = await signUpAdmin(app, 'Receivables other');
    for (const url of [
      `/api/accounts/ledger?partyType=CUSTOMER&partyId=${co.customerB}`,
      `/api/accounts/outstanding?partyType=CUSTOMER&partyId=${co.customerB}`,
    ]) {
      expect(fieldsOf(await other.browser.get(url)).map((f) => f.path)).toEqual(['partyId']);
    }
    const theirs = outstandingResponseSchema.parse(
      (await other.browser.get('/api/accounts/outstanding?partyType=CUSTOMER')).json(),
    );
    expect(theirs.total).toBe(0);
    expect(theirs.parties).toEqual([]);
  });

  it('outstanding receivable: open invoices and opening balance, aged, with on-account money', async () => {
    const response = await co.admin.browser.get(
      '/api/accounts/outstanding?partyType=CUSTOMER&asOf=2026-12-10',
    );
    expect(response.statusCode, response.body).toBe(200);
    const answer = outstandingResponseSchema.parse(response.json());
    expect(answer).toMatchObject({ partyType: 'CUSTOMER', asOf: '2026-12-10', total: 3 });
    expect(
      answer.items.map((row) => [row.entryType, row.number, row.paid, row.balance, row.bucket]),
    ).toEqual([
      ['OPENING', null, '180.00', '4820.00', 'D90_PLUS'],
      ['SALES_INVOICE', inv1.number, '1000.00', '180.00', 'D90_PLUS'],
      ['SALES_INVOICE', inv2.number, '0.00', '2360.00', 'NOT_DUE'],
    ]);
    expect(answer.parties).toEqual([
      expect.objectContaining({
        party: expect.objectContaining({ id: co.customerB }) as unknown,
        balance: '7360.00',
        onAccount: '300.00',
        net: '7060.00',
      }),
    ]);
    const exported = await co.admin.browser.get(
      '/api/accounts/outstanding/export?partyType=CUSTOMER&asOf=2026-12-10',
    );
    expect(exported.statusCode).toBe(200);
    expect(exported.headers['content-type']).toMatch(/spreadsheetml\.sheet/);
    expect(exported.headers['content-disposition']).toMatch(
      /outstanding-receivable-as-of-2026-12-10-.*\.xlsx/,
    );
    expect(await readXlsxRows(exported.rawPayload)).toHaveLength(1 + 3 + 1);
  });

  it('outstanding receivable as of a past date: later invoices out, later receipts not counted', async () => {
    const answer = outstandingResponseSchema.parse(
      (
        await co.admin.browser.get('/api/accounts/outstanding?partyType=CUSTOMER&asOf=2026-05-15')
      ).json(),
    );
    // inv2 (2026-11-20) did not exist yet; receipt r1 (2026-05-20) and the advance were later.
    expect(answer.items.map((row) => [row.entryType, row.number, row.paid, row.balance])).toEqual([
      ['OPENING', null, '0.00', '5000.00'],
      ['SALES_INVOICE', inv1.number, '0.00', '1180.00'],
    ]);
    expect(answer.totals).toMatchObject({ balance: '6180.00', onAccount: '0.00' });
  });
});
