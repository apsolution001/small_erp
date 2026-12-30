/**
 * The job that sends invoice emails, on the test database with a fake mailbox and a fake PDF engine:
 * sent once with the right company's PDF, not sent when cancelled, retried, given up, left waiting
 * while the mailbox is not set up, fair between companies, and safe with two workers.
 */
import type { SalesInvoice } from '@erp/shared';
import { eq } from 'drizzle-orm';
import type { FastifyInstance } from 'fastify';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import {
  EmailError,
  EmailNotConfiguredError,
  type EmailMessage,
  type EmailSender,
} from '../core/email/email.js';
import type { PdfRenderer } from '../core/pdf/pdf-renderer.js';
import { buildTestApp } from '../core/testing.js';
import { companies, emailUsage, invoiceEmails, salesInvoices } from '../db/schema/index.js';
import {
  acquireTestDatabase,
  DB_HOOK_TIMEOUT_MS,
  testDatabaseUrl,
  type TestDatabase,
} from '../db/testing/test-database.js';
import { cancelInvoice, postedInvoice } from '../modules/sales/invoice-email/test-support.js';
import {
  seedStock,
  setUpSalesCompany,
  type SalesCompany,
} from '../modules/sales/sales-common/test-support.js';
import type { JobContext } from './billing-email-message.js';
import { sendDueInvoiceEmails } from './send-invoice-emails.job.js';

const sent: EmailMessage[] = [];
let tries = 0;
let failure: ((message: EmailMessage) => Error | null) | null = null;

const mailbox: EmailSender = {
  send(message) {
    tries += 1;
    const error = failure?.(message);
    if (error) return Promise.reject(error);
    sent.push(message);
    return Promise.resolve();
  },
};
/** The "PDF" is the page itself, so a test can read whose invoice it is. */
const renderer: PdfRenderer = {
  render: (page) => Promise.resolve(Buffer.from(page)),
  close: () => Promise.resolve(),
};

