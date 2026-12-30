/** Invoice email contract: the address rules, the log query, and a label for every value. */
import { describe, expect, it } from 'vitest';
import {
  INVOICE_EMAIL_FAILURES,
  INVOICE_EMAIL_STATUSES,
  invoiceEmailFailureSchema,
  invoiceEmailInputSchema,
  invoiceEmailListQuerySchema,
  invoiceEmailStatusSchema,
} from './invoice-email.js';

describe('invoice email input', () => {
  it('trims and lower-cases the address, so the same one is recognised', () => {
    expect(invoiceEmailInputSchema.parse({ toEmail: '  Accounts@Shop.COM ' })).toEqual({
      toEmail: 'accounts@shop.com',
    });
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

describe('invoice email log', () => {
  it('has a label for every status and failure', () => {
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
