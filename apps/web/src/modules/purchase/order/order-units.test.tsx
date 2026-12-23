/** Purchase order with a line in the item's second unit: form values, body, form and View page. */
import type { RouteObject } from 'react-router';
import { describe, expect, it } from 'vitest';
import { documentFormErrors } from '@/components/document/document-errors';
import {
  pageText,
  renderPage,
  testSession,
} from '@/components/document/document-screen-test-utils';
import { BOX, NAIL, NAIL_ITEM } from '@/components/document/line-unit-test-data';
import { ApiError } from '@/core/api/api-error';
import { itemApi } from '@/modules/masters/item/item.api';
import { BOX_ORDER, BOX_ORDER_DRAFT } from '../purchase-unit-test-data';
import {
  PURCHASE_ORDER_HEADER_FIELDS,
  PURCHASE_ORDER_LINE_FIELDS,
  toPurchaseOrderFormValues,
  toPurchaseOrderInput,
} from './order-form';
import { purchaseOrderApi } from './order.api';
import { PurchaseOrderEditPage } from './PurchaseOrderFormPage';
import { PurchaseOrderViewPage } from './PurchaseOrderViewPage';

describe('purchase order form values in boxes', () => {
  it('edits the quantity as entered, with its unit and the rate per that unit', () => {
    expect(toPurchaseOrderFormValues(BOX_ORDER_DRAFT).lines).toEqual([
      {
        itemId: NAIL.id,
        qty: '2.000',
        uomId: BOX.id,
        rate: '100.00',
        rateBasis: { rate: '100.00', uomFactor: '12.000' },
        discountPct: '0.00',
        gstRate: '18',
      },
    ]);
  });

  it('sends the unit, and never what the form keeps for itself', () => {
    expect(toPurchaseOrderInput(toPurchaseOrderFormValues(BOX_ORDER_DRAFT)).lines).toEqual([
      {
        itemId: NAIL.id,
        qty: '2.000',
        uomId: BOX.id,
        rate: '100.00',
        discountPct: '0.00',
        gstRate: '18',
      },
    ]);
  });

  it("puts the server's message about the unit on the unit cell", () => {
    const error = new ApiError(400, 'validation_failed', 'Check the highlighted fields.', {
      fields: [{ path: 'lines.0.uomId', message: 'Choose a unit of this item.' }],
    });
    const { fields } = documentFormErrors(error, {
      header: PURCHASE_ORDER_HEADER_FIELDS,
      lineFields: PURCHASE_ORDER_LINE_FIELDS,
      lineCount: 1,
    });
    expect(fields).toEqual({ 'lines[0].uomId': 'Choose a unit of this item.' });
  });
});

describe('purchase order screens in boxes', () => {
  const routes: RouteObject[] = [
    { path: '/purchase/orders/:id', element: <PurchaseOrderViewPage /> },
    { path: '/purchase/orders/:id/edit', element: <PurchaseOrderEditPage /> },
  ];

  it('the View page shows boxes with pieces and the rate per box; received stays in pieces', () => {
    const html = renderPage(
      `/purchase/orders/${BOX_ORDER.id}`,
      testSession(['purchase.order.view']),
      routes,
      (client) => {
        client.setQueryData(purchaseOrderApi.keys.detail(BOX_ORDER.id), BOX_ORDER);
      },
    );
    // Ordered, received, pending, rate.
    expect(pageText(html)).toContain('2 BOX = 24 PCS 12 PCS 12 PCS 100.00 per BOX');
  });

  it('a draft opens in boxes, also after the item got another box size', () => {
    const html = renderPage(
      `/purchase/orders/${BOX_ORDER_DRAFT.id}/edit`,
      testSession([], true),
      routes,
      (client) => {
        client.setQueryData(purchaseOrderApi.keys.detail(BOX_ORDER_DRAFT.id), BOX_ORDER_DRAFT);
        client.setQueryData(itemApi.keys.detail(NAIL.id), {
          ...NAIL_ITEM,
          secondUomFactor: '10.000',
        });
      },
    );
    expect(html).toContain('id="lines[0].uomId"');
    expect(html).toContain('value="2.000"');
    expect(html).toContain('= 24 PCS');
    expect(html).toContain('per BOX');
    // The preview is boxes × rate per box, plus 18%.
    expect(html).toContain('236.00');
  });
});
