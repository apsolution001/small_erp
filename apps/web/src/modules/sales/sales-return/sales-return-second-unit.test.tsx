/**
 * A sales return of goods delivered in the item's second unit (BOX of 12, stock in PCS): the unit
 * each row starts in, the limit shown in pieces, the request body, and what the View page shows.
 */
import { salesReturnInputSchema, type DeliveryChallan, type SalesReturn } from '@erp/shared';
import type { QueryClient } from '@tanstack/react-query';
import type { RouteObject } from 'react-router';
import { describe, expect, it } from 'vitest';
import {
  pageText,
  renderPage,
  testSession,
} from '@/components/document/document-screen-test-utils';
import { CUSTOMER } from '../sales-test-data';
import { BOX, CLIP, IN_BOX } from '../second-unit-test-data';
import { SalesReturnCreatePage, SalesReturnEditPage } from './SalesReturnFormPage';
import { SalesReturnViewPage } from './SalesReturnViewPage';
import {
  returnableQuery,
  salesReturnApi,
  type DeliveryChallanReturnable,
} from './sales-return.api';
import {
  emptySalesReturnValues,
  toFormLineErrors,
  toSalesReturnFormValues,
  toSalesReturnSubmission,
} from './sales-return-form';

const CHALLAN_ID = '4d5e6f7a-8b9c-4d0e-9f1a-2b3c4d5e6f7a';
const WHOLE_LINE = '7a8b9c0d-1e2f-4a3b-8c4d-5e6f7a8b9c0d';
const PART_LINE = '8a9b0c1d-2e3f-4a4b-9c5d-6e7f8a9b0c1d';
const WAREHOUSE = { id: '6c7d8e9f-0a1b-4c2d-9e3f-4a5b6c7d8e9f', code: 'MAIN', name: 'Main store' };
const META = {
  documentDate: '2026-12-12',
  notes: null,
  createdAt: '2026-12-12T10:00:00.000Z',
  updatedAt: '2026-12-12T10:00:00.000Z',
  postedAt: '2026-12-12T11:00:00.000Z',
  cancelledAt: null,
};

const CHALLAN: Omit<DeliveryChallan, 'lines'> = {
  ...META,
  id: CHALLAN_ID,
  number: 'DCH-1226-0003',
  status: 'POSTED',
  customer: CUSTOMER,
  salesOrder: null,
  warehouse: WAREHOUSE,
  vehicleNo: null,
  transporter: null,
};
/** Two lines delivered in boxes: 2 boxes, and 17 pieces of 2 boxes, can still come back. */
const RETURNABLE: DeliveryChallanReturnable = {
  deliveryChallan: CHALLAN,
  lines: [
    {
      deliveryChallanLineId: WHOLE_LINE,
      item: CLIP,
      bin: null,
      returnableQty: '24.000',
      ...IN_BOX,
    },
    { deliveryChallanLineId: PART_LINE, item: CLIP, bin: null, returnableQty: '17.000', ...IN_BOX },
  ],
};
const POSTED: SalesReturn = {
  ...META,
  id: 'e1f2a3b4-c5d6-4e7f-8a9b-0c1d2e3f4a5b',
  number: 'SRT-1226-0001',
  status: 'POSTED',
  customer: CUSTOMER,
  deliveryChallan: { id: CHALLAN_ID, number: 'DCH-1226-0003' },
  warehouse: WAREHOUSE,
  reason: 'Damaged',
  lines: [
    {
      id: 'f1a2b3c4-d5e6-4f7a-8b9c-0d1e2f3a4b5c',
      lineNo: 1,
      item: CLIP,
      bin: null,
      qty: '12.000',
      enteredQty: '1.000',
      ...IN_BOX,
      deliveryChallanLineId: PART_LINE,
    },
  ],
};
const DRAFT: SalesReturn = { ...POSTED, number: null, status: 'DRAFT', postedAt: null };

