/**
 * A sales invoice line in the item's second unit (BOX of 12, stock in PCS): the lines filled from a
 * challan (unit, quantity left, and a rate worked out from the price before any conversion), the
 * request body, and what the pages show.
 */
import {
  salesInvoiceInputSchema,
  type SalesInvoice,
  type SalesInvoiceBillable,
  type SalesInvoiceBillableLine,
} from '@erp/shared';
import type { QueryClient } from '@tanstack/react-query';
import type { RouteObject } from 'react-router';
import { describe, expect, it } from 'vitest';
import { prefillRateValues } from '@/components/document/document-line-units';
import {
  pageText,
  renderPage,
  testSession,
} from '@/components/document/document-screen-test-utils';
import { CUSTOMER } from '../sales-test-data';
import { BOX, BOX_LINE, CLIP, CLIP_TOTALS, IN_BOX, IN_PCS } from '../second-unit-test-data';
import { salesInvoiceApi, salesInvoicePaths } from './sales-invoice.api';
import { billableQuery } from './sales-invoice-billable';
import {
  emptySalesInvoiceValues,
  linesFromBillable,
  toSalesInvoiceFormValues,
  toSalesInvoiceInput,
  type SalesInvoiceLineValues,
} from './sales-invoice-form';
import { SalesInvoiceCreatePage, SalesInvoiceEditPage } from './SalesInvoiceFormPage';
import { SalesInvoiceViewPage } from './SalesInvoiceViewPage';

const DC_ID = '2b3c4d5e-6f7a-4b8c-9d0e-1f2a3b4c5d6e';
const DC_LINE_ID = '6f7a8b9c-0d1e-4f2a-8b3c-4d5e6f7a8b9c';

/** Ordered in boxes at 100.00: a price that is not exact per piece. */
const PER_BOX = { sourceRate: '100.00', sourceUomFactor: '12.000' };
const PER_PIECE = { sourceRate: '10.55', sourceUomFactor: '1.000' };
/** Challan line units with `rate`, the source price already converted to that unit by the API. */
const CHALLAN_IN_BOXES = { ...IN_BOX, ...PER_BOX, rate: '100.00' };
const CHALLAN_IN_PIECES = { ...IN_PCS, ...PER_BOX, rate: '8.33' };

type UnitAndPrice = Pick<
  SalesInvoiceBillableLine,
  'enteredUom' | 'uomFactor' | 'rate' | 'sourceRate' | 'sourceUomFactor'
>;

/** A challan of 24 pieces with `billableQty` of them left to invoice. */
const billable = (billableQty: string, unitAndPrice: UnitAndPrice): SalesInvoiceBillable => ({
  deliveryChallan: {
    id: DC_ID,
    number: 'DCH-1226-0003',
    documentDate: '2026-12-12',
    customer: CUSTOMER,
    salesOrder: null,
  },
  lines: [
    {
      deliveryChallanLineId: DC_LINE_ID,
      item: CLIP,
      ...unitAndPrice,
      deliveredQty: '24.000',
      invoicedQty: String(24 - Number(billableQty)),
      billableQty,
      discountPct: '0.00',
      gstRate: 18,
    },
  ],
});

function prefilled(billableQty: string, unitAndPrice: UnitAndPrice): SalesInvoiceLineValues {
  const [line] = linesFromBillable(billable(billableQty, unitAndPrice));
  if (line === undefined) throw new Error('No line was filled.');
  return line;
}
/** The rate the form suggests when this line is switched to the unit of `uomFactor`. */
function rateIn(line: SalesInvoiceLineValues, uomFactor: string): string {
  if (line.rateBasis === null) throw new Error('The rate is not a suggestion.');
  return prefillRateValues(line.rateBasis, uomFactor).rate;
}

const DRAFT: SalesInvoice = {
  id: '4d5e6f7a-8b9c-4d0e-9f1a-2b3c4d5e6f7a',
  number: null,
  documentDate: '2026-12-13',
  notes: null,
  createdAt: '2026-12-13T10:00:00.000Z',
  updatedAt: '2026-12-13T10:00:00.000Z',
  postedAt: null,
  cancelledAt: null,
  status: 'DRAFT',
  customer: CUSTOMER,
  salesOrder: null,
  deliveryChallans: [{ id: DC_ID, number: 'DCH-1226-0003' }],
  dueDate: null,
  paymentTerm: null,
  ...CLIP_TOTALS,
  paidAmount: '0.00',
  balance: '254.88',
  paymentStatus: 'UNPAID',
  lines: [{ ...BOX_LINE, deliveryChallanLineId: DC_LINE_ID }],
};

const routes: RouteObject[] = [
  { path: '/sales/invoices/new', element: <SalesInvoiceCreatePage /> },
  { path: '/sales/invoices/:id', element: <SalesInvoiceViewPage /> },
  { path: '/sales/invoices/:id/edit', element: <SalesInvoiceEditPage /> },
];
/** No customer rights: the new invoice waits for nothing but the challan. */
const render = (url: string, fill: (client: QueryClient) => void) =>
  renderPage(
    url,
    testSession(['sales.invoice.view', 'sales.invoice.create', 'sales.invoice.edit']),
    routes,
    fill,
  );
