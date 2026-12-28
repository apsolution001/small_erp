/**
 * Documents that put stock in, or move none, offer every item: their dropdown never asks for items
 * in stock, also after a warehouse is chosen. The real dropdowns and lines editor, on a fake API
 * where nothing is in stock (`picker-test-utils.tsx`).
 */
import type { ReactElement } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { callsTo, unmountPages } from '@/components/document/client-render-test-utils';
import {
  BOLT,
  ITEM_OPTIONS,
  label,
  MAIN,
  openForm,
  picker,
  PIPE,
  ROD,
  serveStock,
} from '@/components/document/picker-test-utils';
import { OpeningStockCreatePage } from '@/modules/inventory/opening-stock/OpeningStockFormPage';
import { PurchaseOrderCreatePage } from '@/modules/purchase/order/PurchaseOrderFormPage';
import { GoodsReceiptCreatePage } from '@/modules/purchase/receipt/GoodsReceiptFormPage';
import { QuotationCreatePage } from '@/modules/sales/quotation/QuotationFormPage';
import { SalesOrderCreatePage } from '@/modules/sales/sales-order/SalesOrderFormPage';

vi.mock('@/components/ui/popover', async () =>
  (await import('@/components/document/picker-test-utils')).popoverMock(),
);
vi.mock('@/components/ui/command', async () =>
  (await import('@/components/document/picker-test-utils')).commandMock(),
);

interface Screen {
  readonly name: string;
  readonly page: ReactElement;
  readonly hasWarehouse: boolean;
  /** The whole request of its item dropdown. */
  readonly query: Readonly<Record<string, string>>;
}
const SCREENS: Screen[] = [
  { name: 'opening stock', page: <OpeningStockCreatePage />, hasWarehouse: true, query: {} },
  { name: 'goods receipt', page: <GoodsReceiptCreatePage />, hasWarehouse: true, query: {} },
  {
    name: 'purchase order',
    page: <PurchaseOrderCreatePage />,
    hasWarehouse: false,
    query: { isPurchase: 'true' },
  },
  { name: 'quotation', page: <QuotationCreatePage />, hasWarehouse: false, query: {} },
  {
    name: 'sales order',
    page: <SalesOrderCreatePage />,
    hasWarehouse: false,
    query: { isSales: 'true' },
  },
];

afterEach(() => {
  unmountPages();
  vi.unstubAllGlobals();
});

describe('item dropdowns that do not look at stock', () => {
  it.each(SCREENS)('$name', async ({ page: element, hasWarehouse, query }) => {
    const calls = serveStock({});
    const page = await openForm('/new', [{ path: '/new', element }]);
    if (hasWarehouse) await picker(page, 'warehouseId').choose(label(MAIN));
    const item = picker(page, 'lines[0].itemId');
    await item.open();
    await vi.waitFor(() => {
      expect(item.offered()).toEqual([label(ROD), label(BOLT), label(PIPE)]);
    });
    expect(callsTo(calls, ITEM_OPTIONS).map((call) => call.query)).toEqual([query]);
  });
});