const routes: RouteObject[] = [
  { path: '/sales/returns/new', element: <SalesReturnCreatePage /> },
  { path: '/sales/returns/:id', element: <SalesReturnViewPage /> },
  { path: '/sales/returns/:id/edit', element: <SalesReturnEditPage /> },
];
const render = (url: string, record?: SalesReturn) =>
  renderPage(url, testSession([], true), routes, (client: QueryClient) => {
    client.setQueryData(returnableQuery(CHALLAN_ID).queryKey, RETURNABLE);
    if (record) client.setQueryData(salesReturnApi.keys.detail(record.id), record);
  });

describe('return of goods delivered in boxes: form values', () => {
  it('a row starts in boxes when whole boxes are left, else in pieces; the quantity is empty', () => {
    expect(emptySalesReturnValues('2026-12-14', RETURNABLE).lines).toEqual([
      {
        itemId: CLIP.id,
        qty: '',
        uomId: BOX.id,
        deliveryChallanLineId: WHOLE_LINE,
        binId: '',
      },
      { itemId: CLIP.id, qty: '', uomId: null, deliveryChallanLineId: PART_LINE, binId: '' },
    ]);
  });

  it('a draft keeps the unit it was entered in, also where only a part box is left', () => {
    expect(toSalesReturnFormValues(DRAFT, RETURNABLE).lines).toMatchObject([
      { qty: '', uomId: BOX.id, deliveryChallanLineId: WHOLE_LINE },
      { qty: '1.000', uomId: BOX.id, deliveryChallanLineId: PART_LINE },
    ]);
    // Its challan line is not returnable any more: the draft's line is kept as entered.
    expect(toSalesReturnFormValues(DRAFT, undefined).lines).toMatchObject([
      { qty: '1.000', uomId: BOX.id, deliveryChallanLineId: PART_LINE },
    ]);
  });
});

describe('return of goods delivered in boxes: request body', () => {
  it('sends the entered quantity and unit of the rows being returned', () => {
    const { input } = toSalesReturnSubmission(toSalesReturnFormValues(DRAFT, RETURNABLE));
    expect(input.lines).toEqual([
      { deliveryChallanLineId: PART_LINE, qty: '1.000', uomId: BOX.id, binId: null },
    ]);
    expect(salesReturnInputSchema.safeParse(input).success).toBe(true);
  });

  it('shows a refused unit on the row it is about', () => {
    const { formIndexOf } = toSalesReturnSubmission(toSalesReturnFormValues(DRAFT, RETURNABLE));
    expect(toFormLineErrors({ 'lines[0].uomId': 'Choose a unit.' }, formIndexOf)).toEqual({
      'lines[1].uomId': 'Choose a unit.',
    });
  });
});

describe('return of goods delivered in boxes: pages', () => {
  it('the form shows the limit in pieces and offers both units on every row', () => {
    const html = render(`/sales/returns/new?deliveryChallanId=${CHALLAN_ID}`);
    const text = pageText(html);
    expect(text).toContain('Returnable');
    expect(text).toContain('Pipe clip 24 PCS');
    expect(text).toContain('Pipe clip 17 PCS');
    expect(html).toContain('aria-label="Unit, line 1"');
    expect(html).toContain('aria-label="Unit, line 2"');
  });

  it('Edit opens the draft in boxes with its pieces, next to the limit in pieces', () => {
    const html = render(`/sales/returns/${DRAFT.id}/edit`, DRAFT);
    expect(html).toContain('value="1.000"');
    expect(pageText(html)).toContain('Pipe clip 17 PCS = 12 PCS');
  });

  it('View shows the returned boxes and the pieces that went back into stock', () => {
    expect(pageText(render(`/sales/returns/${POSTED.id}`, POSTED))).toContain(
      '1 ITEM-0009 — Pipe clip 1 BOX = 12 PCS',
    );
  });
});
