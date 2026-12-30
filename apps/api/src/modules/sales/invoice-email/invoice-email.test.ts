/**
 * Emailing a sales invoice and its log: the suggested address, what may be sent, permissions,
 * tenant isolation and the log's filters. Nothing is sent here; the worker is tested in
 * jobs/send-invoice-emails.job.test.ts.
 */
import {
  invoiceEmailDefaultsSchema,
  invoiceEmailListResponseSchema,
  invoiceEmailSchema,
  type SalesInvoice,
} from '@erp/shared';
import { and, eq, sql } from 'drizzle-orm';
import type { FastifyInstance } from 'fastify';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { withTenant } from '../../../core/tenant/with-tenant.js';
import { buildTestApp } from '../../../core/testing.js';
import { auditLog, customers, invoiceEmails, salesInvoices } from '../../../db/schema/index.js';
import {
  acquireTestDatabase,
  DB_HOOK_TIMEOUT_MS,
  testDatabaseUrl,
  type TestDatabase,
} from '../../../db/testing/test-database.js';
import { signInWithRole, type SignedInUser } from '../../settings/users/test-support.js';
import {
  errorOf,
  expectStatus,
  fieldsOf,
  seedStock,
  setUpSalesCompany,
  type SalesCompany,
} from '../sales-common/test-support.js';
import { cancelInvoice, draftInvoice, postedInvoice } from './test-support.js';

const LOG = '/api/sales/invoice-emails';
const emailUrl = (id: string) => `/api/sales/invoices/${id}/email`;
const UNKNOWN_ID = '0b9a4c8e-6c2f-4f7e-9d43-0f6a3c1d2e5b';