describe.skipIf(testDatabaseUrl() === null)('send invoice emails (needs the test database)', () => {
  let tdb: TestDatabase;
  let app: FastifyInstance;
  let context: JobContext;
  let a: SalesCompany;
  let b: SalesCompany;
  let invoiceA: SalesInvoice;
  let invoiceB: SalesInvoice;

  beforeAll(async () => {
    tdb = await acquireTestDatabase();
    app = await buildTestApp({
      env: { RATE_LIMIT_MAX: '100000' },
      deps: { db: tdb.handle, email: mailbox, pdf: renderer },
    });
    await app.ready();
    context = { app, appUrl: 'https://app.example.com' };
    a = await setUpSalesCompany(app, tdb.db, 'Job Company A');
    b = await setUpSalesCompany(app, tdb.db, 'Job Company B');
    for (const co of [a, b]) await seedStock(tdb.db, co, co.steel.id, co.warehouse.id, '1000');
    invoiceA = await postedInvoice(tdb.db, a);
    invoiceB = await postedInvoice(tdb.db, b);
  }, DB_HOOK_TIMEOUT_MS);

  beforeEach(async () => {
    await tdb.db.delete(invoiceEmails);
    await tdb.db.delete(emailUsage);
    sent.length = 0;
    tries = 0;
    failure = null;
  });

  afterAll(async () => {
    await app.close();
    await tdb.release();
  });

  async function queue(
    co: SalesCompany,
    invoice: SalesInvoice,
    toEmail: string,
    values: Partial<typeof invoiceEmails.$inferInsert> = {},
  ): Promise<void> {
    await tdb.db.insert(invoiceEmails).values({
      companyId: co.companyId,
      salesInvoiceId: invoice.id,
      toEmail,
      createdBy: co.userId,
      nextAttemptAt: new Date(Date.now() - 60_000),
      ...values,
    });
  }

  async function row(toEmail: string) {
    const [found] = await tdb.db
      .select()
      .from(invoiceEmails)
      .where(eq(invoiceEmails.toEmail, toEmail));
    return found;
  }

  const addresses = () => sent.map((message) => message.to[0]?.address);

  describe('positive cases', () => {
    it('sends each due email once, with the invoice attached, and marks it SENT', async () => {
      await tdb.db
        .update(companies)
        .set({ email: 'sales@a.com' })
        .where(eq(companies.id, a.companyId));
      await queue(a, invoiceA, 'buyer@a.com');
      await sendDueInvoiceEmails(context);
      await sendDueInvoiceEmails(context);

      expect(addresses()).toEqual(['buyer@a.com']);
      expect(sent[0]?.subject).toBe(`Invoice ${invoiceA.number ?? ''} from Job Company A`);
      expect(sent[0]?.replyTo?.address).toBe('sales@a.com');
      expect(sent[0]?.attachments?.[0]?.fileName).toBe(`${invoiceA.number ?? ''}.pdf`);
      const saved = await row('buyer@a.com');
      expect(saved?.status).toBe('SENT');
      expect(saved?.sentAt).not.toBeNull();
    });

    it("each company's email carries only its own invoice and name", async () => {
      await queue(a, invoiceA, 'buyer@a.com');
      await queue(b, invoiceB, 'buyer@b.com');
      await sendDueInvoiceEmails(context);
      expect(sent).toHaveLength(2);
      for (const message of sent) {
        const [own, other] =
          message.to[0]?.address === 'buyer@a.com'
            ? ['Job Company A', 'Job Company B']
            : ['Job Company B', 'Job Company A'];
        const everything = `${message.html}${message.attachments?.[0]?.content.toString() ?? ''}`;
        expect(everything).toContain(own);
        expect(everything).not.toContain(other);
      }
    });
  });

  describe('payment reminder and count', () => {
    async function setInvoice(paidAmount: string) {
      await tdb.db
        .update(salesInvoices)
        .set({ dueDate: '2026-12-10', paidAmount })
        .where(eq(salesInvoices.id, invoiceA.id));
    }

    it('sends the reminder with the balance and counts each email for its sender', async () => {
      await setInvoice('77.00');
      await queue(a, invoiceA, 'buyer@a.com');
      await queue(a, invoiceA, 'buyer@a.com', { kind: 'REMINDER' });
      await sendDueInvoiceEmails(context);
      const reminder = sent.find((message) => message.subject.startsWith('Payment reminder'));
      expect(reminder?.text).toContain('Balance due: ₹100.00 (invoice total ₹177.00)');
      const usage = await tdb.db.select().from(emailUsage);
      expect(usage.map((row) => row.kind).sort()).toEqual(['INVOICE', 'PAYMENT_REMINDER']);
      for (const row of usage) {
        expect(row).toMatchObject({ companyId: a.companyId, userId: a.userId });
      }
    });

    it('does not send or count a reminder of an invoice paid while it waited', async () => {
      await setInvoice('177.00');
      await queue(a, invoiceA, 'paid@a.com', { kind: 'REMINDER' });
      await sendDueInvoiceEmails(context);
      expect(tries).toBe(0);
      expect(await row('paid@a.com')).toMatchObject({ status: 'FAILED', failure: 'NOT_OVERDUE' });
      expect(await tdb.db.select().from(emailUsage)).toEqual([]);
      await setInvoice('0.00');
    });
  });

  describe('negative cases', () => {
    it('does not send an invoice cancelled while it waited', async () => {
      const invoice = await postedInvoice(tdb.db, a);
      await queue(a, invoice, 'late@a.com');
      await cancelInvoice(a, invoice.id);
      await sendDueInvoiceEmails(context);
      expect(tries).toBe(0);
      expect(await row('late@a.com')).toMatchObject({ status: 'FAILED', failure: 'NOT_POSTED' });
    });

    it('gives a refused address up and still sends the next email', async () => {
      failure = (message) =>
        message.to[0]?.address === 'bad@a.com' ? new EmailError('no such user', false) : null;
      await queue(a, invoiceA, 'bad@a.com', { nextAttemptAt: new Date(Date.now() - 120_000) });
      await queue(a, invoiceA, 'good@a.com');
      await sendDueInvoiceEmails(context);
      expect(addresses()).toEqual(['good@a.com']);
      expect(await row('bad@a.com')).toMatchObject({
        status: 'FAILED',
        failure: 'REFUSED',
        lastError: 'no such user',
      });
    });

    it('keeps the email waiting when the server is busy', async () => {
      failure = () => new EmailError('busy', true);
      await queue(a, invoiceA, 'buyer@a.com');
      await sendDueInvoiceEmails(context);
      const saved = await row('buyer@a.com');
      expect(saved).toMatchObject({ status: 'PENDING', attempts: 1, failure: null });
      expect(saved?.nextAttemptAt.getTime()).toBeGreaterThan(Date.now());
    });
  });

  describe('edge cases', () => {
    it('stops the run and uses up no try while the mailbox is not set up', async () => {
      failure = () => new EmailNotConfiguredError();
      await queue(a, invoiceA, 'one@a.com');
      await queue(b, invoiceB, 'one@b.com');
      await sendDueInvoiceEmails(context);
      expect(tries).toBe(1);
      expect(await row('one@a.com')).toMatchObject({ status: 'PENDING', attempts: 0 });
      expect(await row('one@b.com')).toMatchObject({ status: 'PENDING', attempts: 0 });
    });

    it('a company with many emails does not hold up another', async () => {
      for (let n = 0; n < 5; n += 1) await queue(a, invoiceA, `many${String(n)}@a.com`);
      await queue(b, invoiceB, 'single@b.com');
      await sendDueInvoiceEmails(context);
      expect(sent).toHaveLength(6);
      expect(addresses().indexOf('single@b.com')).toBeLessThan(2);
    });

    it('two workers never send the same email', async () => {
      for (let n = 0; n < 4; n += 1) await queue(a, invoiceA, `w${String(n)}@a.com`);
      await Promise.all([sendDueInvoiceEmails(context), sendDueInvoiceEmails(context)]);
      expect(new Set(addresses()).size).toBe(sent.length);
    });

    it('leaves an email that is not due yet', async () => {
      await queue(a, invoiceA, 'later@a.com', { nextAttemptAt: new Date(Date.now() + 60_000) });
      await sendDueInvoiceEmails(context);
      expect(tries).toBe(0);
    });
  });
});
