/** Purchase return in the item's second unit: rows from a GRN, form values, body and pages. */
import type { RouteObject } from 'react-router';
import { describe, expect, it } from 'vitest';
import {
  pageText,
  renderPage,
  testSession,
} from '@/components/document/document-screen-test-utils';
import { BOX, IN_BOXES, NAIL } from '@/components/document/line-unit-test-data';
import { BOX_RECEIPT, BOX_RETURN, GRN_LINE_ID } from '../purchase-unit-test-data';
import { PurchaseReturnCreatePage } from './PurchaseReturnFormPage';
import { PurchaseReturnViewPage } from './PurchaseReturnViewPage';
import { purchaseReturnApi, returnableQuery, type GoodsReceiptReturnable } from './return.api';
import {
  linesFromReturnable,
  PURCHASE_RETURN_LINE_FIELDS,
  toPurchaseReturnFormValues,
  toPurchaseReturnSubmission,
} from './return-form';

/** What can still go back of a GRN line received in boxes of 12. */
function returnableOf(returnableQty: string): GoodsReceiptReturnable {
  return {
    goodsReceipt: BOX_RECEIPT,
    lines: [{ goodsReceiptLineId: GRN_LINE_ID, item: NAIL, bin: null, returnableQty, ...IN_BOXES }],
  };
}
const row = (qty: string, uomId: string | null) => ({
  itemId: NAIL.id,
  qty,
  uomId,
  goodsReceiptLineId: GRN_LINE_ID,
  binId: '',
});

describe('return rows from a GRN in boxes', () => {
  it('start empty: in boxes while whole boxes are left, in pieces for a part box', () => {
    expect(linesFromReturnable(returnableOf('24.000'))).toEqual([row('', BOX.id)]);
    expect(linesFromReturnable(returnableOf('5.000'))).toEqual([row('', null)]);
  });
});

describe('purchase return form values in boxes', () => {
  it("a draft keeps its own quantity and unit, whatever the GRN's row would suggest", () => {
    const saved = [row('2.000', BOX.id)];
    expect(toPurchaseReturnFormValues(BOX_RETURN, returnableOf('24.000')).lines).toEqual(saved);
    expect(toPurchaseReturnFormValues(BOX_RETURN, returnableOf('5.000')).lines).toEqual(saved);
    // No longer returnable, or the GRN can't be read.
    expect(toPurchaseReturnFormValues(BOX_RETURN, undefined).lines).toEqual(saved);
  });

  it('sends the quantity as entered, with its unit', () => {
    const values = toPurchaseReturnFormValues(BOX_RETURN, returnableOf('24.000'));
    expect(toPurchaseReturnSubmission(values).input.lines).toEqual([
      { goodsReceiptLineId: GRN_LINE_ID, qty: '2.000', uomId: BOX.id, binId: null },
    ]);
  });

  it('has a cell for a server message on the unit', () => {
    expect(PURCHASE_RETURN_LINE_FIELDS).toContain('uomId');
  });
});

describe('purchase return screens in boxes', () => {
  const routes: RouteObject[] = [
    { path: '/purchase/returns/new', element: <PurchaseReturnCreatePage /> },
    { path: '/purchase/returns/:id', element: <PurchaseReturnViewPage /> },
  ];

  it('the View page shows boxes with pieces', () => {
    const html = renderPage(
      `/purchase/returns/${BOX_RETURN.id}`,
      testSession(['purchase.return.view']),
      routes,
      (client) => {
        client.setQueryData(purchaseReturnApi.keys.detail(BOX_RETURN.id), BOX_RETURN);
      },
    );
    expect(pageText(html)).toContain('2 BOX = 24 PCS');
  });

  it.each(['24.000', '5.000'])(
    'opened from the GRN with %s pieces left: the unit can be chosen without reading items',
    (returnableQty) => {
      const html = renderPage(
        `/purchase/returns/new?goodsReceiptId=${BOX_RECEIPT.id}`,
        testSession(['purchase.return.create', 'purchase.receipt.view']),
        routes,
        (client) => {
          client.setQueryData(
            returnableQuery(BOX_RECEIPT.id).queryKey,
            returnableOf(returnableQty),
          );
        },
      );
      expect(html).toContain('id="lines[0].uomId"');
      expect(pageText(html)).toContain(`${String(Number(returnableQty))} PCS`);
    },
  );
});
