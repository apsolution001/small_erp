import { describe, expect, it } from 'vitest';
import {
  salesInvoiceBillableSchema,
  salesInvoiceChallanOptionsQuerySchema,
} from './sales-invoice.js';

const CUSTOMER_ID = '5b6c7d8e-9f0a-4b1c-8d2e-3f4a5b6c7d8e';
const CHALLAN_ID = '2a3b4c5d-6e7f-4a8b-9c0d-1e2f3a4b5c6d';

const billable = {
  deliveryChallan: {
    id: CHALLAN_ID,
    number: 'DC-1226-0001',
    documentDate: '2026-12-10',
    customer: { id: CUSTOMER_ID, code: 'CUST-0001', name: 'Pune Engineering', stateCode: '27' },
    salesOrder: null,
  },
  lines: [
    {
      deliveryChallanLineId: '7e8f9a0b-1c2d-4e3f-8a4b-5c6d7e8f9a0b',
      item: {
        id: '3c4d5e6f-7a8b-4c9d-8e0f-1a2b3c4d5e6f',
        code: 'ITEM-0001',
        name: 'Steel rod',
        uomCode: 'KG',
        uomDecimals: 3,
      },
      enteredUom: { id: '4d5e6f7a-8b9c-4d0e-9f1a-2b3c4d5e6f7a', code: 'KG', decimals: 3 },
      uomFactor: '1.000',
      deliveredQty: '10.000',
      invoicedQty: '4.000',
      billableQty: '6.000',
      rate: '150.00',
      sourceRate: '150.00',
      sourceUomFactor: '1.000',
      discountPct: '0.00',
      gstRate: 18,
    },
  ],
};

describe('sales invoice challan options query', () => {
  it('takes the customer, a trimmed search and a saved value', () => {
    expect(
      salesInvoiceChallanOptionsQuerySchema.parse({
        customerId: CUSTOMER_ID,
        q: '  DC-12 ',
        include: CHALLAN_ID,
      }),
    ).toEqual({ customerId: CUSTOMER_ID, q: 'DC-12', include: CHALLAN_ID });
  });

  it('needs a customer, and names it', () => {
    const missing = salesInvoiceChallanOptionsQuerySchema.safeParse({ q: 'DC' });
    expect(missing.success).toBe(false);
    const bad = salesInvoiceChallanOptionsQuerySchema.safeParse({ customerId: 'nope' });
    expect(bad.error?.issues[0]?.message).toBe('Choose a customer.');
  });

  it('refuses a search longer than 100 characters', () => {
    const result = salesInvoiceChallanOptionsQuerySchema.safeParse({
      customerId: CUSTOMER_ID,
      q: 'x'.repeat(101),
    });
    expect(result.success).toBe(false);
  });
});

describe('sales invoice billable answer', () => {
  it('parses a challan with its sales order and lines', () => {
    const withOrder = {
      ...billable,
      deliveryChallan: {
        ...billable.deliveryChallan,
        salesOrder: { id: CUSTOMER_ID, number: 'SO-1226-0001' },
      },
    };
    expect(salesInvoiceBillableSchema.parse(withOrder)).toEqual(withOrder);
  });

  it('accepts a challan with no sales order and no lines left', () => {
    expect(salesInvoiceBillableSchema.safeParse({ ...billable, lines: [] }).success).toBe(true);
    expect(salesInvoiceBillableSchema.parse(billable).deliveryChallan.salesOrder).toBeNull();
  });

  it('refuses a line without its quantities or with a text GST rate', () => {
    const [line] = billable.lines;
    const noBillable = { ...line, billableQty: undefined };
    expect(salesInvoiceBillableSchema.safeParse({ ...billable, lines: [noBillable] }).success).toBe(
      false,
    );
    const textGst = { ...line, gstRate: '18' };
    expect(salesInvoiceBillableSchema.safeParse({ ...billable, lines: [textGst] }).success).toBe(
      false,
    );
  });
});
