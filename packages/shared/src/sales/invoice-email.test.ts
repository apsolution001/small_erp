/** Invoice email contract: the address rules, the log query, and a label for every value. */
import { describe, expect, it } from 'vitest';
import {
  INVOICE_EMAIL_FAILURES,
  INVOICE_EMAIL_KINDS,
  INVOICE_EMAIL_STATUSES,
  invoiceEmailFailureSchema,
  invoiceEmailInputSchema,
  invoiceEmailKindSchema,
  invoiceEmailListQuerySchema,
  invoiceEmailStatusSchema,
  isInvoiceOverdue,
} from './invoice-email.js';

describe('invoice email input', () => {
  it('trims and lower-cases the address, and sends the invoice unless a kind is given', () => {
    expect(invoiceEmailInputSchema.parse({ toEmail: '  Accounts@Shop.COM ' })).toEqual({
      toEmail: 'accounts@shop.com',
      kind: 'INVOICE',
    });
    const reminder = { toEmail: 'a@shop.com', kind: 'REMINDER' };
    expect(invoiceEmailInputSchema.parse(reminder)).toEqual(reminder);
    expect(invoiceEmailInputSchema.safeParse({ ...reminder, kind: 'OTHER' }).success).toBe(false);
  });

  it.each(['', '   ', 'shop.com', 'a@', 'a@b.com, c@d.com', 'a@b.com\nBcc: c@d.com'])(
    'refuses %j',
    (toEmail) => {
      expect(invoiceEmailInputSchema.safeParse({ toEmail }).success).toBe(false);
    },
  );

  it('refuses a missing address and one that is too long', () => {
    expect(invoiceEmailInputSchema.safeParse({}).success).toBe(false);
    const toEmail = `${'a'.repeat(250)}@shop.com`;
    expect(invoiceEmailInputSchema.safeParse({ toEmail }).success).toBe(false);
  });
});

describe('an overdue invoice', () => {
  const INVOICE = {
    status: 'POSTED',
    documentDate: '2026-12-01',
    dueDate: '2026-12-29',
    balance: '10.00',
  };

  it('is posted, past its due date and not fully paid', () => {
    expect(isInvoiceOverdue(INVOICE, '2026-12-30')).toBe(true);
    expect(isInvoiceOverdue(INVOICE, '2026-12-29')).toBe(false);
    expect(isInvoiceOverdue({ ...INVOICE, balance: '0.00' }, '2026-12-30')).toBe(false);
    for (const status of ['DRAFT', 'CANCELLED']) {
      expect(isInvoiceOverdue({ ...INVOICE, status }, '2026-12-30')).toBe(false);
    }
  });

  it('is due on its own date when it has no due date', () => {
    expect(isInvoiceOverdue({ ...INVOICE, dueDate: null }, '2026-12-02')).toBe(true);
    expect(isInvoiceOverdue({ ...INVOICE, dueDate: null }, '2026-12-01')).toBe(false);
  });
});

describe('invoice email log', () => {
  it('has a label for every kind, status and failure', () => {
    expect(Object.keys(INVOICE_EMAIL_KINDS)).toEqual(invoiceEmailKindSchema.options);
    expect(Object.keys(INVOICE_EMAIL_STATUSES)).toEqual(invoiceEmailStatusSchema.options);
    expect(Object.keys(INVOICE_EMAIL_FAILURES)).toEqual(invoiceEmailFailureSchema.options);
  });

  it('accepts its filters and refuses an unknown status or sort', () => {
    expect(
      invoiceEmailListQuerySchema.parse({ status: 'FAILED', dateFrom: '2026-12-01' }),
    ).toMatchObject({ status: 'FAILED', dateFrom: '2026-12-01', page: 1, pageSize: 50 });
    expect(invoiceEmailListQuerySchema.safeParse({ status: 'POSTED' }).success).toBe(false);
    expect(invoiceEmailListQuerySchema.safeParse({ sort: 'toEmail' }).success).toBe(false);
  });
});
