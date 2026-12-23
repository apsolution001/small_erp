/**
 * Payments: drafts (totals, allocation rules), post (PAY numbering, bills' paid amounts, payment
 * status), cancel (paid amounts back), the purchase-bill cancel block, open items, list / export,
 * company isolation and permissions per action. Concurrency: `payment-posting.test.ts`.
 */
import { paymentListResponseSchema, payableOpenItemsSchema, purchaseBillSchema } from '@erp/shared';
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
  addAccountsSupplier,
  createPayment,
  paidOf,
  paymentBody,
  PAYMENTS,
  postedPayment,
  postPayment,
  seedBill,
  setUpAccountsCompany,
  type AccountsCompany,
} from '../test-support.js';

describe.skipIf(testDatabaseUrl() === null)('payments (needs the test database)', () => {
  let tdb: TestDatabase;
  let app: FastifyInstance;
  let co: AccountsCompany;
  let admin: SignedInUser;

  beforeAll(async () => {
    tdb = await acquireTestDatabase();
    app = await buildTestApp({ deps: { db: tdb.handle } });
    co = await setUpAccountsCompany(app, tdb.db, 'Payments Co');
    admin = co.admin;
  }, DB_HOOK_TIMEOUT_MS);

  afterAll(async () => {
    await app.close();
    await tdb.release();
  });

  function patch(as: SignedInUser, id: string, body: object) {
    return as.browser.request({ method: 'PATCH', url: `${PAYMENTS}/${id}`, payload: body });
  }

  type BillExtra = Omit<Parameters<typeof seedBill>[2], 'supplierId' | 'documentDate'>;

  function bill(supplierId: string, documentDate: string, extra: BillExtra = {}) {
    return seedBill(tdb.db, co, { supplierId, documentDate, ...extra });
  }

  function audits(action: string, entityId: string) {
    return tdb.db
      .select()
      .from(auditLog)
      .where(and(eq(auditLog.action, action), eq(auditLog.entityId, entityId)));
  }

  describe('drafts', () => {
    it('creates a draft with server-computed allocated and on-account totals (audited)', async () => {
      const b1 = await bill(co.supplierA, '2026-11-01');
      const b2 = await bill(co.supplierA, '2026-11-02');
      const draft = await createPayment(
        admin,
        paymentBody(co.supplierA, {
          mode: 'CHEQUE',
          referenceNo: ' CHQ-0042 ',
          referenceDate: '2026-12-09',
          amount: '1500',
          tdsAmount: '20',
          allocations: [
            { purchaseBillId: b1.id, amount: '1180' },
            { purchaseBillId: b2.id, amount: '300.5' },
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
        referenceDate: '2026-12-09',
        amount: '1500.00',
        tdsAmount: '20.00',
        allocatedTotal: '1480.50',
        onAccountAmount: '39.50',
        supplier: { id: co.supplierA, code: 'SUP-A' },
      });
      expect(draft.allocations.map((line) => [line.bill?.number, line.amount])).toEqual([
        [b1.number, '1180.00'],
        [b2.number, '300.50'],
      ]);
      // A draft settles nothing yet.
      expect(await paidOf(tdb.db, co.companyId, b1.id)).toBe('0.00');
      expect(await audits('accounts.payment.create', draft.id)).toHaveLength(1);
    });

    it('keeps an unallocated payment entirely on account (an advance)', async () => {
      const draft = await createPayment(admin, paymentBody(co.supplierA, { amount: '250' }));
      expect(draft).toMatchObject({ allocatedTotal: '0.00', onAccountAmount: '250.00' });
    });

    it('validates the body on the server (amount, mode, reference, lines)', async () => {
      const response = await admin.browser.post(PAYMENTS, {
        supplierId: co.supplierA,
        documentDate: '2026-12-10',
        mode: 'CARD',
        amount: '0',
        tdsAmount: '-1',
        referenceNo: 'x'.repeat(61),
        allocations: [{ targetType: 'BILL', amount: '10' }],
      });
      expect(response.statusCode).toBe(400);
      expect(fieldsOf(response).map((f) => f.path)).toEqual(
        expect.arrayContaining([
          'mode',
          'amount',
          'tdsAmount',
          'referenceNo',
          'allocations.0.purchaseBillId',
        ]),
      );
    });

    it('refuses bills of another supplier, drafts, cancelled bills, later bills and repeats', async () => {
      const other = await bill(co.supplierB, '2026-11-01');
      const draftBill = await bill(co.supplierA, '2026-11-01', { status: 'DRAFT' });
      const cancelled = await bill(co.supplierA, '2026-11-01', { status: 'CANCELLED' });
      const later = await bill(co.supplierA, '2026-12-11');
      const fine = await bill(co.supplierA, '2026-11-01');
      const response = await admin.browser.post(
        PAYMENTS,
        paymentBody(co.supplierA, {
          amount: '5000',
          allocations: [
            { purchaseBillId: other.id, amount: '1' },
            { purchaseBillId: draftBill.id, amount: '1' },
            { purchaseBillId: cancelled.id, amount: '1' },
            { purchaseBillId: later.id, amount: '1' },
            { purchaseBillId: fine.id, amount: '1' },
            { purchaseBillId: fine.id, amount: '1' },
            { purchaseBillId: '00000000-0000-4000-8000-000000000009', amount: '1' },
          ],
        }),
      );
      expect(response.statusCode).toBe(400);
      expect(fieldsOf(response).map((f) => [f.path, f.code])).toEqual([
        ['allocations.5.purchaseBillId', 'duplicate'],
        ['allocations.0.purchaseBillId', 'supplier_mismatch'],
        ['allocations.1.purchaseBillId', 'not_posted'],
        ['allocations.2.purchaseBillId', 'reference_cancelled'],
        ['allocations.3.purchaseBillId', 'after_payment_date'],
        ['allocations.6.purchaseBillId', 'reference_not_found'],
      ]);
    });

    it('blocks over-allocation: a line above the bill balance, lines above amount + TDS', async () => {
      const b = await bill(co.supplierA, '2026-11-01');
      const above = await admin.browser.post(
        PAYMENTS,
        paymentBody(co.supplierA, {
          amount: '5000',
          allocations: [{ purchaseBillId: b.id, amount: '1180.01' }],
        }),
      );
      expect(fieldsOf(above)).toEqual([
        expect.objectContaining({
          path: 'allocations.0.amount',
          code: 'exceeds_balance',
          message: `Only 1180.00 is left to pay on bill ${b.number ?? ''}.`,
        }),
      ]);
      const tooMuch = await admin.browser.post(
        PAYMENTS,
        paymentBody(co.supplierA, {
          amount: '1000',
          tdsAmount: '10',
          allocations: [{ purchaseBillId: b.id, amount: '1010.01' }],
        }),
      );
      expect(fieldsOf(tooMuch)).toEqual([
        expect.objectContaining({ path: 'allocations', code: 'exceeds_payment' }),
      ]);
      // Exactly amount + TDS is fine (nothing left on account).
      const exact = await createPayment(
        admin,
        paymentBody(co.supplierA, {
          amount: '1000',
          tdsAmount: '10',
          allocations: [{ purchaseBillId: b.id, amount: '1010' }],
        }),
      );
      expect(exact.onAccountAmount).toBe('0.00');
    });

    it('settles the opening balance (dated on or before the payment, not beyond what is left)', async () => {
      const ok = await createPayment(
        admin,
        paymentBody(co.supplierB, {
          amount: '5000',
          allocations: [{ targetType: 'OPENING', amount: '5000' }],
        }),
      );
      expect(ok.allocations).toEqual([
        expect.objectContaining({ targetType: 'OPENING', bill: null, amount: '5000.00' }),
      ]);
      const refused = await admin.browser.post(
        PAYMENTS,
        paymentBody(co.supplierB, {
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
        ['allocations.0.targetType', 'after_payment_date'],
      ]);
      const above = await admin.browser.post(
        PAYMENTS,
        paymentBody(co.supplierB, {
          amount: '6000',
          allocations: [{ targetType: 'OPENING', amount: '5000.01' }],
        }),
      );
      expect(fieldsOf(above).map((f) => f.code)).toEqual(['exceeds_balance']);
      const none = await admin.browser.post(
        PAYMENTS,
        paymentBody(co.supplierA, { allocations: [{ targetType: 'OPENING', amount: '1' }] }),
      );
      expect(fieldsOf(none).map((f) => f.code)).toEqual(['no_opening_balance']);
    });

    it('edits a draft (full input, audited); a no-op edit writes nothing; deletes a draft', async () => {
      const b = await bill(co.supplierA, '2026-11-01');
      const draft = await createPayment(admin, paymentBody(co.supplierA, { amount: '100' }));
      const body = paymentBody(co.supplierA, {
        amount: '200',
        allocations: [{ purchaseBillId: b.id, amount: '150' }],
      });
      const edited = await patch(admin, draft.id, body);
      expect(edited.statusCode, edited.body).toBe(200);
      expect(edited.json()).toMatchObject({ amount: '200.00', allocatedTotal: '150.00' });
      expect((await patch(admin, draft.id, body)).statusCode).toBe(200);
      expect(await audits('accounts.payment.update', draft.id)).toHaveLength(1);
      const removed = await admin.browser.request({
        method: 'DELETE',
        url: `${PAYMENTS}/${draft.id}`,
      });
      expect(removed.statusCode).toBe(204);
      expect((await admin.browser.get(`${PAYMENTS}/${draft.id}`)).statusCode).toBe(404);
    });

    it('refuses an inactive supplier for a new payment', async () => {
      const code = 'SUP-OFF';
      const off = await addAccountsSupplier(admin, code);
      await admin.browser.post(`/api/masters/suppliers/${off}/deactivate`);
      const response = await admin.browser.post(PAYMENTS, paymentBody(off));
      expect(fieldsOf(response)).toEqual([
        expect.objectContaining({ path: 'supplierId', code: 'reference_inactive' }),
      ]);
    });
  });

  describe('post and cancel', () => {
    it('posts with PAY-MMYY-NNNN from the payment date and raises the bills paid amounts', async () => {
      const b = await bill(co.supplierA, '2026-10-05', {
        grandTotal: '2360.00',
        taxableTotal: '2000.00',
      });
      const first = await postedPayment(
        admin,
        paymentBody(co.supplierA, {
          documentDate: '2026-10-20',
          amount: '1000',
          tdsAmount: '10',
          allocations: [{ purchaseBillId: b.id, amount: '1010' }],
        }),
      );
      expect(first).toMatchObject({ status: 'POSTED', number: 'PAY-1026-0000' });
      expect(await paidOf(tdb.db, co.companyId, b.id)).toBe('1010.00');
      const partly = purchaseBillSchema.parse(
        (await admin.browser.get(`/api/purchase/bills/${b.id}`)).json(),
      );
      expect(partly).toMatchObject({
        paidAmount: '1010.00',
        balance: '1350.00',
        paymentStatus: 'PARTLY_PAID',
      });
      const second = await postedPayment(
        admin,
        paymentBody(co.supplierA, {
          documentDate: '2026-10-25',
          amount: '1350',
          allocations: [{ purchaseBillId: b.id, amount: '1350' }],
        }),
      );
      expect(second.number).toBe('PAY-1026-0001');
      const paid = purchaseBillSchema.parse(
        (await admin.browser.get(`/api/purchase/bills/${b.id}`)).json(),
      );
      expect(paid).toMatchObject({ balance: '0.00', paymentStatus: 'PAID' });
      expect(await audits('accounts.payment.post', first.id)).toHaveLength(1);

      // Cancel the first: its 1010 comes back off the bill.
      const cancelled = await admin.browser.post(`${PAYMENTS}/${first.id}/cancel`);
      expect(cancelled.statusCode).toBe(200);
      expect(cancelled.json()).toMatchObject({ status: 'CANCELLED', number: 'PAY-1026-0000' });
      expect(await paidOf(tdb.db, co.companyId, b.id)).toBe('1350.00');
    });

    it('re-checks the lines at post time (the bill was paid by another payment meanwhile)', async () => {
      const b = await bill(co.supplierA, '2026-11-01');
      const lines = [{ purchaseBillId: b.id, amount: '1180' }];
      const one = await createPayment(
        admin,
        paymentBody(co.supplierA, { amount: '1180', allocations: lines }),
      );
      const two = await createPayment(
        admin,
        paymentBody(co.supplierA, { amount: '1180', allocations: lines }),
      );
      await postPayment(admin, one.id);
      const refused = await admin.browser.post(`${PAYMENTS}/${two.id}/post`);
      expect(refused.statusCode).toBe(400);
      expect(fieldsOf(refused)).toEqual([
        expect.objectContaining({ path: 'allocations.0.amount', code: 'exceeds_balance' }),
      ]);
      expect(await paidOf(tdb.db, co.companyId, b.id)).toBe('1180.00');
      // The refused draft is untouched and still a draft without a number.
      expect((await admin.browser.get(`${PAYMENTS}/${two.id}`)).json()).toMatchObject({
        status: 'DRAFT',
        number: null,
      });
    });

    it('a posted payment cannot be edited, deleted or posted again; a draft cannot be cancelled', async () => {
      const posted = await postedPayment(admin, paymentBody(co.supplierA, { amount: '5' }));
      for (const response of [
        await patch(admin, posted.id, paymentBody(co.supplierA)),
        await admin.browser.request({ method: 'DELETE', url: `${PAYMENTS}/${posted.id}` }),
        await admin.browser.post(`${PAYMENTS}/${posted.id}/post`),
      ]) {
        expect(response.statusCode).toBe(409);
        expect(errorOf(response).code).toBe('not_allowed');
      }
      const draft = await createPayment(admin, paymentBody(co.supplierA, { amount: '5' }));
      expect((await admin.browser.post(`${PAYMENTS}/${draft.id}/cancel`)).statusCode).toBe(409);
      expect((await admin.browser.post(`${PAYMENTS}/${posted.id}/cancel`)).statusCode).toBe(200);
      expect((await admin.browser.post(`${PAYMENTS}/${posted.id}/cancel`)).statusCode).toBe(409);
    });

    it('blocks cancelling a purchase bill while a draft or posted payment settles it', async () => {
      const b = await bill(co.supplierA, '2026-11-01');
      const draft = await createPayment(
        admin,
        paymentBody(co.supplierA, { allocations: [{ purchaseBillId: b.id, amount: '100' }] }),
      );
      const byDraft = await admin.browser.post(`/api/purchase/bills/${b.id}/cancel`);
      expect(byDraft.statusCode).toBe(409);
      expect(errorOf(byDraft).message).toContain('a draft payment');
      const posted = await postPayment(admin, draft.id);
      const byPosted = await admin.browser.post(`/api/purchase/bills/${b.id}/cancel`);
      expect(byPosted.statusCode).toBe(409);
      expect(errorOf(byPosted).message).toContain(posted.number ?? 'missing');
      expect((await admin.browser.post(`${PAYMENTS}/${posted.id}/cancel`)).statusCode).toBe(200);
      expect((await admin.browser.post(`/api/purchase/bills/${b.id}/cancel`)).statusCode).toBe(200);
    });

    it('guards the supplier opening balance once posted payments settled part of it', async () => {
      const supplier = await addAccountsSupplier(admin, 'SUP-OPN', {
        openingBalance: '3000',
        openingBalanceDate: '2026-04-01',
      });
      await postedPayment(
        admin,
        paymentBody(supplier, {
          documentDate: '2026-05-10',
          amount: '1200',
          allocations: [{ targetType: 'OPENING', amount: '1200' }],
        }),
      );
      const edit = (openingBalance: string, openingBalanceDate: string) =>
        admin.browser.request({
          method: 'PATCH',
          url: `/api/masters/suppliers/${supplier}`,
          payload: {
            code: 'SUP-OPN',
            name: 'Supplier SUP-OPN',
            address: { stateCode: '27' },
            openingBalance,
            openingBalanceDate,
          },
        });
      const below = await edit('1199.99', '2026-04-01');
      expect(fieldsOf(below).map((f) => f.code)).toEqual(['below_settled']);
      const later = await edit('3000', '2026-05-11');
      expect(fieldsOf(later).map((f) => f.code)).toEqual(['after_payment']);
      expect((await edit('1200', '2026-05-10')).statusCode).toBe(200);
    });
  });

  describe('open items, list and export', () => {
    it('lists the supplier open bills oldest due first, the opening balance and on-account money', async () => {
      const supplier = await addAccountsSupplier(admin, 'SUP-OI', {
        tdsPct: '2',
        openingBalance: '700',
        openingBalanceDate: '2026-04-01',
      });
      const late = await bill(supplier, '2026-09-01', { dueDate: '2026-12-31' });
      const early = await bill(supplier, '2026-09-10', { dueDate: '2026-09-20' });
      const noDue = await bill(supplier, '2026-09-15');
      const future = await bill(supplier, '2026-12-20');
      const paidOff = await bill(supplier, '2026-09-01');
      await postedPayment(
        admin,
        paymentBody(supplier, {
          documentDate: '2026-10-01',
          amount: '1500',
          allocations: [
            { purchaseBillId: paidOff.id, amount: '1180' },
            { targetType: 'OPENING', amount: '200' },
          ],
        }),
      );
      const response = await admin.browser.get(
        `${PAYMENTS}/open-items?supplierId=${supplier}&asOf=2026-12-10`,
      );
      expect(response.statusCode, response.body).toBe(200);
      const answer = payableOpenItemsSchema.parse(response.json());
      expect(answer.supplier).toMatchObject({ code: 'SUP-OI', tdsPct: '2.00' });
      expect(answer.onAccount).toBe('120.00');
      // Oldest due first; a bill without a due date is due on its date.
      expect(
        answer.items.map((item) => [item.targetType, item.number, item.dueDate, item.balance]),
      ).toEqual([
        ['OPENING', null, '2026-04-01', '500.00'],
        ['BILL', noDue.number, '2026-09-15', '1180.00'],
        ['BILL', early.number, '2026-09-20', '1180.00'],
        ['BILL', late.number, '2026-12-31', '1180.00'],
      ]);
      expect(answer.items.find((item) => item.purchaseBillId === future.id)).toBeUndefined();
      expect(answer.items[1]).toMatchObject({ taxable: '1000.00', total: '1180.00', paid: '0.00' });
      const other = await signUpAdmin(app, 'Open items other');
      expect(
        (await other.browser.get(`${PAYMENTS}/open-items?supplierId=${supplier}`)).statusCode,
      ).toBe(404);
    });

    it('filters by status, supplier, mode and dates; searches number, reference and supplier; exports Excel', async () => {
      const supplier = await addAccountsSupplier(admin, 'SUP-LST');
      const upi = await postedPayment(
        admin,
        paymentBody(supplier, {
          mode: 'UPI',
          referenceNo: 'UTR-ZETA-9',
          documentDate: '2026-08-03',
        }),
      );
      await createPayment(
        admin,
        paymentBody(supplier, { mode: 'BANK', documentDate: '2026-08-04' }),
      );
      const list = (query: string) =>
        admin.browser
          .get(`${PAYMENTS}?supplierId=${supplier}&${query}`)
          .then((r) => paymentListResponseSchema.parse(r.json()));
      expect((await list('')).total).toBe(2);
      expect((await list('status=POSTED')).items.map((p) => p.id)).toEqual([upi.id]);
      expect((await list('mode=BANK')).total).toBe(1);
      expect((await list('q=zeta-9')).items.map((p) => p.id)).toEqual([upi.id]);
      expect((await list('dateFrom=2026-08-04')).total).toBe(1);
      expect((await list('sort=documentDate&dir=desc')).items[0]?.mode).toBe('BANK');

      const exported = await admin.browser.get(`${PAYMENTS}/export?q=zeta-9`);
      expect(exported.statusCode).toBe(200);
      expect(exported.headers['content-type']).toMatch(/spreadsheetml\.sheet/);
      expect(exported.headers['content-disposition']).toMatch(/payments-.*\.xlsx/);
      const rows = await readXlsxRows(exported.rawPayload);
      expect(rows[0]).toEqual([
        'Number',
        'Date',
        'Status',
        'Supplier code',
        'Supplier',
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
      expect(rows[1]?.[5]).toBe('UPI');
      expect(rows[1]?.[6]).toBe('UTR-ZETA-9');
    });
  });

  describe('isolation and permissions', () => {
    it('another company cannot see, change, post, cancel or delete the payment, nor use its records', async () => {
      const b = await bill(co.supplierA, '2026-11-01');
      const draft = await createPayment(admin, paymentBody(co.supplierA, { amount: '5' }));
      const posted = await postedPayment(admin, paymentBody(co.supplierA, { amount: '5' }));
      const other = await signUpAdmin(app, 'Other Payments Co');
      for (const response of [
        await other.browser.get(`${PAYMENTS}/${draft.id}`),
        await patch(other, draft.id, paymentBody(co.supplierA)),
        await other.browser.request({ method: 'DELETE', url: `${PAYMENTS}/${draft.id}` }),
        await other.browser.post(`${PAYMENTS}/${draft.id}/post`),
        await other.browser.post(`${PAYMENTS}/${posted.id}/cancel`),
      ]) {
        expect(response.statusCode).toBe(404);
      }
      expect(
        paymentListResponseSchema.parse((await other.browser.get(PAYMENTS)).json()).total,
      ).toBe(0);
      // A's supplier is "not found" for B; so is A's bill on B's own supplier.
      const refused = await other.browser.post(PAYMENTS, paymentBody(co.supplierA));
      expect(fieldsOf(refused).map((f) => f.path)).toEqual(['supplierId']);
      const own = await addAccountsSupplier(other, 'SUP-A');
      const crossBill = await other.browser.post(
        PAYMENTS,
        paymentBody(own, { allocations: [{ purchaseBillId: b.id, amount: '1' }] }),
      );
      expect(fieldsOf(crossBill).map((f) => f.code)).toEqual(['reference_not_found']);
      // The same number in both companies.
      const mine = await postedPayment(other, paymentBody(own, { documentDate: '2026-07-01' }));
      expect(mine.number).toBe('PAY-0726-0000');
    });

    it('checks the permission of every action', async () => {
      await addRole(admin, 'Payment viewer', ['accounts.payment.view']);
      await addRole(admin, 'Payment clerk', [
        'accounts.payment.view',
        'accounts.payment.create',
        'accounts.payment.edit',
      ]);
      await addRole(admin, 'Payment poster', [
        'accounts.payment.view',
        'accounts.payment.post',
        'accounts.payment.cancel',
        'accounts.payment.export',
      ]);
      const viewer = await signInWithRole(app, admin, 'Payment viewer');
      const clerk = await signInWithRole(app, admin, 'Payment clerk');
      const poster = await signInWithRole(app, admin, 'Payment poster');
      const staff = await signInWithRole(app, admin, 'Staff');

      const draft = await createPayment(admin, paymentBody(co.supplierA, { amount: '5' }));
      expect((await staff.browser.get(PAYMENTS)).statusCode).toBe(403);
      expect(
        (await staff.browser.get(`${PAYMENTS}/open-items?supplierId=${co.supplierA}`)).statusCode,
      ).toBe(403);
      expect((await viewer.browser.get(PAYMENTS)).statusCode).toBe(200);
      expect((await viewer.browser.get(`${PAYMENTS}/${draft.id}`)).statusCode).toBe(200);
      for (const response of [
        await viewer.browser.post(PAYMENTS, paymentBody(co.supplierA)),
        await patch(viewer, draft.id, paymentBody(co.supplierA)),
        await viewer.browser.request({ method: 'DELETE', url: `${PAYMENTS}/${draft.id}` }),
        await viewer.browser.post(`${PAYMENTS}/${draft.id}/post`),
        await viewer.browser.get(`${PAYMENTS}/export`),
        await clerk.browser.post(`${PAYMENTS}/${draft.id}/post`),
        await clerk.browser.get(`${PAYMENTS}/export`),
        await poster.browser.post(PAYMENTS, paymentBody(co.supplierA)),
      ]) {
        expect(response.statusCode).toBe(403);
      }
      const clerkDraft = await createPayment(clerk, paymentBody(co.supplierA, { amount: '5' }));
      expect((await patch(clerk, clerkDraft.id, paymentBody(co.supplierA))).statusCode).toBe(200);
      const posted = await postPayment(poster, draft.id);
      expect((await clerk.browser.post(`${PAYMENTS}/${posted.id}/cancel`)).statusCode).toBe(403);
      expect((await poster.browser.post(`${PAYMENTS}/${posted.id}/cancel`)).statusCode).toBe(200);
      expect((await poster.browser.get(`${PAYMENTS}/export`)).statusCode).toBe(200);
    });
  });
});
