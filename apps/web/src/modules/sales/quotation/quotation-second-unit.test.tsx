/**
 * A quotation line entered in the item's second unit (BOX of 12, stock in PCS): form values, the
 * request body, and what the View and Edit pages show.
 */
import { quotationInputSchema, type Quotation } from '@erp/shared';
import type { RouteObject } from 'react-router';
import { describe, expect, it } from 'vitest';
import {
  pageText,
  renderPage,
  testSession,
} from '@/components/document/document-screen-test-utils';
import {
  BOX,
  CLIP,
  DRAFT_BOX_QUOTATION,
  PCS_LINE,
  SENT_BOX_QUOTATION,
} from '../second-unit-test-data';
import { toQuotationFormValues, toQuotationInput } from './quotation-form';
import { quotationApi } from './quotation.api';
import { QuotationEditPage } from './QuotationFormPage';
import { QuotationViewPage } from './QuotationViewPage';

const DRAFT_IN_PCS: Quotation = { ...DRAFT_BOX_QUOTATION, lines: [PCS_LINE] };

const routes: RouteObject[] = [
  { path: '/sales/quotations/:id', element: <QuotationViewPage /> },
  { path: '/sales/quotations/:id/edit', element: <QuotationEditPage /> },
];
const open = (quotation: Quotation, page: '' | '/edit' = '') =>
  renderPage(
    `/sales/quotations/${quotation.id}${page}`,
    testSession([], true),
    routes,
    (client) => {
      client.setQueryData(quotationApi.keys.detail(quotation.id), quotation);
    },
  );

describe('quotation in boxes: form values and request body', () => {
  it('edits the quantity as entered, not the main-unit one', () => {
    expect(toQuotationFormValues(DRAFT_BOX_QUOTATION).lines).toEqual([
      {
        itemId: CLIP.id,
        qty: '2.000',
        uomId: BOX.id,
        rate: '120.00',
        rateBasis: { rate: '120.00', uomFactor: '12.000' },
        discountPct: '10.00',
        gstRate: '18',
      },
    ]);
  });

  it('sends the entered quantity and unit, and nothing the API works out itself', () => {
    const input = toQuotationInput(toQuotationFormValues(DRAFT_BOX_QUOTATION));
    expect(input.lines).toEqual([
      {
        itemId: CLIP.id,
        qty: '2.000',
        uomId: BOX.id,
        rate: '120.00',
        discountPct: '10.00',
        gstRate: '18',
      },
    ]);
    expect(quotationInputSchema.safeParse(input).success).toBe(true);
  });

  it('the same item entered in pieces is sent without a unit', () => {
    const input = toQuotationInput(toQuotationFormValues(DRAFT_IN_PCS));
    expect(input.lines).toMatchObject([{ qty: '24.000', uomId: null, rate: '10.00' }]);
  });
});

describe('quotation in boxes: pages', () => {
  it('View shows the entered quantity, the main-unit one and the rate per box', () => {
    expect(pageText(open(SENT_BOX_QUOTATION))).toContain(
      '1 ITEM-0009 — Pipe clip 2 BOX = 24 PCS 120.00 per BOX 10.00 18% 216.00 254.88',
    );
  });

  it('View counts subtotal and discount from the entered quantity', () => {
    expect(pageText(open(SENT_BOX_QUOTATION))).toContain(
      'Subtotal 240.00 Discount -24.00 Taxable value 216.00 CGST 19.44 SGST 19.44 Grand total 254.88',
    );
  });

  it('View names no other unit for a line in pieces', () => {
    const text = pageText(open(DRAFT_IN_PCS));
    expect(text).toContain('Pipe clip 24 PCS 10.00 10.00 18% 216.00 254.88');
    expect(text).toContain('Subtotal 240.00 Discount -24.00');
    expect(text).not.toContain('= 24 PCS');
  });

  it('Edit opens in boxes, notes the pieces and previews the amount per box', () => {
    const html = open(DRAFT_BOX_QUOTATION, '/edit');
    expect(html).toContain('value="2.000"');
    expect(html).toContain('value="120.00"');
    expect(html).toContain('aria-label="Unit, line 1"');
    const text = pageText(html);
    expect(text).toContain('= 24 PCS');
    expect(text).toContain('per BOX');
    expect(text).toContain('Subtotal 240.00 Discount -24.00 Taxable value 216.00');
    expect(text).toContain('Grand total (preview) 254.88');
  });
});
