/**
 * Receipts: drafts (totals, allocation rules), post (RCP numbering, invoices' paid amounts and
 * payment status), cancel (paid amounts back), the sales-invoice cancel block, the customer
 * opening-balance guard, open items, list / export, company isolation and permissions per action.
 * Concurrency: `receipt-posting.test.ts`.
 */
import {
  receiptListResponseSchema,
  receivableOpenItemsSchema,
  salesInvoiceSchema,
} from '@erp/shared';
import { and, eq } from 'drizzle-orm';
import type { FastifyInstance } from 'fastify';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { auditLog } from '../../../db/schema/index.js';
import {
  acquireTestDatabase,
  DB_HOOK_TIMEOUT_MS,
  testDatabaseUrl,
  type TestDatabase,
} from '../../../db/testing/test-database.js';
import { readXlsxRows } from '../../../core/export/test-support.js';
import { buildTestApp } from '../../../core/testing.js';
import { addRole, errorOf, fieldsOf } from '../../crm/lead/test-support.js';
import {
  signInWithRole,
  signUpAdmin,
  type SignedInUser,
} from '../../settings/users/test-support.js';
import {
  addAccountsCustomer,
  createReceipt,
  customerBody,
  invoicePaidOf,
  postedReceipt,
  postReceipt,
  receiptBody,
  RECEIPTS,
  seedInvoice,
  setUpReceivablesCompany,
  type ReceivablesCompany,
} from '../receivables-test-support.js';

