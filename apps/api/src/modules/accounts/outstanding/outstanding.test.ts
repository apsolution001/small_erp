/**
 * Outstanding (Payable tab): one row per open bill and the open part of the opening balance,
 * ageing by due date as of a date (Not due / 1–30 / 31–60 / 61–90 / 90+), party totals with the
 * money on account, sorting, the party filter, Excel export, isolation and permissions.
 */
import { outstandingResponseSchema } from '@erp/shared';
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
import {
  signInWithRole,
  signUpAdmin,
  type SignedInUser,
} from '../../settings/users/test-support.js';
import { addAccountsSupplier, paymentBody, postedPayment, seedBill } from '../test-support.js';

const OUTSTANDING = '/api/accounts/outstanding';
const AS_OF = '2026-12-10';

describe.skipIf(testDatabaseUrl() === null)('outstanding payable (needs the test database)', () => {
  let tdb: TestDatabase;
  let app: FastifyInstance;
  let admin: SignedInUser;
  let x: string;
  let y: string;
  const numbers: Record<string, string | null> = {};

  beforeAll(async () => {
    tdb = await acquireTestDatabase();
    app = await buildTestApp({ deps: { db: tdb.handle } });
    admin = await signUpAdmin(app, 'Outstanding Co');
    const co = { companyId: admin.session.company.id, userId: admin.session.user.id };
    x = await addAccountsSupplier(admin, 'SUP-X', {
      openingBalance: '5000',
      openingBalanceDate: '2026-04-01',
    });
    y = await addAccountsSupplier(admin, 'SUP-Y');
    const bill = async (key: string, documentDate: string, dueDate: string | null) => {
      const seeded = await seedBill(tdb.db, co, { supplierId: x, documentDate, dueDate });
      numbers[key] = seeded.number;
      return seeded.id;
    };
    await bill('a', '2026-12-01', '2026-12-31'); // not due
    await bill('b', '2026-11-01', null); // due on its date: 39 days
    const c = await bill('c', '2026-11-20', '2026-11-25'); // 15 days, part paid
    await bill('d', '2026-09-01', '2026-09-15'); // 86 days
    const e = await bill('e', '2026-08-01', '2026-08-31'); // fully paid: not listed
    await postedPayment(
      admin,
      paymentBody(x, {
        documentDate: '2026-12-01',
        amount: '4360',
        allocations: [
          { targetType: 'OPENING', amount: '3000' },
          { purchaseBillId: c, amount: '180' },
          { purchaseBillId: e, amount: '1180' },
        ],
      }),
    );
    // 20.00 left on account with X; 250.00 with Y, which has nothing open.
    await postedPayment(admin, paymentBody(x, { documentDate: '2026-12-02', amount: '20' }));
    await postedPayment(admin, paymentBody(y, { amount: '250' }));
  }, DB_HOOK_TIMEOUT_MS);

  afterAll(async () => {
    await app.close();
    await tdb.release();
  });

  async function outstanding(query = '') {
    // A repeated query key is rejected, so the default date is added only when none is given.
    const params = new URLSearchParams(query);
    if (!params.has('asOf')) params.set('asOf', AS_OF);
    const response = await admin.browser.get(`${OUTSTANDING}?${params.toString()}`);
    expect(response.statusCode, response.body).toBe(200);
    return outstandingResponseSchema.parse(response.json());
  }

  it('lists every open item with balance, days overdue and ageing bucket', async () => {
    const answer = await outstanding();
    expect(answer).toMatchObject({ partyType: 'SUPPLIER', asOf: AS_OF, total: 5 });
    expect(
      answer.items.map((row) => [
        row.entryType,
        row.number,
        row.dueDate,
        row.total,
        row.paid,
        row.balance,
        row.daysOverdue,
        row.bucket,
      ]),
    ).toEqual([
      ['OPENING', null, '2026-04-01', '5000.00', '3000.00', '2000.00', 253, 'D90_PLUS'],
      ['PURCHASE_BILL', numbers.d, '2026-09-15', '1180.00', '0.00', '1180.00', 86, 'D61_90'],
      ['PURCHASE_BILL', numbers.b, '2026-11-01', '1180.00', '0.00', '1180.00', 39, 'D31_60'],
      ['PURCHASE_BILL', numbers.c, '2026-11-25', '1180.00', '180.00', '1000.00', 15, 'D1_30'],
      ['PURCHASE_BILL', numbers.a, '2026-12-31', '1180.00', '0.00', '1180.00', 0, 'NOT_DUE'],
    ]);
    expect(answer.items[0]?.party).toMatchObject({ id: x, code: 'SUP-X' });
  });

  it('totals per party and overall, with the money on account and the net', async () => {
    const answer = await outstanding();
    expect(answer.parties).toEqual([
      {
        party: expect.objectContaining({ id: x }) as unknown,
        balance: '6540.00',
        buckets: {
          NOT_DUE: '1180.00',
          D1_30: '1000.00',
          D31_60: '1180.00',
          D61_90: '1180.00',
          D90_PLUS: '2000.00',
        },
        onAccount: '20.00',
        net: '6520.00',
      },
      {
        party: expect.objectContaining({ id: y }) as unknown,
        balance: '0.00',
        buckets: {
          NOT_DUE: '0.00',
          D1_30: '0.00',
          D31_60: '0.00',
          D61_90: '0.00',
          D90_PLUS: '0.00',
        },
        onAccount: '250.00',
        net: '-250.00',
      },
    ]);
    expect(answer.totals).toMatchObject({
      balance: '6540.00',
      onAccount: '270.00',
      net: '6270.00',
    });
  });

  it('ages from another date, sorts, pages and filters by party', async () => {
    const earlier = await outstanding('asOf=2026-11-30');
    expect(earlier.asOf).toBe('2026-11-30');
    const byDays = await outstanding('sort=daysOverdue&dir=desc&pageSize=2');
    expect(byDays.items.map((row) => row.daysOverdue)).toEqual([253, 86]);
    expect(byDays.total).toBe(5);
    const onlyY = await outstanding(`partyId=${y}`);
    expect(onlyY.items).toEqual([]);
    expect(onlyY.parties.map((party) => party.onAccount)).toEqual(['250.00']);
    const unknown = await admin.browser.get(
      `${OUTSTANDING}?partyId=00000000-0000-4000-8000-000000000009`,
    );
    expect(fieldsOf(unknown).map((f) => f.path)).toEqual(['partyId']);
  });

  it('as of a past date: later bills are left out, later payments and advances not counted', async () => {
    const answer = await outstanding('asOf=2026-11-30');
    // Bill a (dated 2026-12-01) did not exist yet; the payments of 2026-12-01 / 12-02 / 12-10
    // were not made yet, so the opening balance, c and e are fully open and nothing is on account.
    expect(answer.items.map((row) => [row.entryType, row.number, row.paid, row.balance])).toEqual([
      ['OPENING', null, '0.00', '5000.00'],
      ['PURCHASE_BILL', numbers.e, '0.00', '1180.00'],
      ['PURCHASE_BILL', numbers.d, '0.00', '1180.00'],
      ['PURCHASE_BILL', numbers.b, '0.00', '1180.00'],
      ['PURCHASE_BILL', numbers.c, '0.00', '1180.00'],
    ]);
    expect(answer.items.some((row) => row.number === numbers.a)).toBe(false);
    expect(answer.parties).toEqual([
      expect.objectContaining({ balance: '9720.00', onAccount: '0.00', net: '9720.00' }),
    ]);
    expect(answer.totals).toMatchObject({ balance: '9720.00', onAccount: '0.00' });
  });

  it('defaults the ageing date to today in India', async () => {
    const response = await admin.browser.get(OUTSTANDING);
    const today = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Kolkata' }).format(new Date());
    expect(outstandingResponseSchema.parse(response.json()).asOf).toBe(today);
  });

  it('exports every open item and the party totals as Excel', async () => {
    const response = await admin.browser.get(`${OUTSTANDING}/export?asOf=${AS_OF}`);
    expect(response.statusCode).toBe(200);
    expect(response.headers['content-type']).toMatch(/spreadsheetml\.sheet/);
    expect(response.headers['content-disposition']).toMatch(/outstanding-payable-.*\.xlsx/);
    const rows = await readXlsxRows(response.rawPayload);
    expect(rows[0]).toEqual([
      'Party code',
      'Party',
      'Entry',
      'Number',
      'Reference',
      'Date',
      'Due date',
      'Total',
      'Paid',
      'Balance',
      'Days overdue',
      'Ageing',
      'On account',
      'Net',
    ]);
    expect(rows).toHaveLength(1 + 5 + 2);
    expect(rows[1]?.[2]).toBe('Opening balance');
    const last = rows.at(-1) ?? [];
    expect(last[2]).toBe('Party total');
    // On account and net are number cells: 250.00 / -250.00 read back as 250 / -250.
    expect([last[9], last[12], last[13]]).toEqual(['0', '250', '-250']);
  });

  it('another company sees none of it; permissions per action', async () => {
    const other = await signUpAdmin(app, 'Other Outstanding Co');
    const theirs = outstandingResponseSchema.parse((await other.browser.get(OUTSTANDING)).json());
    expect(theirs.total).toBe(0);
    expect(theirs.parties).toEqual([]);
    const leak = await other.browser.get(`${OUTSTANDING}?partyId=${x}`);
    expect(fieldsOf(leak).map((f) => f.code)).toEqual(['reference_not_found']);

    await addRole(admin, 'Outstanding viewer', ['accounts.outstanding.view']);
    const viewer = await signInWithRole(app, admin, 'Outstanding viewer');
    const staff = await signInWithRole(app, admin, 'Staff');
    expect((await staff.browser.get(OUTSTANDING)).statusCode).toBe(403);
    expect((await viewer.browser.get(OUTSTANDING)).statusCode).toBe(200);
    expect((await viewer.browser.get(`${OUTSTANDING}/export`)).statusCode).toBe(403);
  });
});
