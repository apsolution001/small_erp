/** Stock Ledger page without a browser (rendered to HTML, cache pre-filled) and its document links. */
import type { z } from 'zod';
import type { stockLedgerResponseSchema } from '@erp/shared';
import type { RouteObject } from 'react-router';
import { describe, expect, it } from 'vitest';
import { defaultListState } from '@/components/data-table/list-state';
import { toDocumentListQuery } from '@/components/document/document-list';
import { renderPage, testSession } from '@/components/document/document-screen-test-utils';
import { documentTypeLabel, ledgerDocumentPage } from './ledger-documents';
import { stockLedgerApi, stockLedgerPaths } from './stock-ledger.api';
import { StockLedgerPage } from './StockLedgerPage';

const WAREHOUSE = { id: '6c7d8e9f-0a1b-4c2d-9e3f-4a5b6c7d8e9f', code: 'MAIN', name: 'Main store' };
const ROD = {
  id: '3c4d5e6f-7a8b-4c9d-8e0f-1a2b3c4d5e6f',
  code: 'ITEM-0001',
  name: 'Steel rod',
  uomCode: 'KG',
  uomDecimals: 3,
};
const GRN_ID = '4d5e6f7a-8b9c-4d0e-9f1a-2b3c4d5e6f7a';
const OPS_ID = '8b9c0d1e-2f3a-4b4c-9d5e-6f7a8b9c0d1e';
const INVOICE_ID = '9c0d1e2f-3a4b-4c5d-8e6f-7a8b9c0d1e2f';

const ANSWER: z.infer<typeof stockLedgerResponseSchema> = {
  item: ROD,
  openingBalance: '0.000',
  items: [
    {
      id: '1a2b3c4d-5e6f-4a7b-8c9d-0e1f2a3b4c5d',
      postingDate: '2026-12-01',
      documentType: 'openingStock',
      documentId: OPS_ID,
      documentNumber: 'OPS-1226-0001',
      warehouse: WAREHOUSE,
      bin: null,
      qtyIn: '100.000',
      qtyOut: '0.000',
      balance: '100.000',
    },
    {
      id: '2b3c4d5e-6f7a-4b8c-9d0e-1f2a3b4c5d6e',
      postingDate: '2026-12-03',
      documentType: 'goodsReceipt',
      documentId: GRN_ID,
      documentNumber: 'GRN-1226-0004',
      warehouse: WAREHOUSE,
      bin: null,
      qtyIn: '25.500',
      qtyOut: '0.000',
      balance: '125.500',
    },
    {
      id: '3c4d5e6f-7a8b-4c9d-8e0f-1a2b3c4d5e6a',
      postingDate: '2026-12-04',
      documentType: 'salesInvoice',
      documentId: INVOICE_ID,
      documentNumber: 'INV-1226-0001',
      warehouse: WAREHOUSE,
      bin: null,
      qtyIn: '0.000',
      qtyOut: '5.000',
      balance: '120.500',
    },
  ],
  total: 3,
  page: 1,
  pageSize: 50,
};

const routes: RouteObject[] = [{ path: '/inventory/stock-ledger', element: <StockLedgerPage /> }];

