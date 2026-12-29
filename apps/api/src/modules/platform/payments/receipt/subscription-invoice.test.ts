/**
 * The subscription GST tax invoice (pure): which payments print as an invoice, the tax rows by
 * state, the cancelled mark, and HTML escaping of what organizations type.
 */
import { describe, expect, it } from 'vitest';
import type { subscriptionPayments } from '../../../../db/schema/index.js';
import { renderInvoiceHtml } from './subscription-invoice.template.js';
import { toPrintableInvoice } from './subscription-receipt.js';

type PaymentRow = typeof subscriptionPayments.$inferSelect;

const party = (name: string, stateCode: string | null) => ({
  name,
  gstin: null,
  address: '12 Test Road',
  city: 'Ahmedabad',
  stateCode,
  pincode: '380001',
  email: 'billing@example.com',
});

function payment(overrides: Partial<PaymentRow> = {}, customerState: string | null = '24') {
  const row: PaymentRow = {
    id: '00000000-0000-4000-8000-000000000001',
    companyId: '00000000-0000-4000-8000-000000000002',
    number: 'SUB-0327-0001',
    kind: 'SUBSCRIPTION',
    seats: 3,
    periodFrom: '2027-03-10',
    periodTo: '2027-04-09',
    amount: '413.00',
    gstRate: '18.00',
    taxableAmount: '350.00',
    cgstAmount: '31.50',
    sgstAmount: '31.50',
    igstAmount: '0.00',
    invoiceParties: {
      seller: party('Cipherverse', '24'),
      customer: party('Buyer Traders', customerState),
      sacCode: '997331',
    },
    receivedOn: '2027-03-10',
    mode: 'CARD',
    reference: 'pay_abc',
    note: 'SECRET internal note',
    source: 'RAZORPAY',
    gatewayPaymentId: 'pay_abc',
    gatewaySubscriptionId: null,
    status: 'POSTED',
    cancelledAt: null,
    cancelledBy: null,
    cancelReason: null,
    createdBy: null,
    createdAt: new Date('2027-03-10T06:00:00Z'),
    updatedAt: new Date('2027-03-10T06:00:00Z'),
    ...overrides,
  };
  return row;
}

function invoiceOf(row: PaymentRow) {
  const invoice = toPrintableInvoice(row);
  if (!invoice) throw new Error('expected a tax invoice');
  return invoice;
}

describe('positive cases', () => {
  it('a same-state payment prints CGST and SGST at 9% each with the SAC and totals', () => {
    const invoice = invoiceOf(payment());
    expect(invoice.taxes).toEqual([
      { label: 'CGST @ 9%', amount: '31.50' },
      { label: 'SGST @ 9%', amount: '31.50' },
    ]);
    const page = renderInvoiceHtml(invoice);
    for (const text of [
      'Tax invoice',
      'SUB-0327-0001',
      '997331',
      'Cipherverse',
      'Buyer Traders',
      '10 Mar 2027',
      'Gujarat (24)',
      '350.00',
      '413.00',
      'Card',
    ]) {
      expect(page).toContain(text);
    }
  });

  it('another state prints one IGST row at 18%', () => {
    const invoice = invoiceOf(
      payment({ cgstAmount: '0.00', sgstAmount: '0.00', igstAmount: '63.00' }, '27'),
    );
    expect(invoice.taxes).toEqual([{ label: 'IGST @ 18%', amount: '63.00' }]);
    expect(invoice.placeOfSupply).toBe('27');
  });
});

describe('negative cases', () => {
  it('a payment from before GST is not a tax invoice', () => {
    const old = payment({
      gstRate: null,
      taxableAmount: null,
      cgstAmount: null,
      sgstAmount: null,
      igstAmount: null,
      invoiceParties: null,
    });
    expect(toPrintableInvoice(old)).toBeNull();
  });

  it('the internal note never appears on the invoice', () => {
    expect(renderInvoiceHtml(invoiceOf(payment()))).not.toContain('SECRET');
  });
});

describe('edge cases', () => {
  it('an unknown customer state uses the seller state as the place of supply', () => {
    const invoice = invoiceOf(payment({}, null));
    expect(invoice.placeOfSupply).toBe('24');
    expect(invoice.taxes).toHaveLength(2);
  });

  it('a cancelled payment is watermarked and dated in India time', () => {
    const invoice = invoiceOf(
      // 20:00 UTC on 11 March is already 12 March in India.
      payment({ status: 'CANCELLED', cancelledAt: new Date('2027-03-11T20:00:00Z') }),
    );
    expect(invoice.watermark).toBe('CANCELLED');
    expect(invoice.cancelledOn).toBe('2027-03-12');
    expect(renderInvoiceHtml(invoice)).toContain('This payment was cancelled on 12 Mar 2027');
  });

  it('markup typed into a customer name is printed as text', () => {
    const invoice = invoiceOf(payment());
    const page = renderInvoiceHtml({
      ...invoice,
      customer: { ...invoice.customer, name: '<script>alert(1)</script>' },
    });
    expect(page).not.toContain('<script>alert(1)');
    expect(page).toContain('&lt;script&gt;');
  });
});