describe.skipIf(testDatabaseUrl() === null)('invoice email (needs the test database)', () => {
  let tdb: TestDatabase;
  let app: FastifyInstance;
  let a: SalesCompany;
  let b: SalesCompany;
  let manager: SignedInUser;
  let staff: SignedInUser;
  let invoice: SalesInvoice;
  let invoiceB: SalesInvoice;

  beforeAll(async () => {
    tdb = await acquireTestDatabase();
    app = await buildTestApp({ env: { RATE_LIMIT_MAX: '100000' }, deps: { db: tdb.handle } });
    a = await setUpSalesCompany(app, tdb.db, 'Email Company A');
    b = await setUpSalesCompany(app, tdb.db, 'Email Company B');
    for (const co of [a, b]) await seedStock(tdb.db, co, co.steel.id, co.warehouse.id, '1000');
    invoice = await postedInvoice(tdb.db, a);
    invoiceB = await postedInvoice(tdb.db, b);
    manager = await signInWithRole(app, a.admin, 'Manager');
    staff = await signInWithRole(app, a.admin, 'Staff');
  }, DB_HOOK_TIMEOUT_MS);

  beforeEach(async () => {
    await tdb.db.delete(invoiceEmails);
    await setCustomerEmail(null);
    await setInvoice({ dueDate: '2026-12-10', paidAmount: '0.00' });
  });

  afterAll(async () => {
    await app.close();
    await tdb.release();
  });

  async function setCustomerEmail(email: string | null) {
    await tdb.db.update(customers).set({ email }).where(eq(customers.id, a.customerMh.id));
  }

  function send(id: string, toEmail: unknown, as: SignedInUser = a.admin) {
    return as.browser.post(emailUrl(id), { toEmail });
  }

  const remind = (id: string, as: SignedInUser = a.admin) =>
    as.browser.post(emailUrl(id), { toEmail: 'buyer@pune.com', kind: 'REMINDER' });

  async function setInvoice(values: { dueDate?: string | null; paidAmount?: string }) {
    await tdb.db.update(salesInvoices).set(values).where(eq(salesInvoices.id, invoice.id));
  }

  async function log(query = '', as: SignedInUser = a.admin) {
    const response = await as.browser.get(`${LOG}${query}`);
    expectStatus(response, 200);
    return invoiceEmailListResponseSchema.parse(response.json());
  }

  describe('positive cases', () => {
    it("suggests the customer's saved address, or none", async () => {
      const read = async () => {
        const response = await a.admin.browser.get(emailUrl(invoice.id));
        expectStatus(response, 200);
        return invoiceEmailDefaultsSchema.parse(response.json()).toEmail;
      };
      expect(await read()).toBeNull();
      await setCustomerEmail('accounts@pune.com');
      expect(await read()).toBe('accounts@pune.com');
    });

    it('queues the email, writes an audit row and leaves the customer as it is', async () => {
      const response = await send(invoice.id, ' Buyer@Pune.com ');
      expectStatus(response, 201);
      expect(invoiceEmailSchema.parse(response.json())).toMatchObject({
        invoice: { id: invoice.id, number: invoice.number },
        customerName: 'Pune Engineering',
        toEmail: 'buyer@pune.com',
        status: 'PENDING',
        failure: null,
        sentAt: null,
      });
      const audits = await tdb.db
        .select({ changes: auditLog.changes })
        .from(auditLog)
        .where(and(eq(auditLog.action, 'sales.invoice.email'), eq(auditLog.entityId, invoice.id)));
      expect(audits.at(-1)?.changes).toEqual({
        number: invoice.number,
        toEmail: 'buyer@pune.com',
      });
      const [customer] = await tdb.db
        .select({ email: customers.email })
        .from(customers)
        .where(eq(customers.id, a.customerMh.id));
      expect(customer?.email).toBeNull();
    });

    it('lists newest first with the sender, and filters by status, search and date', async () => {
      expectStatus(await send(invoice.id, 'one@pune.com'), 201);
      expectStatus(await send(invoice.id, 'two@pune.com', manager), 201);
      await tdb.db
        .update(invoiceEmails)
        .set({ status: 'FAILED', failure: 'REFUSED', lastError: '550 secret server words' })
        .where(eq(invoiceEmails.toEmail, 'one@pune.com'));

      const all = await log();
      expect(all.items.map((row) => row.toEmail)).toEqual(['two@pune.com', 'one@pune.com']);
      expect(all.total).toBe(2);
      expect(JSON.stringify(all)).not.toContain('secret server words');

      const failed = await log('?status=FAILED');
      expect(failed.items.map((row) => [row.toEmail, row.failure])).toEqual([
        ['one@pune.com', 'REFUSED'],
      ]);
      expect((await log('?q=two')).total).toBe(1);
      expect((await log(`?q=${invoice.number ?? ''}`)).total).toBe(2);
      expect((await log('?q=nobody')).total).toBe(0);
      expect((await log('?dateTo=2020-01-01')).total).toBe(0);
      expect((await log('?dateFrom=2020-01-01')).total).toBe(2);
    });
  });

  describe('payment reminder', () => {
    it('is queued for an overdue invoice, next to the invoice email, with its own audit', async () => {
      expectStatus(await send(invoice.id, 'buyer@pune.com'), 201);
      const response = await remind(invoice.id);
      expectStatus(response, 201);
      expect(invoiceEmailSchema.parse(response.json())).toMatchObject({
        kind: 'REMINDER',
        status: 'PENDING',
      });
      expect((await log('?kind=REMINDER')).total).toBe(1);
      expect((await log('?kind=INVOICE')).total).toBe(1);
      const audits = await tdb.db
        .select({ id: auditLog.id })
        .from(auditLog)
        .where(eq(auditLog.action, 'sales.invoice.reminder'));
      expect(audits).toHaveLength(1);
      expectStatus(await remind(invoice.id), 409);
    });

    it('is refused when not due yet, paid, or not posted', async () => {
      const refused = async (id: string) => {
        const response = await remind(id);
        expectStatus(response, 409);
        expect(errorOf(response).code).toBe('not_allowed');
      };
      await setInvoice({ dueDate: '2099-01-01' });
      await refused(invoice.id);
      await setInvoice({ dueDate: '2026-12-10', paidAmount: invoice.grandTotal });
      await refused(invoice.id);
      await refused((await draftInvoice(tdb.db, a)).id);
      expect((await log()).total).toBe(0);
    });

    it("needs print, and another company's invoice is not found", async () => {
      expectStatus(await remind(invoice.id, staff), 403);
      expectStatus(await remind(invoiceB.id), 404);
    });
  });

  describe('negative cases', () => {
    it('refuses a draft and a cancelled invoice', async () => {
      const draft = await draftInvoice(tdb.db, a);
      const cancelled = await cancelInvoice(a, (await postedInvoice(tdb.db, a)).id);
      for (const { id } of [draft, cancelled]) {
        const response = await send(id, 'buyer@pune.com');
        expectStatus(response, 409);
        expect(errorOf(response).code).toBe('not_allowed');
        expectStatus(await a.admin.browser.get(emailUrl(id)), 409);
      }
      expect((await log()).total).toBe(0);
    });

    it('refuses an address that is not one', async () => {
      for (const toEmail of ['', 'shop.com', 'a@b.com, c@d.com', undefined]) {
        const response = await send(invoice.id, toEmail);
        expectStatus(response, 400);
        expect(fieldsOf(response).map((field) => field.path)).toEqual(['toEmail']);
      }
    });

    it('sending needs print, the log needs view; anonymous is refused', async () => {
      expectStatus(await send(invoice.id, 'm@pune.com', manager), 201);
      expectStatus(await send(invoice.id, 's@pune.com', staff), 403);
      expectStatus(await staff.browser.get(emailUrl(invoice.id)), 403);
      expectStatus(await staff.browser.get(LOG), 403);
      expectStatus(await app.inject({ method: 'GET', url: LOG }), 401);
    });

    it("another company's invoice is not found, and its log is never shown", async () => {
      expectStatus(await send(invoiceB.id, 'x@pune.com'), 404);
      expectStatus(await a.admin.browser.get(emailUrl(invoiceB.id)), 404);
      expectStatus(await send(UNKNOWN_ID, 'x@pune.com'), 404);

      expectStatus(await send(invoiceB.id, 'b@surat.com', b.admin), 201);
      expect((await log()).total).toBe(0);
      expect((await log('', b.admin)).total).toBe(1);
    });
  });

  describe('edge cases', () => {
    it('refuses a second click while the first is waiting, then allows sending again', async () => {
      expectStatus(await send(invoice.id, 'buyer@pune.com'), 201);
      const again = await send(invoice.id, 'BUYER@pune.com');
      expectStatus(again, 409);
      expect(errorOf(again).message).toContain('already waiting');
      expectStatus(await send(invoice.id, 'other@pune.com'), 201);

      await tdb.db
        .update(invoiceEmails)
        .set({ status: 'SENT', sentAt: new Date() })
        .where(eq(invoiceEmails.toEmail, 'buyer@pune.com'));
      expectStatus(await send(invoice.id, 'buyer@pune.com'), 201);
    });

    it('two clicks at the same moment queue one email', async () => {
      const answers = await Promise.all([
        send(invoice.id, 'race@pune.com'),
        send(invoice.id, 'race@pune.com'),
      ]);
      expect(answers.map((answer) => answer.statusCode).sort()).toEqual([201, 409]);
    });

    it('Row-Level Security hides the rows of another company even without a filter', async () => {
      expectStatus(await send(invoiceB.id, 'b@surat.com', b.admin), 201);
      const seen = await withTenant(tdb.db, a.companyId, (t) => t.tx.select().from(invoiceEmails));
      expect(seen).toEqual([]);
      const flags = await tdb.db.execute<{ relrowsecurity: boolean; relforcerowsecurity: boolean }>(
        sql`select relrowsecurity, relforcerowsecurity from pg_class where relname = 'invoice_emails'`,
      );
      expect([...flags]).toEqual([{ relrowsecurity: true, relforcerowsecurity: true }]);
    });
  });
});
