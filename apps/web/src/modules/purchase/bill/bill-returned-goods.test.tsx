/**
 * Billing a goods receipt after some of it went back to the supplier: the bill takes received less
 * returned. The receipt is 24 nails, received as 2 boxes of 12 (`purchase-unit-test-data.ts`).
 */
import type { GoodsReceipt, PermissionKey } from '@erp/shared';
import type { RouteObject } from 'react-router';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  renderClient,
  serveApi,
  unmountPages,
  type ClientPage,
} from '@/components/document/client-render-test-utils';
import {
  pageText,
  renderPage,
  testSession,
} from '@/components/document/document-screen-test-utils';
import { BOX, inMainUnit, NAIL } from '@/components/document/line-unit-test-data';
import type { OptionsComboboxProps } from '@/core/options/OptionsCombobox';
import { BOX_BILL, BOX_ORDER, BOX_RECEIPT, GRN_LINE_ID } from '../purchase-unit-test-data';
import {
  addReceiptLines,
  emptyPurchaseBillLine,
  linesFromReceipt,
  priceFromOrderLine,
} from './bill-form';
import { goodsReceiptQuery, purchaseBillApi } from './bill.api';
import { PurchaseBillCreatePage, PurchaseBillEditPage } from './PurchaseBillFormPage';

/** The latest props of each dropdown, by field name. */
const seen = vi.hoisted(() => ({ comboboxes: new Map<string, unknown>() }));

vi.mock('@/core/options/OptionsCombobox', () => ({
  OptionsCombobox: (props: OptionsComboboxProps) => {
    seen.comboboxes.set(props.id ?? '', props);
    return null;
  },
}));

/** The receipt with this many of its 24 pieces returned. */
const returned = (returnedQty: string): GoodsReceipt => ({
  ...BOX_RECEIPT,
  lines: BOX_RECEIPT.lines.map((line) => ({ ...line, returnedQty })),
});

beforeEach(() => {
  seen.comboboxes.clear();
});
afterEach(() => {
  unmountPages();
  vi.unstubAllGlobals();
});

describe('linesFromReceipt after a return', () => {
  /** 100.00 per box, from the PO. */
  const prices = new Map(
    BOX_ORDER.lines.map((line) => [GRN_LINE_ID, priceFromOrderLine(line)] as const),
  );

  it('a whole box returned: the rest stays in boxes, at the rate per box', () => {
    expect(linesFromReceipt(returned('12.000'), prices)).toMatchObject([
      { qty: '1', uomId: BOX.id, rate: '100.00', goodsReceiptLineId: GRN_LINE_ID },
    ]);
  });

  it('5 pieces returned: the 19 left are no whole boxes, so pieces at the rate per piece', () => {
    expect(linesFromReceipt(returned('5.000'), prices)).toMatchObject([
      { qty: '19.000', uomId: null, rate: '8.33', goodsReceiptLineId: GRN_LINE_ID },
    ]);
  });

  it('a line received in the main unit keeps it', () => {
    const lines = returned('4.000').lines.map((line) => ({
      ...line,
      ...inMainUnit(NAIL, '10.000'),
    }));
    expect(linesFromReceipt({ lines }, prices)).toMatchObject([{ qty: '6.000', uomId: null }]);
  });

  it('a line returned in full is left out, the others stay', () => {
    expect(linesFromReceipt(returned('24.000'), prices)).toEqual([]);
    const otherId = '8a9b0c1d-2e3f-4a4b-9c5d-6e7f8a9b0c1d';
    const lines = [
      ...returned('24.000').lines,
      ...returned('12.000').lines.map((line) => ({ ...line, id: otherId, lineNo: 2 })),
    ];
    expect(linesFromReceipt({ lines }, prices)).toMatchObject([
      { qty: '1', goodsReceiptLineId: otherId },
    ]);
  });
});

describe('addReceiptLines when nothing is left on the receipt', () => {
  const nothing = linesFromReceipt(returned('24.000'), new Map());

  it('an empty bill keeps exactly one blank line', () => {
    const blank = emptyPurchaseBillLine();
    expect(addReceiptLines([blank], nothing)).toEqual([blank]);
    expect(addReceiptLines([blank, blank], nothing)).toEqual([blank]);
  });

  it('a bill with lines gets no blank line', () => {
    const typed = { ...emptyPurchaseBillLine(), itemId: NAIL.id, qty: '1' };
    expect(addReceiptLines([typed, emptyPurchaseBillLine()], nothing)).toEqual([typed]);
  });
});