describe.skipIf(testDatabaseUrl() === null)('receipts (needs the test database)', () => {
  let tdb: TestDatabase;
  let app: FastifyInstance;
  let co: ReceivablesCompany;
  let admin: SignedInUser;

  beforeAll(async () => {
    tdb = await acquireTestDatabase();
    app = await buildTestApp({ deps: { db: tdb.handle } });
    co = await setUpReceivablesCompany(app, tdb.db, 'Receipts Co');
    admin = co.admin;
  }, DB_HOOK_TIMEOUT_MS);

  afterAll(async () => {
    await app.close();
    await tdb.release();
  });

  function patch(as: SignedInUser, id: string, body: object) {
    return as.browser.request({ method: 'PATCH', url: `${RECEIPTS}/${id}`, payload: body });
  }

  type InvoiceExtra = Omit<Parameters<typeof seedInvoice>[2], 'customerId' | 'documentDate'>;

  function invoice(customerId: string, documentDate: string, extra: InvoiceExtra = {}) {
    return seedInvoice(tdb.db, co, { customerId, documentDate, ...extra });
  }

  function audits(action: string, entityId: string) {
    return tdb.db
      .select()
      .from(auditLog)
      .where(and(eq(auditLog.action, action), eq(auditLog.entityId, entityId)));
  }

  async function invoiceAnswer(id: string) {
    return salesInvoiceSchema.parse((await admin.browser.get(`/api/sales/invoices/${id}`)).json());
  }

  describe('drafts', () => {
    it('creates a draft with server-computed allocated and on-account totals (audited)', async () => {
      const i1 = await invoice(co.customerA, '2026-11-01');
      const i2 = await invoice(co.customerA, '2026-11-02');
      const draft = await createReceipt(
        admin,
        receiptBody(co.customerA, {
          mode: 'CHEQUE',
          referenceNo: ' CHQ-0042 ',
          referenceDate: '2026-12-09',
          amount: '1500',
          tdsAmount: '20',
          allocations: [
            { salesInvoiceId: i1.id, amount: '1180' },
            { salesInvoiceId: i2.id, amount: '300.5' },
          ],
          // Ignored: the company comes from the session.
          ...({ companyId: '00000000-0000-4000-8000-000000000001' } as object),
        }),
      );
      expect(draft).toMatchObject({
        status: 'DRAFT',
        number: null,
        mode: 'CHEQUE',
        referenceNo: 'CHQ-0042',
        amount: '1500.00',
        tdsAmount: '20.00',
        allocatedTotal: '1480.50',
        onAccountAmount: '39.50',
        customer: { id: co.customerA, code: 'CUS-A' },
      });
      expect(draft.allocations.map((line) => [line.invoice?.number, line.amount])).toEqual([
        [i1.number, '1180.00'],
        [i2.number, '300.50'],
      ]);
      expect(await invoicePaidOf(tdb.db, co.companyId, i1.id)).toBe('0.00');
      expect(await audits('accounts.receipt.create', draft.id)).toHaveLength(1);
    });

    it('keeps an unallocated receipt entirely on account (an advance)', async () => {
      const draft = await createReceipt(admin, receiptBody(co.customerA, { amount: '250' }));
      expect(draft).toMatchObject({ allocatedTotal: '0.00', onAccountAmount: '250.00' });
    });

    it('validates the body on the server (amount, mode, reference, lines)', async () => {
      const response = await admin.browser.post(RECEIPTS, {
        customerId: co.customerA,
        documentDate: '2026-12-10',
        mode: 'CARD',
        amount: '0',
        tdsAmount: '-1',
        referenceNo: 'x'.repeat(61),
        allocations: [{ targetType: 'INVOICE', amount: '10' }],
      });
      expect(response.statusCode).toBe(400);
      expect(fieldsOf(response).map((f) => f.path)).toEqual(
        expect.arrayContaining([
          'mode',
          'amount',
          'tdsAmount',
          'referenceNo',
          'allocations.0.salesInvoiceId',
        ]),
      );
    });

    it('refuses invoices of another customer, drafts, cancelled, later invoices and repeats', async () => {
      const other = await invoice(co.customerB, '2026-11-01');
      const draftInv = await invoice(co.customerA, '2026-11-01', { status: 'DRAFT' });
      const cancelled = await invoice(co.customerA, '2026-11-01', { status: 'CANCELLED' });
      const later = await invoice(co.customerA, '2026-12-11');
      const fine = await invoice(co.customerA, '2026-11-01');
      const response = await admin.browser.post(
        RECEIPTS,
        receiptBody(co.customerA, {
          amount: '5000',
          allocations: [
            { salesInvoiceId: other.id, amount: '1' },
            { salesInvoiceId: draftInv.id, amount: '1' },
            { salesInvoiceId: cancelled.id, amount: '1' },
            { salesInvoiceId: later.id, amount: '1' },
            { salesInvoiceId: fine.id, amount: '1' },
            { salesInvoiceId: fine.id, amount: '1' },
            { salesInvoiceId: '00000000-0000-4000-8000-000000000009', amount: '1' },
          ],
        }),
      );
      expect(response.statusCode).toBe(400);
      expect(fieldsOf(response).map((f) => [f.path, f.code])).toEqual([
        ['allocations.5.salesInvoiceId', 'duplicate'],
        ['allocations.0.salesInvoiceId', 'customer_mismatch'],
        ['allocations.1.salesInvoiceId', 'not_posted'],
        ['allocations.2.salesInvoiceId', 'reference_cancelled'],
        ['allocations.3.salesInvoiceId', 'after_receipt_date'],
        ['allocations.6.salesInvoiceId', 'reference_not_found'],
      ]);
    });

    it('blocks over-allocation: a line above the invoice balance, lines above amount + TDS', async () => {
      const inv = await invoice(co.customerA, '2026-11-01');
      const above = await admin.browser.post(
        RECEIPTS,
        receiptBody(co.customerA, {
          amount: '5000',
          allocations: [{ salesInvoiceId: inv.id, amount: '1180.01' }],
        }),
      );
      expect(fieldsOf(above)).toEqual([
        expect.objectContaining({
          path: 'allocations.0.amount',
          code: 'exceeds_balance',
          message: `Only 1180.00 is left to receive on invoice ${inv.number ?? ''}.`,
        }),
      ]);
      const tooMuch = await admin.browser.post(
        RECEIPTS,
        receiptBody(co.customerA, {
          amount: '1000',
          tdsAmount: '10',
          allocations: [{ salesInvoiceId: inv.id, amount: '1010.01' }],
        }),
      );
      expect(fieldsOf(tooMuch)).toEqual([
        expect.objectContaining({ path: 'allocations', code: 'exceeds_receipt' }),
      ]);
      const exact = await createReceipt(
        admin,
        receiptBody(co.customerA, {
          amount: '1000',
          tdsAmount: '10',
          allocations: [{ salesInvoiceId: inv.id, amount: '1010' }],
        }),
      );
      expect(exact.onAccountAmount).toBe('0.00');
    });

    it('settles the opening balance (dated on or before the receipt, not beyond what is left)', async () => {
      const ok = await createReceipt(
        admin,
        receiptBody(co.customerB, {
          amount: '5000',
          allocations: [{ targetType: 'OPENING', amount: '5000' }],
        }),
      );
      expect(ok.allocations).toEqual([
        expect.objectContaining({ targetType: 'OPENING', invoice: null, amount: '5000.00' }),
      ]);
      const refused = await admin.browser.post(
        RECEIPTS,
        receiptBody(co.customerB, {
          documentDate: '2026-03-31',
          amount: '6000',
          allocations: [
            { targetType: 'OPENING', amount: '1' },
            { targetType: 'OPENING', amount: '1' },
          ],
        }),
      );
      expect(fieldsOf(refused).map((f) => [f.path, f.code])).toEqual([
        ['allocations.1.targetType', 'duplicate'],
        ['allocations.0.targetType', 'after_receipt_date'],
      ]);
      const above = await admin.browser.post(
        RECEIPTS,
        receiptBody(co.customerB, {
          amount: '6000',
          allocations: [{ targetType: 'OPENING', amount: '5000.01' }],
        }),
      );
      expect(fieldsOf(above).map((f) => f.code)).toEqual(['exceeds_balance']);
      const none = await admin.browser.post(
        RECEIPTS,
        receiptBody(co.customerA, { allocations: [{ targetType: 'OPENING', amount: '1' }] }),
      );
      expect(fieldsOf(none).map((f) => f.code)).toEqual(['no_opening_balance']);
    });

    it('edits a draft (full input, audited); a no-op edit writes nothing; deletes a draft', async () => {
      const inv = await invoice(co.customerA, '2026-11-01');
      const draft = await createReceipt(admin, receiptBody(co.customerA, { amount: '100' }));
      const body = receiptBody(co.customerA, {
        amount: '200',
        allocations: [{ salesInvoiceId: inv.id, amount: '150' }],
      });
      const edited = await patch(admin, draft.id, body);
      expect(edited.statusCode, edited.body).toBe(200);
      expect(edited.json()).toMatchObject({ amount: '200.00', allocatedTotal: '150.00' });
      expect((await patch(admin, draft.id, body)).statusCode).toBe(200);
      expect(await audits('accounts.receipt.update', draft.id)).toHaveLength(1);
      const removed = await admin.browser.request({
        method: 'DELETE',
        url: `${RECEIPTS}/${draft.id}`,
      });
      expect(removed.statusCode).toBe(204);
      expect((await admin.browser.get(`${RECEIPTS}/${draft.id}`)).statusCode).toBe(404);
    });

    it('refuses an inactive customer for a new receipt', async () => {
      const off = await addAccountsCustomer(admin, 'CUS-OFF');
      await admin.browser.post(`/api/masters/customers/${off}/deactivate`);
      const response = await admin.browser.post(RECEIPTS, receiptBody(off));
      expect(fieldsOf(response)).toEqual([
        expect.objectContaining({ path: 'customerId', code: 'reference_inactive' }),
      ]);
    });
  });

  describe('post and cancel', () => {
    it('posts with RCP-MMYY-NNNN from the receipt date and shows paid / balance on the invoice', async () => {
      const inv = await invoice(co.customerA, '2026-10-05', {
        grandTotal: '2360.00',
        taxableTotal: '2000.00',
      });
      expect(await invoiceAnswer(inv.id)).toMatchObject({
        paidAmount: '0.00',
        balance: '2360.00',
        paymentStatus: 'UNPAID',
      });
      const first = await postedReceipt(
        admin,
        receiptBody(co.customerA, {
          documentDate: '2026-10-20',
          amount: '1000',
          tdsAmount: '10',
          allocations: [{ salesInvoiceId: inv.id, amount: '1010' }],
        }),
      );
      expect(first).toMatchObject({ status: 'POSTED', number: 'RCP-1026-0000' });
      expect(await invoiceAnswer(inv.id)).toMatchObject({
        paidAmount: '1010.00',
        balance: '1350.00',
        paymentStatus: 'PARTLY_PAID',
      });
      const second = await postedReceipt(
        admin,
        receiptBody(co.customerA, {
          documentDate: '2026-10-25',
          amount: '1350',
          allocations: [{ salesInvoiceId: inv.id, amount: '1350' }],
        }),
      );
      expect(second.number).toBe('RCP-1026-0001');
      expect(await invoiceAnswer(inv.id)).toMatchObject({ balance: '0.00', paymentStatus: 'PAID' });
      expect(await audits('accounts.receipt.post', first.id)).toHaveLength(1);

      const cancelled = await admin.browser.post(`${RECEIPTS}/${first.id}/cancel`);
      expect(cancelled.statusCode).toBe(200);
      expect(cancelled.json()).toMatchObject({ status: 'CANCELLED', number: 'RCP-1026-0000' });
      expect(await invoicePaidOf(tdb.db, co.companyId, inv.id)).toBe('1350.00');
    });

    it('re-checks the lines at post time (the invoice was settled by another receipt meanwhile)', async () => {
      const inv = await invoice(co.customerA, '2026-11-01');
      const lines = [{ salesInvoiceId: inv.id, amount: '1180' }];
      const one = await createReceipt(
        admin,
        receiptBody(co.customerA, { amount: '1180', allocations: lines }),
      );
      const two = await createReceipt(
        admin,
        receiptBody(co.customerA, { amount: '1180', allocations: lines }),
      );
      await postReceipt(admin, one.id);
      const refused = await admin.browser.post(`${RECEIPTS}/${two.id}/post`);
      expect(refused.statusCode).toBe(400);
      expect(fieldsOf(refused)).toEqual([
        expect.objectContaining({ path: 'allocations.0.amount', code: 'exceeds_balance' }),
      ]);
      expect(await invoicePaidOf(tdb.db, co.companyId, inv.id)).toBe('1180.00');
      expect((await admin.browser.get(`${RECEIPTS}/${two.id}`)).json()).toMatchObject({
        status: 'DRAFT',
        number: null,
      });
    });

    it('a posted receipt cannot be edited, deleted or posted again; a draft cannot be cancelled', async () => {
      const posted = await postedReceipt(admin, receiptBody(co.customerA, { amount: '5' }));
      for (const response of [
        await patch(admin, posted.id, receiptBody(co.customerA)),
        await admin.browser.request({ method: 'DELETE', url: `${RECEIPTS}/${posted.id}` }),
        await admin.browser.post(`${RECEIPTS}/${posted.id}/post`),
      ]) {
        expect(response.statusCode).toBe(409);
        expect(errorOf(response).code).toBe('not_allowed');
      }
      const draft = await createReceipt(admin, receiptBody(co.customerA, { amount: '5' }));
      expect((await admin.browser.post(`${RECEIPTS}/${draft.id}/cancel`)).statusCode).toBe(409);
      expect((await admin.browser.post(`${RECEIPTS}/${posted.id}/cancel`)).statusCode).toBe(200);
      expect((await admin.browser.post(`${RECEIPTS}/${posted.id}/cancel`)).statusCode).toBe(409);
    });

    it('blocks cancelling a sales invoice while a draft or posted receipt settles it', async () => {
      const inv = await invoice(co.customerA, '2026-11-01');
      const draft = await createReceipt(
        admin,
        receiptBody(co.customerA, { allocations: [{ salesInvoiceId: inv.id, amount: '100' }] }),
      );
      const byDraft = await admin.browser.post(`/api/sales/invoices/${inv.id}/cancel`);
      expect(byDraft.statusCode).toBe(409);
      expect(errorOf(byDraft).message).toContain('a draft receipt');
      const posted = await postReceipt(admin, draft.id);
      const byPosted = await admin.browser.post(`/api/sales/invoices/${inv.id}/cancel`);
      expect(byPosted.statusCode).toBe(409);
      expect(errorOf(byPosted).message).toContain(posted.number ?? 'missing');
      expect((await admin.browser.post(`${RECEIPTS}/${posted.id}/cancel`)).statusCode).toBe(200);
      expect((await admin.browser.post(`/api/sales/invoices/${inv.id}/cancel`)).statusCode).toBe(
        200,
      );
    });

    it('guards the customer opening balance once posted receipts settled part of it', async () => {
      const customer = await addAccountsCustomer(admin, 'CUS-OPN', {
        openingBalance: '3000',
        openingBalanceDate: '2026-04-01',
      });
      await postedReceipt(
        admin,
        receiptBody(customer, {
          documentDate: '2026-05-10',
          amount: '1200',
          allocations: [{ targetType: 'OPENING', amount: '1200' }],
        }),
      );
      const edit = (openingBalance: string, openingBalanceDate: string) =>
        admin.browser.request({
          method: 'PATCH',
          url: `/api/masters/customers/${customer}`,
          payload: customerBody('CUS-OPN', { openingBalance, openingBalanceDate }),
        });
      const below = await edit('1199.99', '2026-04-01');
      expect(fieldsOf(below).map((f) => f.code)).toEqual(['below_settled']);
      const later = await edit('3000', '2026-05-11');
      expect(fieldsOf(later).map((f) => f.code)).toEqual(['after_receipt']);
      expect((await edit('1200', '2026-05-10')).statusCode).toBe(200);
    });
  });

  describe('open items, list and export', () => {
    it('lists the customer open invoices oldest due first, the opening balance and on-account money', async () => {
      const customer = await addAccountsCustomer(admin, 'CUS-OI', {
        openingBalance: '700',
        openingBalanceDate: '2026-04-01',
      });
      const late = await invoice(customer, '2026-09-01', { dueDate: '2026-12-31' });
      const early = await invoice(customer, '2026-09-10', { dueDate: '2026-09-20' });
      const noDue = await invoice(customer, '2026-09-15');
      const future = await invoice(customer, '2026-12-20');
      const paidOff = await invoice(customer, '2026-09-01');
      await postedReceipt(
        admin,
        receiptBody(customer, {
          documentDate: '2026-10-01',
          amount: '1500',
          allocations: [
            { salesInvoiceId: paidOff.id, amount: '1180' },
            { targetType: 'OPENING', amount: '200' },
          ],
        }),
      );
      const response = await admin.browser.get(
        `${RECEIPTS}/open-items?customerId=${customer}&asOf=2026-12-10`,
      );
      expect(response.statusCode, response.body).toBe(200);
      const answer = receivableOpenItemsSchema.parse(response.json());
      expect(answer.customer).toMatchObject({ code: 'CUS-OI' });
      expect(answer.onAccount).toBe('120.00');
      expect(
        answer.items.map((item) => [item.targetType, item.number, item.dueDate, item.balance]),
      ).toEqual([
        ['OPENING', null, '2026-04-01', '500.00'],
        ['INVOICE', noDue.number, '2026-09-15', '1180.00'],
        ['INVOICE', early.number, '2026-09-20', '1180.00'],
        ['INVOICE', late.number, '2026-12-31', '1180.00'],
      ]);
      expect(answer.items.find((item) => item.salesInvoiceId === future.id)).toBeUndefined();
      const other = await signUpAdmin(app, 'Receipt open items other');
      expect(
        (await other.browser.get(`${RECEIPTS}/open-items?customerId=${customer}`)).statusCode,
      ).toBe(404);
    });

    it('filters by status, customer, mode and dates; searches number, reference and customer; exports Excel', async () => {
      const customer = await addAccountsCustomer(admin, 'CUS-LST');
      const upi = await postedReceipt(
        admin,
        receiptBody(customer, {
          mode: 'UPI',
          referenceNo: 'UTR-ZETA-9',
          documentDate: '2026-08-03',
        }),
      );
      await createReceipt(
        admin,
        receiptBody(customer, { mode: 'BANK', documentDate: '2026-08-04' }),
      );
      const list = (query: string) =>
        admin.browser
          .get(`${RECEIPTS}?customerId=${customer}&${query}`)
          .then((r) => receiptListResponseSchema.parse(r.json()));
      expect((await list('')).total).toBe(2);
      expect((await list('status=POSTED')).items.map((p) => p.id)).toEqual([upi.id]);
      expect((await list('mode=BANK')).total).toBe(1);
      expect((await list('q=zeta-9')).items.map((p) => p.id)).toEqual([upi.id]);
      expect((await list('dateFrom=2026-08-04')).total).toBe(1);

      const exported = await admin.browser.get(`${RECEIPTS}/export?q=zeta-9`);
      expect(exported.statusCode).toBe(200);
      expect(exported.headers['content-type']).toMatch(/spreadsheetml\.sheet/);
      expect(exported.headers['content-disposition']).toMatch(/receipts-.*\.xlsx/);
      const rows = await readXlsxRows(exported.rawPayload);
      expect(rows[0]).toEqual([
        'Number',
        'Date',
        'Status',
        'Customer code',
        'Customer',
        'Mode',
        'Reference no',
        'Reference date',
        'Amount',
        'TDS',
        'Allocated',
        'On account',
        'Notes',
      ]);
      expect(rows).toHaveLength(2);
      expect(rows[1]?.[6]).toBe('UTR-ZETA-9');
    });
  });

  describe('isolation and permissions', () => {
    it('another company cannot see, change, post, cancel or delete the receipt, nor use its records', async () => {
      const inv = await invoice(co.customerA, '2026-11-01');
      const draft = await createReceipt(admin, receiptBody(co.customerA, { amount: '5' }));
      const posted = await postedReceipt(admin, receiptBody(co.customerA, { amount: '5' }));
      const other = await signUpAdmin(app, 'Other Receipts Co');
      for (const response of [
        await other.browser.get(`${RECEIPTS}/${draft.id}`),
        await patch(other, draft.id, receiptBody(co.customerA)),
        await other.browser.request({ method: 'DELETE', url: `${RECEIPTS}/${draft.id}` }),
        await other.browser.post(`${RECEIPTS}/${draft.id}/post`),
        await other.browser.post(`${RECEIPTS}/${posted.id}/cancel`),
      ]) {
        expect(response.statusCode).toBe(404);
      }
      expect(
        receiptListResponseSchema.parse((await other.browser.get(RECEIPTS)).json()).total,
      ).toBe(0);
      const refused = await other.browser.post(RECEIPTS, receiptBody(co.customerA));
      expect(fieldsOf(refused).map((f) => f.path)).toEqual(['customerId']);
      const own = await addAccountsCustomer(other, 'CUS-A');
      const crossInvoice = await other.browser.post(
        RECEIPTS,
        receiptBody(own, { allocations: [{ salesInvoiceId: inv.id, amount: '1' }] }),
      );
      expect(fieldsOf(crossInvoice).map((f) => f.code)).toEqual(['reference_not_found']);
      const mine = await postedReceipt(other, receiptBody(own, { documentDate: '2026-07-01' }));
      expect(mine.number).toBe('RCP-0726-0000');
    });

    it('checks the permission of every action', async () => {
      await addRole(admin, 'Receipt viewer', ['accounts.receipt.view']);
      await addRole(admin, 'Receipt clerk', [
        'accounts.receipt.view',
        'accounts.receipt.create',
        'accounts.receipt.edit',
      ]);
      await addRole(admin, 'Receipt poster', [
        'accounts.receipt.view',
        'accounts.receipt.post',
        'accounts.receipt.cancel',
        'accounts.receipt.export',
      ]);
      const viewer = await signInWithRole(app, admin, 'Receipt viewer');
      const clerk = await signInWithRole(app, admin, 'Receipt clerk');
      const poster = await signInWithRole(app, admin, 'Receipt poster');
      const staff = await signInWithRole(app, admin, 'Staff');
      const manager = await signInWithRole(app, admin, 'Manager');

      const draft = await createReceipt(admin, receiptBody(co.customerA, { amount: '5' }));
      expect((await staff.browser.get(RECEIPTS)).statusCode).toBe(403);
      expect(
        (await staff.browser.get(`${RECEIPTS}/open-items?customerId=${co.customerA}`)).statusCode,
      ).toBe(403);
      expect((await manager.browser.get(RECEIPTS)).statusCode).toBe(200);
      expect((await viewer.browser.get(RECEIPTS)).statusCode).toBe(200);
      expect((await viewer.browser.get(`${RECEIPTS}/${draft.id}`)).statusCode).toBe(200);
      for (const response of [
        await viewer.browser.post(RECEIPTS, receiptBody(co.customerA)),
        await patch(viewer, draft.id, receiptBody(co.customerA)),
        await viewer.browser.request({ method: 'DELETE', url: `${RECEIPTS}/${draft.id}` }),
        await viewer.browser.post(`${RECEIPTS}/${draft.id}/post`),
        await viewer.browser.get(`${RECEIPTS}/export`),
        await clerk.browser.post(`${RECEIPTS}/${draft.id}/post`),
        await clerk.browser.get(`${RECEIPTS}/export`),
        await poster.browser.post(RECEIPTS, receiptBody(co.customerA)),
      ]) {
        expect(response.statusCode).toBe(403);
      }
      const clerkDraft = await createReceipt(clerk, receiptBody(co.customerA, { amount: '5' }));
      expect((await patch(clerk, clerkDraft.id, receiptBody(co.customerA))).statusCode).toBe(200);
      const posted = await postReceipt(poster, draft.id);
      expect((await clerk.browser.post(`${RECEIPTS}/${posted.id}/cancel`)).statusCode).toBe(403);
      expect((await poster.browser.post(`${RECEIPTS}/${posted.id}/cancel`)).statusCode).toBe(200);
      expect((await poster.browser.get(`${RECEIPTS}/export`)).statusCode).toBe(200);
    }, 30_000);
  });
});
