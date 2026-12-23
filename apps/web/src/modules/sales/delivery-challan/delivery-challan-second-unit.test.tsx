/**
 * A delivery challan line entered in the item's second unit (BOX of 12, stock in PCS): filled from
 * a sales order for whole boxes and for a part box, sent as entered, and shown with the pieces.
 */
import { deliveryChallanInputSchema, type DeliveryChallan } from '@erp/shared';
import type { QueryClient } from '@tanstack/react-query';
import type { RouteObject } from 'react-router';
import { describe, expect, it } from 'vitest';
import {
  pageText,
  renderPage,
  testSession,
} from '@/components/document/document-screen-test-utils';
import { optionsQuery } from '@/core/options/options';
import { warehouseApi } from '@/modules/masters/warehouse/warehouse.api';
import { CUSTOMER } from '../sales-test-data';
import { BOX, CLIP, IN_BOX, IN_PCS, PARTLY_DELIVERED_BOX_ORDER } from '../second-unit-test-data';
import { NewDeliveryChallan, DeliveryChallanEditPage } from './DeliveryChallanFormPage';
import { DeliveryChallanViewPage } from './DeliveryChallanViewPage';
import {
  deliveryChallanApi,
  deliveryChallanPaths,
  salesOrderPendingQuery,
  type SalesOrderPending,
} from './delivery-challan.api';
import {
  emptyDeliveryChallanValues,
  linesFromPending,
  toDeliveryChallanFormValues,
  toDeliveryChallanInput,
} from './delivery-challan-form';

const ORDER = PARTLY_DELIVERED_BOX_ORDER;
const ORDER_LINE_ID = '5b6a7988-7766-4554-8e3f-2a1b0c9d8e7f';
const WAREHOUSE = { id: '6c7d8e9f-0a1b-4c2d-9e3f-4a5b6c7d8e9f', code: 'MAIN', name: 'Main store' };

/** The order line with this many pieces left; ordered in boxes unless `unit` says otherwise. */
const pending = (pendingQty: string, unit = IN_BOX): SalesOrderPending => ({
  salesOrder: ORDER,
  lines: [
    {
      salesOrderLineId: ORDER_LINE_ID,
      item: CLIP,
      pendingQty,
      ...unit,
      rate: '120.00',
      discountPct: '10.00',
      gstRate: 18,
    },
  ],
});

const POSTED: DeliveryChallan = {
  id: '4d5e6f7a-8b9c-4d0e-9f1a-2b3c4d5e6f7a',
  number: 'DCH-1226-0003',
  documentDate: '2026-12-12',
  notes: null,
  createdAt: '2026-12-12T10:00:00.000Z',
  updatedAt: '2026-12-12T10:00:00.000Z',
  postedAt: '2026-12-12T11:00:00.000Z',
  cancelledAt: null,
  status: 'POSTED',
  customer: CUSTOMER,
  salesOrder: { id: ORDER.id, number: 'SOR-1226-0003' },
  warehouse: WAREHOUSE,
  vehicleNo: null,
  transporter: null,
  lines: [
    {
      id: '7a8b9c0d-1e2f-4a3b-8c4d-5e6f7a8b9c0d',
      lineNo: 1,
      item: CLIP,
      bin: null,
      qty: '24.000',
      enteredQty: '2.000',
      ...IN_BOX,
      returnedQty: '5.000',
      salesOrderLineId: ORDER_LINE_ID,
    },
  ],
};
const DRAFT: DeliveryChallan = { ...POSTED, number: null, status: 'DRAFT', postedAt: null };

const routes: RouteObject[] = [
  { path: '/sales/delivery-challans/:id', element: <DeliveryChallanViewPage /> },
  { path: '/sales/delivery-challans/:id/edit', element: <DeliveryChallanEditPage /> },
];
const render = (url: string, fill: (client: QueryClient) => void) =>
  renderPage(url, testSession([], true), routes, fill);

const withRecord = (challan: DeliveryChallan) => (client: QueryClient) => {
  client.setQueryData(deliveryChallanApi.keys.detail(challan.id), challan);
};