const withDraft = (client: QueryClient) => {
  client.setQueryData(salesInvoiceApi.keys.detail(DRAFT.id), DRAFT);
};
const openFromChallan = (data: SalesInvoiceBillable) =>
  render(salesInvoicePaths.createFromChallan(DC_ID), (client) => {
    client.setQueryData(billableQuery(DC_ID).queryKey, data);
  });

describe('challan in boxes → invoice', () => {
  it('whole boxes left: in boxes, at the price per box', () => {
    expect(prefilled('24.000', CHALLAN_IN_BOXES)).toEqual({
      itemId: CLIP.id,
      qty: '2',
      uomId: BOX.id,
      rate: '100.00',
      rateBasis: { rate: '100.00', uomFactor: '12.000' },
      discountPct: '0.00',
      gstRate: '18',
      deliveryChallanLineId: DC_LINE_ID,
    });
  });

  it('a part box left: in pieces, at the price per piece', () => {
    const line = prefilled('5.000', CHALLAN_IN_BOXES);
    expect(line).toMatchObject({ qty: '5.000', uomId: null, rate: '8.33' });
    expect(rateIn(line, '12.000')).toBe('100.00');
  });

  it('saving the prefilled invoice sends the unit and rate, not where the rate came from', () => {
    const values = emptySalesInvoiceValues('2026-12-13', billable('24.000', CHALLAN_IN_BOXES));
    const input = toSalesInvoiceInput(values);
    expect(input.lines).toEqual([
      {
        itemId: CLIP.id,
        qty: '2',
        uomId: BOX.id,
        rate: '100.00',
        discountPct: '0.00',
        gstRate: '18',
        deliveryChallanLineId: DC_LINE_ID,
      },
    ]);
    expect(salesInvoiceInputSchema.safeParse(input).success).toBe(true);
  });
});

describe('rate when the order and the challan are in different units', () => {
  it('order in boxes, challan in pieces: per piece, and exact again when switched to boxes', () => {
    const line = prefilled('24.000', CHALLAN_IN_PIECES);
    expect(line).toMatchObject({ qty: '24.000', uomId: null, rate: '8.33' });
    // From the rounded 8.33 it would be 99.96.
    expect(rateIn(line, '12.000')).toBe('100.00');
  });

  it('order in pieces, challan in boxes: twelve times the piece price', () => {
    const line = prefilled('24.000', { ...IN_BOX, ...PER_PIECE, rate: '126.60' });
    expect(line).toMatchObject({ qty: '2', uomId: BOX.id, rate: '126.60' });
    expect(rateIn(line, '1.000')).toBe('10.55');
  });

  it('order in pieces, challan in boxes, a part box left: the piece price itself', () => {
    const line = prefilled('5.000', { ...IN_BOX, ...PER_PIECE, rate: '126.60' });
    expect(line).toMatchObject({ qty: '5.000', uomId: null, rate: '10.55' });
  });
});

describe('sales invoice in boxes: a saved draft', () => {
  it('edits and sends the quantity as entered', () => {
    const line = {
      itemId: CLIP.id,
      qty: '2.000',
      uomId: BOX.id,
      rate: '120.00',
      discountPct: '10.00',
      gstRate: '18',
      deliveryChallanLineId: DC_LINE_ID,
    };
    const values = toSalesInvoiceFormValues(DRAFT);
    expect(values.lines).toEqual([{ ...line, rateBasis: { rate: '120.00', uomFactor: '12.000' } }]);
    expect(toSalesInvoiceInput(values).lines).toEqual([line]);
  });
});

describe('sales invoice in boxes: pages', () => {
  it('View shows the entered quantity, the pieces, the rate per box and the saved totals', () => {
    const text = pageText(render(salesInvoicePaths.view(DRAFT.id), withDraft));
    expect(text).toContain('Pipe clip 2 BOX = 24 PCS 120.00 per BOX 10.00 18% 216.00 254.88');
    expect(text).toContain('Taxable value 216.00 CGST 19.44 SGST 19.44 Grand total 254.88');
  });

  it('Edit opens in boxes and previews the amount per box', () => {
    const html = render(salesInvoicePaths.edit(DRAFT.id), withDraft);
    expect(html).toContain('value="2.000"');
    expect(html).toContain('aria-label="Unit, line 1"');
    const text = pageText(html);
    expect(text).toContain('= 24 PCS');
    expect(text).toContain('per BOX');
    expect(text).toContain('Grand total (preview) 254.88');
  });

  it('a part box opens in pieces, with what is left in pieces and a rate per piece', () => {
    const html = openFromChallan(billable('5.000', CHALLAN_IN_BOXES));
    expect(html).toContain('value="5.000"');
    expect(html).toContain('value="8.33"');
    const text = pageText(html);
    expect(text).toContain('Pipe clip DCH-1226-0003 5 PCS');
    expect(text).toContain('per PCS');
    // 5 × 8.33 = 41.65, plus 18% GST.
    expect(text).toContain('Grand total (preview) 49.15');
  });

  it('whole boxes open in BOX, with what is left still in pieces', () => {
    const html = openFromChallan(billable('24.000', CHALLAN_IN_BOXES));
    expect(html).toContain('value="2"');
    expect(html).toContain('value="100.00"');
    const text = pageText(html);
    expect(text).toContain('Pipe clip DCH-1226-0003 24 PCS = 24 PCS');
    expect(text).toContain('per BOX');
  });
});
