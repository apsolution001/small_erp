/**
 * A sales order line entered in the item's second unit (BOX of 12, stock in PCS): copied from the
 * quotation as it is, sent as entered, and shown with delivered and pending in pieces.
 */
import { salesOrderInputSchema, type Quotation, type SalesOrder } from '@erp/shared';
import type { RouteObject } from 'react-router';
import { describe, expect, it } from 'vitest';
import {
  pageText,
  renderPage,
  testSession,
} from '@/components/document/document-screen-test-utils';
import { quotationApi } from '../quotation/quotation.api';
import {
  BOX,
  BOX_LINE,
  CLIP,
  DRAFT_BOX_ORDER,
  DRAFT_PCS_ORDER,
  PARTLY_DELIVERED_BOX_ORDER,
  PCS_LINE,
  SENT_BOX_QUOTATION,
} from '../second-unit-test-data';
import {
  emptySalesOrderValues,
  linesFromQuotation,
  toSalesOrderFormValues,
  toSalesOrderInput,
  unlinkLines,
} from './sales-order-form';
import { salesOrderApi } from './sales-order.api';
import { SalesOrderEditPage } from './SalesOrderFormPage';
import { SalesOrderViewPage } from './SalesOrderViewPage';

const IN_BOXES = {
  itemId: CLIP.id,
  qty: '2.000',
  uomId: BOX.id,
  rate: '120.00',
  discountPct: '10.00',
  gstRate: '18',
  quotationLineId: BOX_LINE.id,
};

const routes: RouteObject[] = [
  { path: '/sales/orders/:id', element: <SalesOrderViewPage /> },
  { path: '/sales/orders/:id/edit', element: <SalesOrderEditPage /> },
];
/** `quotation`: the order's own quotation, when its record is already loaded. */
const open = (order: SalesOrder, page: '' | '/edit' = '', quotation?: Quotation) =>
  renderPage(`/sales/orders/${order.id}${page}`, testSession([], true), routes, (client) => {
    client.setQueryData(salesOrderApi.keys.detail(order.id), order);
    if (quotation) client.setQueryData(quotationApi.keys.detail(quotation.id), quotation);
  });

describe('quotation in boxes → sales order', () => {
  it('copies the entered quantity, unit and rate as they are', () => {
    expect(linesFromQuotation(SENT_BOX_QUOTATION)).toEqual([
      { ...IN_BOXES, rateBasis: { rate: '120.00', uomFactor: '12.000' } },
    ]);
  });

  it('saving the prefilled order sends exactly those, linked to the quotation line', () => {
    const input = toSalesOrderInput(emptySalesOrderValues('2026-12-10', SENT_BOX_QUOTATION));
    expect(input.lines).toEqual([IN_BOXES]);
    expect(salesOrderInputSchema.safeParse(input).success).toBe(true);
  });

  it('a quotation in pieces stays in pieces', () => {
    const quotation: Quotation = { ...SENT_BOX_QUOTATION, lines: [PCS_LINE] };
    expect(linesFromQuotation(quotation)).toMatchObject([
      { qty: '24.000', uomId: null, rate: '10.00' },
    ]);
  });
});

describe('sales order in boxes: form values and request body', () => {
  it('edits and sends the quantity as entered', () => {
    const values = toSalesOrderFormValues(DRAFT_BOX_ORDER);
    expect(values.lines).toEqual([
      { ...IN_BOXES, rateBasis: { rate: '120.00', uomFactor: '12.000' } },
    ]);
    expect(toSalesOrderInput(values).lines).toEqual([IN_BOXES]);
  });

  it('a line taken off its quotation keeps its unit and rate', () => {
    const lines = unlinkLines(toSalesOrderFormValues(DRAFT_BOX_ORDER).lines);
    expect(lines).toMatchObject([{ ...IN_BOXES, quotationLineId: null }]);
  });
});

describe('sales order in boxes: pages', () => {
  it('View shows ordered in boxes, delivered and pending in pieces, the rate per box', () => {
    expect(pageText(open(PARTLY_DELIVERED_BOX_ORDER))).toContain(
      'Pipe clip 2 BOX = 24 PCS 5 PCS 0 PCS 19 PCS 120.00 per BOX 10.00 18% 216.00 254.88',
    );
  });

  it('View counts subtotal and discount from the entered quantity', () => {
    expect(pageText(open(PARTLY_DELIVERED_BOX_ORDER))).toContain(
      'Subtotal 240.00 Discount -24.00 Taxable value 216.00 CGST 19.44 SGST 19.44 Grand total 254.88',
    );
  });

  it('Edit opens in boxes, notes the pieces and previews the amount per box', () => {
    const html = open(DRAFT_BOX_ORDER, '/edit');
    expect(html).toContain('value="2.000"');
    expect(html).toContain('aria-label="Unit, line 1"');
    const text = pageText(html);
    expect(text).toContain('= 24 PCS');
    expect(text).toContain('per BOX');
    expect(text).toContain('Grand total (preview) 254.88');
  });

  it('Edit offers the box of its quotation line to a line entered in pieces', () => {
    const html = open(DRAFT_PCS_ORDER, '/edit', SENT_BOX_QUOTATION);
    expect(html).toContain('value="24.000"');
    expect(html).toContain('aria-label="Unit, line 1"');
    expect(pageText(html)).toContain('per PCS');
    // Nothing else on the page knows of a box: without the quotation there is no choice.
    expect(open(DRAFT_PCS_ORDER, '/edit')).not.toContain('aria-label="Unit, line 1"');
  });
});