/** The new challan page opened from the order with this much pending. */
const openFromOrder = (order: SalesOrderPending) =>
  renderPage(
    deliveryChallanPaths.createFromOrder(ORDER.id),
    testSession([], true),
    [{ path: '/sales/delivery-challans/new', element: <NewDeliveryChallan fromOrder={order} /> }],
    (client) => {
      const options = { items: [{ ...WAREHOUSE, isActive: true }], truncated: false };
      for (const chosen of [null, WAREHOUSE.id]) {
        client.setQueryData([...warehouseApi.options.key, optionsQuery('', chosen)], options);
      }
      client.setQueryData(salesOrderPendingQuery(ORDER.id).queryKey, order);
    },
  );

describe('sales order in boxes → delivery challan', () => {
  it.each([
    ['all boxes left', '24.000', { qty: '2', uomId: BOX.id }],
    ['one whole box left', '12.000', { qty: '1', uomId: BOX.id }],
    ['a part box left: in pieces', '19.000', { qty: '19.000', uomId: null }],
    ['less than a box left: in pieces', '5.000', { qty: '5.000', uomId: null }],
  ])('%s', (_name, pendingQty, expected) => {
    expect(linesFromPending(pending(pendingQty))).toEqual([
      { itemId: CLIP.id, ...expected, salesOrderLineId: ORDER_LINE_ID, binId: '' },
    ]);
  });

  it('an order in pieces is delivered in pieces, even when whole boxes are left', () => {
    expect(linesFromPending(pending('24.000', IN_PCS))).toMatchObject([
      { qty: '24.000', uomId: null },
    ]);
  });

  it('saving the prefilled challan sends the boxes, linked to the order line', () => {
    const values = emptyDeliveryChallanValues('2026-12-12', WAREHOUSE.id, pending('24.000'));
    const input = toDeliveryChallanInput(values);
    expect(input.lines).toEqual([
      { itemId: CLIP.id, qty: '2', uomId: BOX.id, salesOrderLineId: ORDER_LINE_ID, binId: null },
    ]);
    expect(deliveryChallanInputSchema.safeParse(input).success).toBe(true);
  });

  it('the form shows whole boxes in BOX and what is pending in pieces', () => {
    const html = openFromOrder(pending('24.000'));
    expect(html).toContain('value="2"');
    expect(html).toContain('aria-label="Unit, line 1"');
    // Remaining on SO (now and after this challan), then the note under the quantity.
    expect(pageText(html)).toMatch(/Pipe clip 24 PCS\s*0 PCS after this\s*= 24 PCS/);
  });

  it('the form shows a part box in pieces and still offers the box', () => {
    const html = openFromOrder(pending('19.000'));
    expect(html).toContain('value="19.000"');
    expect(html).toContain('aria-label="Unit, line 1"');
    const text = pageText(html);
    expect(text).toContain('Pipe clip 19 PCS');
    expect(text).not.toContain('= 19 PCS');
  });
});

describe('delivery challan in boxes', () => {
  it('edits and sends the quantity as entered', () => {
    const values = toDeliveryChallanFormValues(DRAFT);
    const line = { itemId: CLIP.id, qty: '2.000', uomId: BOX.id, salesOrderLineId: ORDER_LINE_ID };
    expect(values.lines).toEqual([{ ...line, binId: '' }]);
    expect(toDeliveryChallanInput(values).lines).toEqual([{ ...line, binId: null }]);
  });

  it('View shows delivered in boxes with its pieces, and returned in pieces', () => {
    const html = render(deliveryChallanPaths.view(POSTED.id), withRecord(POSTED));
    expect(pageText(html)).toContain('1 ITEM-0009 — Pipe clip 2 BOX = 24 PCS 5 PCS');
  });

  it('Edit opens in boxes, also before the order’s pending lines are known', () => {
    const html = render(deliveryChallanPaths.edit(DRAFT.id), withRecord(DRAFT));
    expect(html).toContain('value="2.000"');
    expect(html).toContain('aria-label="Unit, line 1"');
    expect(pageText(html)).toContain('= 24 PCS');
  });
});
