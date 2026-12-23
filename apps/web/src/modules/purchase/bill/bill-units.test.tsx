/** Purchase bill in the item's second unit: lines from a GRN with their rate, body and pages. */
import type { GoodsReceipt } from '@erp/shared';
import { QueryClient } from '@tanstack/react-query';
import type { RouteObject } from 'react-router';
import { describe, expect, it } from 'vitest';
import {
  pageText,
  renderPage,
  testSession,
} from '@/components/document/document-screen-test-utils';
import { BOX, inMainUnit, NAIL, NAIL_ITEM } from '@/components/document/line-unit-test-data';
import { itemApi } from '@/modules/masters/item/item.api';
import { BOX_BILL, BOX_ORDER, BOX_RECEIPT, GRN_LINE_ID } from '../purchase-unit-test-data';
import {
  PURCHASE_BILL_LINE_FIELDS,
  toPurchaseBillFormValues,
  toPurchaseBillInput,
} from './bill-form';
import { fetchReceiptLines } from './bill-receipt-lines';
import { goodsReceiptQuery, purchaseBillApi, purchaseOrderQuery } from './bill.api';
import { PurchaseBillEditPage } from './PurchaseBillFormPage';
import { PurchaseBillViewPage } from './PurchaseBillViewPage';

/** The same PO line received as 5 loose pieces. */
const PIECES_RECEIPT: GoodsReceipt = {
  ...BOX_RECEIPT,
  lines: BOX_RECEIPT.lines.map((line) => ({ ...line, ...inMainUnit(NAIL, '5.000') })),
};

describe('bill lines from a GRN', () => {
  /** The lines added for `receipt`; the PO is 100.00 per box, the item 10.00 per piece. */
  async function linesOf(receipt: GoodsReceipt, canReadOrders: boolean) {
    const client = new QueryClient({
      defaultOptions: { queries: { staleTime: Infinity, retry: false } },
    });
    client.setQueryData(goodsReceiptQuery(receipt.id).queryKey, receipt);
    client.setQueryData(purchaseOrderQuery(BOX_ORDER.id).queryKey, BOX_ORDER);
    client.setQueryData(itemApi.keys.detail(NAIL.id), NAIL_ITEM);
    const access = { canReadOrders, canReadItems: true };
    return (await fetchReceiptLines(client, receipt.id, access)).lines;
  }

  it("boxes received on a PO in boxes: the PO's rate per box, unchanged", async () => {
    expect(await linesOf(BOX_RECEIPT, true)).toEqual([
      {
        itemId: NAIL.id,
        qty: '2',
        uomId: BOX.id,
        rate: '100.00',
        rateBasis: { rate: '100.00', uomFactor: '12.000' },
        discountPct: '0.00',
        gstRate: '18',
        goodsReceiptLineId: GRN_LINE_ID,
      },
    ]);
  });

  it("pieces received on a PO in boxes: the PO's rate converted to one piece", async () => {
    expect(await linesOf(PIECES_RECEIPT, true)).toMatchObject([
      {
        qty: '5.000',
        uomId: null,
        rate: '8.33',
        rateBasis: { rate: '100.00', uomFactor: '12.000' },
      },
    ]);
  });

  it("without the PO: the item's price per piece, converted to a box for a line in boxes", async () => {
    expect(await linesOf(BOX_RECEIPT, false)).toMatchObject([
      { qty: '2', uomId: BOX.id, rate: '120.00', rateBasis: { rate: '10.00', uomFactor: '1' } },
    ]);
    expect(await linesOf(PIECES_RECEIPT, false)).toMatchObject([
      { qty: '5.000', uomId: null, rate: '10.00' },
    ]);
  });
});

describe('purchase bill form values in boxes', () => {
  it('edits and sends the quantity as entered, with its unit and rate', () => {
    const values = toPurchaseBillFormValues(BOX_BILL);
    expect(values.lines).toMatchObject([
      {
        qty: '2.000',
        uomId: BOX.id,
        rate: '100.00',
        rateBasis: { rate: '100.00', uomFactor: '12.000' },
      },
    ]);
    expect(toPurchaseBillInput(values).lines).toEqual([
      {
        itemId: NAIL.id,
        qty: '2.000',
        uomId: BOX.id,
        rate: '100.00',
        discountPct: '0.00',
        gstRate: '18',
        goodsReceiptLineId: GRN_LINE_ID,
      },
    ]);
  });

  it('has a cell for a server message on the unit', () => {
    expect(PURCHASE_BILL_LINE_FIELDS).toContain('uomId');
  });
});

describe('purchase bill screens in boxes', () => {
  const routes: RouteObject[] = [
    { path: '/purchase/bills/:id', element: <PurchaseBillViewPage /> },
    { path: '/purchase/bills/:id/edit', element: <PurchaseBillEditPage /> },
  ];
  const open = (path: string) =>
    renderPage(path, testSession([], true), routes, (client) => {
      client.setQueryData(purchaseBillApi.keys.detail(BOX_BILL.id), BOX_BILL);
      client.setQueryData(goodsReceiptQuery(BOX_RECEIPT.id).queryKey, BOX_RECEIPT);
    });

  it('the View page shows boxes with pieces and the rate per box', () => {
    const text = pageText(open(`/purchase/bills/${BOX_BILL.id}`));
    expect(text).toContain('2 BOX = 24 PCS 100.00 per BOX');
  });

  it('a draft opens in boxes, with the received quantity in pieces', () => {
    const html = open(`/purchase/bills/${BOX_BILL.id}/edit`);
    expect(html).toContain('id="lines[0].uomId"');
    expect(html).toContain('value="2.000"');
    expect(html).toContain('= 24 PCS');
    expect(html).toContain('per BOX');
    // GRN no., received.
    expect(pageText(html)).toContain('GRN-1226-0003 24 PCS');
    expect(html).toContain('236.00');
  });
});
