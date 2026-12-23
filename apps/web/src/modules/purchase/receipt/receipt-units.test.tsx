/** Goods receipt in the item's second unit: lines from a PO, form values, body and pages. */
import type { RouteObject } from 'react-router';
import { describe, expect, it } from 'vitest';
import {
  pageText,
  renderPage,
  testSession,
} from '@/components/document/document-screen-test-utils';
import { BOX, IN_BOXES, NAIL, NAIL_ITEM } from '@/components/document/line-unit-test-data';
import { optionsQuery } from '@/core/options/options';
import { itemApi } from '@/modules/masters/item/item.api';
import { warehouseApi } from '@/modules/masters/warehouse/warehouse.api';
import { purchaseOrderPendingQuery } from '../order/order.api';
import {
  BOX_ORDER,
  BOX_RECEIPT,
  BOX_RECEIPT_DRAFT,
  PO_LINE_ID,
  WAREHOUSE,
} from '../purchase-unit-test-data';
import { GoodsReceiptCreatePage } from './GoodsReceiptFormPage';
import { GoodsReceiptViewPage } from './GoodsReceiptViewPage';
import { goodsReceiptApi } from './receipt.api';
import {
  GOODS_RECEIPT_LINE_FIELDS,
  linesFromPending,
  toGoodsReceiptFormValues,
  toGoodsReceiptInput,
  unlinkLines,
  type PurchaseOrderPending,
} from './receipt-form';

/** What is left of a PO line made in boxes of 12. */
function pendingOf(pendingQty: string): PurchaseOrderPending {
  return {
    purchaseOrder: BOX_ORDER,
    lines: [
      {
        purchaseOrderLineId: PO_LINE_ID,
        item: NAIL,
        pendingQty,
        ...IN_BOXES,
        rate: '100.00',
        discountPct: '0.00',
        gstRate: 18,
      },
    ],
  };
}

describe('GRN lines from a PO in boxes', () => {
  it('are in boxes while whole boxes are left', () => {
    expect(linesFromPending(pendingOf('24.000'))).toEqual([
      { itemId: NAIL.id, qty: '2', uomId: BOX.id, purchaseOrderLineId: PO_LINE_ID, binId: '' },
    ]);
  });

  it('are in pieces for a part box', () => {
    expect(linesFromPending(pendingOf('5.000'))).toEqual([
      { itemId: NAIL.id, qty: '5.000', uomId: null, purchaseOrderLineId: PO_LINE_ID, binId: '' },
    ]);
  });
});

describe('goods receipt form values in boxes', () => {
  it('edits and sends the quantity as entered, with its unit', () => {
    const values = toGoodsReceiptFormValues(BOX_RECEIPT_DRAFT);
    expect(values.lines).toEqual([
      { itemId: NAIL.id, qty: '2.000', uomId: BOX.id, purchaseOrderLineId: PO_LINE_ID, binId: '' },
    ]);
    expect(toGoodsReceiptInput(values).lines).toEqual([
      {
        itemId: NAIL.id,
        qty: '2.000',
        uomId: BOX.id,
        purchaseOrderLineId: PO_LINE_ID,
        binId: null,
      },
    ]);
  });

  it('keeps the unit when the PO is taken off', () => {
    const { lines } = toGoodsReceiptFormValues(BOX_RECEIPT_DRAFT);
    expect(unlinkLines(lines)).toMatchObject([
      { qty: '2.000', uomId: BOX.id, purchaseOrderLineId: null },
    ]);
  });

  it('has a cell for a server message on the unit', () => {
    expect(GOODS_RECEIPT_LINE_FIELDS).toContain('uomId');
  });
});

describe('goods receipt screens in boxes', () => {
  const routes: RouteObject[] = [
    { path: '/purchase/receipts/new', element: <GoodsReceiptCreatePage /> },
    { path: '/purchase/receipts/:id', element: <GoodsReceiptViewPage /> },
  ];

  it('the View page shows boxes with pieces; returned stays in pieces', () => {
    const html = renderPage(
      `/purchase/receipts/${BOX_RECEIPT.id}`,
      testSession(['purchase.receipt.view']),
      routes,
      (client) => {
        client.setQueryData(goodsReceiptApi.keys.detail(BOX_RECEIPT.id), BOX_RECEIPT);
      },
    );
    expect(pageText(html)).toContain('2 BOX = 24 PCS 0 PCS');
  });

  /** The new GRN page opened from the PO; the item's box now holds 10, the PO's holds 12. */
  function openFromOrder(pendingQty: string): string {
    return renderPage(
      `/purchase/receipts/new?purchaseOrderId=${BOX_ORDER.id}`,
      testSession([], true),
      routes,
      (client) => {
        const warehouses = { items: [{ ...WAREHOUSE, isActive: true }], truncated: false };
        for (const query of [optionsQuery('', null), optionsQuery('', WAREHOUSE.id)]) {
          client.setQueryData([...warehouseApi.options.key, query], warehouses);
        }
        client.setQueryData(
          purchaseOrderPendingQuery(BOX_ORDER.id).queryKey,
          pendingOf(pendingQty),
        );
        client.setQueryData(itemApi.keys.detail(NAIL.id), {
          ...NAIL_ITEM,
          secondUomFactor: '10.000',
        });
      },
    );
  }

  it("opened from the PO: whole boxes, in the PO's box size", () => {
    const html = openFromOrder('12.000');
    expect(html).toContain('id="lines[0].uomId"');
    expect(html).toContain('value="1"');
    expect(html).toContain('= 12 PCS');
  });

  it('opened from the PO with a part box: pieces, and the box can still be chosen', () => {
    const html = openFromOrder('5.000');
    expect(html).toContain('id="lines[0].uomId"');
    expect(html).toContain('value="5.000"');
    expect(html).not.toContain('id="lines[0].qty-note"');
    expect(pageText(html)).toContain('5 PCS');
  });
});