describe('Stock ledger page', () => {
  it('asks for an item first and requests nothing', () => {
    const html = renderPage('/inventory/stock-ledger', testSession([], true), routes);
    expect(html).toContain('Choose an item to see its stock movements');
    expect(html).toContain('Choose an item');
    expect(html).toContain('All warehouses');
    expect(html).not.toContain('data-slot="skeleton"');
  });

  it('shows the item, its opening balance and the rows with the running balance', () => {
    const html = renderPage(
      `/inventory/stock-ledger?itemId=${ROD.id}`,
      testSession(['inventory.stockLedger.view', 'purchase.receipt.view']),
      routes,
      (client) => {
        client.setQueryData(
          stockLedgerApi.keys.page(toDocumentListQuery(defaultListState(), { itemId: ROD.id })),
          ANSWER,
        );
      },
    );
    expect(html).toContain('ITEM-0001 — Steel rod');
    expect(html).toContain('Opening balance');
    expect(html).toContain('0.000 KG');
    expect(html).toContain('01 Dec 2026');
    expect(html).toContain('125.500 KG');
    expect(html).toContain('120.500 KG');
    // GRN: the user may open GRNs, so its number links to the GRN.
    expect(html).toContain(`href="/purchase/receipts/${GRN_ID}"`);
    // Opening stock: no inventory.openingStock.view, so name and number only.
    expect(html).toContain('Opening Stock OPS-1226-0001');
    expect(html).not.toContain(`href="/inventory/opening-stock/${OPS_ID}"`);
    // Sales invoice: no screen yet, so no link.
    expect(html).toContain('Sales Invoice INV-1226-0001');
    // Export needs its own permission.
    expect(html).not.toContain('Export Excel');
  });

  it('reads the warehouse and dates from the URL and names the balance date', () => {
    const filters = { itemId: ROD.id, warehouseId: WAREHOUSE.id, dateFrom: '2026-12-01' };
    const html = renderPage(
      `/inventory/stock-ledger?itemId=${ROD.id}&warehouseId=${WAREHOUSE.id}&dateFrom=2026-12-01`,
      testSession([], true),
      routes,
      (client) => {
        client.setQueryData(
          stockLedgerApi.keys.page(toDocumentListQuery(defaultListState(), filters)),
          { ...ANSWER, openingBalance: '10.000' },
        );
      },
    );
    expect(html).toContain('Balance before 01 Dec 2026');
    expect(html).toContain('10.000 KG');
    expect(html).toContain(`href="/inventory/opening-stock/${OPS_ID}"`);
    expect(html).toContain('Export Excel');
  });
});

describe('ledger documents', () => {
  it('names document types from the shared list, unknown ones as they came', () => {
    expect(documentTypeLabel('goodsReceipt')).toBe('Goods Receipt');
    expect(documentTypeLabel('stockAdjustment')).toBe('Stock Adjustment');
    expect(documentTypeLabel('somethingNew')).toBe('somethingNew');
    expect(documentTypeLabel('toString')).toBe('toString');
  });

  it('links the types that have a screen, with the permission to open them', () => {
    expect(ledgerDocumentPage('openingStock', OPS_ID)).toEqual({
      to: `/inventory/opening-stock/${OPS_ID}`,
      permission: 'inventory.openingStock.view',
    });
    expect(ledgerDocumentPage('stockAdjustment', OPS_ID)?.to).toBe(
      `/inventory/adjustments/${OPS_ID}`,
    );
    expect(ledgerDocumentPage('goodsReceipt', GRN_ID)?.permission).toBe('purchase.receipt.view');
    expect(ledgerDocumentPage('purchaseReturn', GRN_ID)?.to).toBe(`/purchase/returns/${GRN_ID}`);
    expect(ledgerDocumentPage('deliveryChallan', GRN_ID)).toEqual({
      to: `/sales/delivery-challans/${GRN_ID}`,
      permission: 'sales.deliveryChallan.view',
    });
    expect(ledgerDocumentPage('salesReturn', GRN_ID)?.to).toBe(`/sales/returns/${GRN_ID}`);
    expect(ledgerDocumentPage('salesInvoice', INVOICE_ID)).toBeNull();
    expect(ledgerDocumentPage('unknown', INVOICE_ID)).toBeNull();
  });

  it('builds the ledger link of an item, with a warehouse when given', () => {
    expect(stockLedgerPaths.forItem(ROD.id)).toBe(`/inventory/stock-ledger?itemId=${ROD.id}`);
    expect(stockLedgerPaths.forItem(ROD.id, WAREHOUSE.id)).toBe(
      `/inventory/stock-ledger?itemId=${ROD.id}&warehouseId=${WAREHOUSE.id}`,
    );
  });
});
