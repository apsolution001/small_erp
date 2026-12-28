/**
 * The goods receipt dropdown of a purchase return lists only receipts with something left to
 * return; the one of a purchase bill lists every posted receipt of its supplier. The real dropdown,
 * on a fake API (`picker-test-utils.tsx`).
 */
import type { GoodsReceipt } from '@erp/shared';
import type { RouteObject } from 'react-router';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { callsTo, serveApi, unmountPages } from '@/components/document/client-render-test-utils';
import { openForm, picker } from '@/components/document/picker-test-utils';
import { PurchaseBillEditPage } from '../bill/PurchaseBillFormPage';
import { purchaseBillApi } from '../bill/bill.api';
import { BOX_BILL, BOX_RECEIPT, BOX_RETURN } from '../purchase-unit-test-data';
import { PurchaseReturnCreatePage, PurchaseReturnEditPage } from './PurchaseReturnFormPage';
import { purchaseReturnApi } from './return.api';

vi.mock('@/components/ui/popover', async () =>
  (await import('@/components/document/picker-test-utils')).popoverMock(),
);
vi.mock('@/components/ui/command', async () =>
  (await import('@/components/document/picker-test-utils')).commandMock(),
);

const LIST = 'GET /purchase/receipts';
const NEW_URL = '/purchase/returns/new';
const EMPTY = 'No posted goods receipt with goods left to return and still in stock.';
const RECEIPT_LABEL = 'GRN-1226-0003 — Steel Traders, 09 Dec 2026';
const OTHER_RECEIPT: GoodsReceipt = {
  ...BOX_RECEIPT,
  id: '5e6f7a8b-9c0d-4e1f-8a2b-3c4d5e6f7a8b',
  number: 'GRN-1226-0004',
};
const OTHER_LABEL = 'GRN-1226-0004 — Steel Traders, 09 Dec 2026';
const POSTED_NEWEST_FIRST = {
  status: 'POSTED',
  sort: 'documentDate',
  dir: 'desc',
  pageSize: '50',
};
const routes: RouteObject[] = [
  { path: NEW_URL, element: <PurchaseReturnCreatePage /> },
  { path: '/purchase/returns/:id/edit', element: <PurchaseReturnEditPage /> },
  { path: '/purchase/bills/:id/edit', element: <PurchaseBillEditPage /> },
];
const listOf = (items: GoodsReceipt[]) => ({ items, total: items.length, page: 1, pageSize: 50 });

afterEach(() => {
  unmountPages();
  vi.unstubAllGlobals();
});

describe('the goods receipt of a purchase return', () => {
  it('asks for posted receipts with something left to return, any supplier', async () => {
    const calls = serveApi({ [LIST]: () => listOf([BOX_RECEIPT]) });
    const receipt = picker(await openForm(NEW_URL, routes), 'goodsReceiptId');
    await receipt.open();
    await vi.waitFor(() => {
      expect(receipt.offered()).toEqual([RECEIPT_LABEL]);
    });
    expect(callsTo(calls, LIST).map((call) => call.query)).toEqual([
      { ...POSTED_NEWEST_FIRST, returnable: 'true' },
    ]);
  });

  it('says when nothing is left to return, and asks again once stock moved', async () => {
    let left: GoodsReceipt[] = [];
    serveApi({ [LIST]: () => listOf(left) });
    const page = await openForm(NEW_URL, routes);
    const receipt = picker(page, 'goodsReceiptId');
    await receipt.open();
    await vi.waitFor(() => {
      expect(receipt.emptyText()).toBe(EMPTY);
    });

    left = [BOX_RECEIPT];
    await page.client.invalidateQueries({ queryKey: ['inventory'] });
    await vi.waitFor(() => {
      expect(receipt.offered()).toEqual([RECEIPT_LABEL]);
    });
  });

  it("still shows and offers a draft's receipt when nothing is left on it", async () => {
    serveApi({
      [LIST]: () => listOf([OTHER_RECEIPT]),
      [`GET /purchase/receipts/${BOX_RECEIPT.id}/returnable`]: () => ({
        goodsReceipt: BOX_RECEIPT,
        lines: [],
      }),
    });
    const url = `/purchase/returns/${BOX_RETURN.id}/edit`;
    const page = await openForm(url, routes, (client) => {
      client.setQueryData(purchaseReturnApi.keys.detail(BOX_RETURN.id), BOX_RETURN);
    });
    const receipt = picker(page, 'goodsReceiptId');
    const saved = 'GRN-1226-0003 — Saved on this return';
    await vi.waitFor(() => {
      expect(receipt.shown()).toBe(saved);
    });
    await receipt.open();
    expect(receipt.offered()).toEqual([OTHER_LABEL, saved]);
  });
});

describe('the goods receipts of a purchase bill', () => {
  it('asks for every posted receipt of the supplier, returned or not', async () => {
    const calls = serveApi({ [LIST]: () => listOf([OTHER_RECEIPT]) });
    const page = await openForm(`/purchase/bills/${BOX_BILL.id}/edit`, routes, (client) => {
      client.setQueryData(purchaseBillApi.keys.detail(BOX_BILL.id), BOX_BILL);
    });
    const receipts = picker(page, 'goodsReceiptIds');
    await receipts.open();
    await vi.waitFor(() => {
      expect(receipts.offered()).toEqual([OTHER_LABEL]);
    });
    expect(callsTo(calls, LIST).map((call) => call.query)).toEqual([
      { ...POSTED_NEWEST_FIRST, supplierId: BOX_BILL.supplier.id },
    ]);
  });

  it('says "No match." when the supplier has none', async () => {
    serveApi({ [LIST]: () => listOf([]) });
    const page = await openForm(`/purchase/bills/${BOX_BILL.id}/edit`, routes, (client) => {
      client.setQueryData(purchaseBillApi.keys.detail(BOX_BILL.id), BOX_BILL);
    });
    const receipts = picker(page, 'goodsReceiptIds');
    await receipts.open();
    await vi.waitFor(() => {
      expect(receipts.emptyText()).toBe('No match.');
    });
  });
});