describe('the "Returned" column of the bill form', () => {
  const open = (receipt: GoodsReceipt | null) =>
    pageText(
      renderPage(
        `/purchase/bills/${BOX_BILL.id}/edit`,
        testSession([], true),
        [{ path: '/purchase/bills/:id/edit', element: <PurchaseBillEditPage /> }],
        (client) => {
          client.setQueryData(purchaseBillApi.keys.detail(BOX_BILL.id), BOX_BILL);
          if (receipt !== null) {
            client.setQueryData(goodsReceiptQuery(receipt.id).queryKey, receipt);
          }
        },
      ),
    );

  it('shows what went back next to what was received, in the main unit', () => {
    const text = open(returned('5.000'));
    expect(text).toContain('GRN Received Returned');
    expect(text).toContain('GRN-1226-0003 24 PCS 5 PCS');
  });

  it('shows 0 when nothing went back, and no column while no receipt is loaded', () => {
    expect(open(BOX_RECEIPT)).toContain('GRN-1226-0003 24 PCS 0 PCS');
    expect(open(null)).not.toContain('Received Returned');
  });
});

describe('adding a goods receipt to a new bill', () => {
  const URL = '/purchase/bills/new';
  const routes: RouteObject[] = [{ path: URL, element: <PurchaseBillCreatePage /> }];
  /** No supplier, order or item permission, so the form asks for the receipt only. */
  const CLERK: PermissionKey[] = [
    'purchase.bill.view',
    'purchase.bill.create',
    'purchase.receipt.view',
  ];
  const NOTHING_LEFT =
    'Everything on GRN-1226-0003 was returned to the supplier, so nothing on it is left to bill. Remove it from the bill.';

  function choose(name: string, id: string): void {
    const props = seen.comboboxes.get(name) as OptionsComboboxProps | undefined;
    if (props === undefined) throw new Error(`The page has no dropdown "${name}".`);
    props.onChange(id, null);
  }
  /** Runs the button's own `onClick` (the mini DOM dispatches no events; React keeps the props). */
  function press(page: ClientPage, label: string): void {
    const button = page
      .elements('button')
      .find((element) => element.getAttribute('aria-label') === label);
    const props = Object.entries(button ?? {}).find(([key]) => key.startsWith('__reactProps$'));
    if (props === undefined) throw new Error(`The page has no button "${label}".`);
    (props[1] as { onClick: () => void }).onClick();
  }
  const quantities = (page: ClientPage) =>
    page
      .elements('input')
      .filter((input) => /^lines\[\d+\]\.qty$/.test(input.getAttribute('id') ?? ''))
      .map((input) => input.value ?? '');

  /** A new bill of the receipt's supplier with the receipt added. */
  async function addToNewBill(receipt: GoodsReceipt): Promise<ClientPage> {
    serveApi({ [`GET /purchase/receipts/${receipt.id}`]: () => receipt });
    const page = renderClient(URL, testSession(CLERK), routes);
    await vi.waitFor(() => {
      expect(seen.comboboxes.has('supplierId')).toBe(true);
    });
    choose('supplierId', receipt.supplier.id);
    await vi.waitFor(() => {
      expect(seen.comboboxes.get('goodsReceiptIds')).toMatchObject({ disabled: false });
    });
    choose('goodsReceiptIds', receipt.id);
    return page;
  }

  it('says so when everything on it was returned, and keeps one blank line', async () => {
    const page = await addToNewBill(returned('24.000'));
    await vi.waitFor(() => {
      expect(page.text()).toContain(NOTHING_LEFT);
    });
    expect(quantities(page)).toEqual(['']);
  });

  it('drops the message once the receipt is removed from the bill', async () => {
    const page = await addToNewBill(returned('24.000'));
    await vi.waitFor(() => {
      expect(page.text()).toContain(NOTHING_LEFT);
    });
    press(page, 'Remove GRN-1226-0003');
    await vi.waitFor(() => {
      expect(page.text()).not.toContain('was returned to the supplier');
    });
  });

  it('fills what is left, without the message, when only part was returned', async () => {
    const page = await addToNewBill(returned('5.000'));
    await vi.waitFor(() => {
      expect(quantities(page)).toEqual(['19.000']);
    });
    expect(page.text()).not.toContain('was returned to the supplier');
  });
});
