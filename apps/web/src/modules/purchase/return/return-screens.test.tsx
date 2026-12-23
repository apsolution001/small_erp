/**
 * Purchase return screens without a browser (pages rendered to HTML, cache pre-filled), the form
 * value mapping (rows left empty are not sent; server line errors go back to their rows) and the
 * posted-GRN dropdown.
 */
import type { GoodsReceipt, PurchaseReturn } from '@erp/shared';
import type { QueryClient } from '@tanstack/react-query';
import type { RouteObject } from 'react-router';
import { describe, expect, it } from 'vitest';
import { defaultListState } from '@/components/data-table/list-state';
import { todayIso } from '@/components/document/document-format';
import { toDocumentListQuery } from '@/components/document/document-list';
import { renderPage, testSession } from '@/components/document/document-screen-test-utils';
import { inMainUnit, mainUnitOf } from '@/components/document/line-unit-test-data';
import { toPostedReceiptOptions } from './posted-receipt-options';
import { PurchaseReturnCreatePage, PurchaseReturnEditPage } from './PurchaseReturnFormPage';
import { PurchaseReturnListPage } from './PurchaseReturnListPage';
import { PurchaseReturnViewPage } from './PurchaseReturnViewPage';
import { purchaseReturnApi, returnableQuery, type GoodsReceiptReturnable } from './return.api';
import {
  emptyPurchaseReturnValues,
  isNothingToReturn,
  toFormLineErrors,
  toPurchaseReturnFormValues,
  toPurchaseReturnSubmission,
} from './return-form';

const SUPPLIER = {
  id: '5b6c7d8e-9f0a-4b1c-8d2e-3f4a5b6c7d8e',
  code: 'SUP-0001',
  name: 'Steel Traders',
  stateCode: '27',
};
const WAREHOUSE = { id: '6c7d8e9f-0a1b-4c2d-9e3f-4a5b6c7d8e9f', code: 'MAIN', name: 'Main store' };
const ROD = {
  id: '3c4d5e6f-7a8b-4c9d-8e0f-1a2b3c4d5e6f',
  code: 'ITEM-0001',
  name: 'Steel rod',
  uomCode: 'KG',
  uomDecimals: 3,
};
const BOLT = {
  id: '2b3c4d5e-6f7a-4b8c-9d0e-1f2a3b4c5d6e',
  code: 'ITEM-0002',
  name: 'Bolt',
  uomCode: 'NOS',
  uomDecimals: 0,
};
const GRN_ID = '4d5e6f7a-8b9c-4d0e-9f1a-2b3c4d5e6f7a';
const ROD_LINE = '7a8b9c0d-1e2f-4a3b-8c4d-5e6f7a8b9c0d';
const BOLT_LINE = '8a9b0c1d-2e3f-4a4b-9c5d-6e7f8a9b0c1d';

const GRN_ROW: Omit<GoodsReceipt, 'lines'> = {
  id: GRN_ID,
  number: 'GRN-1226-0003',
  documentDate: '2026-12-08',
  notes: null,
  createdAt: '2026-12-08T10:00:00.000Z',
  updatedAt: '2026-12-08T10:00:00.000Z',
  postedAt: '2026-12-08T11:00:00.000Z',
  cancelledAt: null,
  status: 'POSTED',
  supplier: SUPPLIER,
  purchaseOrder: null,
  warehouse: WAREHOUSE,
  supplierDocNo: null,
};

const RETURNABLE: GoodsReceiptReturnable = {
  goodsReceipt: GRN_ROW,
  lines: [
    {
      goodsReceiptLineId: ROD_LINE,
      item: ROD,
      bin: null,
      returnableQty: '3.000',
      ...mainUnitOf(ROD),
    },
    {
      goodsReceiptLineId: BOLT_LINE,
      item: BOLT,
      bin: null,
      returnableQty: '10.000',
      ...mainUnitOf(BOLT),
    },
  ],
};

const POSTED: PurchaseReturn = {
  id: 'e1f2a3b4-c5d6-4e7f-8a9b-0c1d2e3f4a5b',
  number: 'PRT-1226-0001',
  documentDate: '2026-12-09',
  notes: null,
  createdAt: '2026-12-09T10:00:00.000Z',
  updatedAt: '2026-12-09T10:00:00.000Z',
  postedAt: '2026-12-09T11:00:00.000Z',
  cancelledAt: null,
  status: 'POSTED',
  supplier: SUPPLIER,
  goodsReceipt: { id: GRN_ID, number: 'GRN-1226-0003' },
  warehouse: WAREHOUSE,
  reason: 'Rusted',
  lines: [
    {
      id: 'f1a2b3c4-d5e6-4f7a-8b9c-0d1e2f3a4b5c',
      lineNo: 1,
      ...inMainUnit(ROD, '1.000'),
      bin: null,
      goodsReceiptLineId: ROD_LINE,
    },
  ],
};
const DRAFT: PurchaseReturn = {
  ...POSTED,
  id: 'a2b3c4d5-e6f7-4a8b-9c0d-1e2f3a4b5c6d',
  number: null,
  status: 'DRAFT',
  postedAt: null,
};

const withRecord = (record: PurchaseReturn) => (client: QueryClient) => {
  client.setQueryData(purchaseReturnApi.keys.detail(record.id), record);
};
const withReturnable = (client: QueryClient) => {
  client.setQueryData(returnableQuery(GRN_ID).queryKey, RETURNABLE);
};

const RETURN_PERMISSIONS = [
  'purchase.return.view',
  'purchase.return.edit',
  'purchase.return.post',
  'purchase.return.cancel',
] as const;

describe('Purchase return list page', () => {
  it('shows number, date, supplier, GRN no., warehouse and status', () => {
    const html = renderPage(
      '/purchase/returns',
      testSession([], true),
      [{ path: '/purchase/returns', element: <PurchaseReturnListPage /> }],
      (client) => {
        client.setQueryData(purchaseReturnApi.keys.list(toDocumentListQuery(defaultListState())), {
          items: [POSTED, DRAFT],
          total: 2,
          page: 1,
          pageSize: 50,
        });
      },
    );
    expect(html).toContain('PRT-1226-0001');
    expect(html).toContain('Draft');
    expect(html).toContain('09 Dec 2026');
    expect(html).toContain('Steel Traders');
    expect(html).toContain('GRN-1226-0003');
    expect(html).toContain('Main store');
    expect(html).toContain('Posted');
    expect(html).toContain('New purchase return');
    expect(html).toContain('aria-label="Status"');
  });
});

describe('Purchase return view page', () => {
  const routes: RouteObject[] = [
    { path: '/purchase/returns/:id', element: <PurchaseReturnViewPage /> },
  ];

  it('shows a posted return with its GRN link, warehouse, reason, lines and Cancel', () => {
    const html = renderPage(
      `/purchase/returns/${POSTED.id}`,
      testSession([...RETURN_PERMISSIONS, 'purchase.receipt.view']),
      routes,
      withRecord(POSTED),
    );
    expect(html).toContain('PRT-1226-0001');
    expect(html).toContain(`href="/purchase/receipts/${GRN_ID}"`);
    expect(html).toContain('MAIN — Main store');
    expect(html).toContain('Rusted');
    expect(html).toContain('1.000 KG');
    expect(html).toContain('Cancel document');
    expect(html).not.toContain(`/purchase/returns/${POSTED.id}/edit`);
  });

  it('shows the GRN number as text without purchase.receipt.view; a draft offers Edit and Post', () => {
    const html = renderPage(
      `/purchase/returns/${DRAFT.id}`,
      testSession([...RETURN_PERMISSIONS]),
      routes,
      withRecord(DRAFT),
    );
    expect(html).toContain('Draft purchase return');
    expect(html).toContain('GRN-1226-0003');
    expect(html).not.toContain(`href="/purchase/receipts/${GRN_ID}"`);
    expect(html).toContain(`href="/purchase/returns/${DRAFT.id}/edit"`);
    expect(html).toContain('Post');
    expect(html).not.toContain('Cancel document');
  });
});

describe('Purchase return form page', () => {
  const createRoutes: RouteObject[] = [
    { path: '/purchase/returns/new', element: <PurchaseReturnCreatePage /> },
  ];

  it('opens dated today with a GRN picker and no lines until a GRN is chosen', () => {
    const html = renderPage('/purchase/returns/new', testSession([], true), createRoutes);
    expect(html).toContain('New purchase return');
    for (const id of ['goodsReceiptId', 'documentDate', 'reason', 'notes']) {
      expect(html).toContain(`id="${id}"`);
    }
    expect(html).toContain(`value="${todayIso()}"`);
    expect(html).toContain('No lines yet.');
    expect(html).not.toContain('Add line');
  });

  it('opened from a GRN, lists its returnable lines (items fixed) with supplier and warehouse', () => {
    const html = renderPage(
      `/purchase/returns/new?goodsReceiptId=${GRN_ID}`,
      testSession([], true),
      createRoutes,
      withReturnable,
    );
    expect(html).toContain('ITEM-0001 — Steel rod');
    expect(html).toContain('ITEM-0002 — Bolt');
    expect(html).toContain('Returnable');
    expect(html).toContain('3.000 KG');
    expect(html).toContain('10 NOS');
    expect(html).toContain('SUP-0001 — Steel Traders');
    expect(html).toContain('MAIN — Main store');
    expect(html).toContain('id="lines[1].qty"');
    expect(html).not.toContain('Choose an item');
    expect(html).not.toContain('Add line');
    expect(html).not.toContain('Remove line');
  });

  it('refuses to edit a posted return and opens a draft with its quantities', () => {
    const editRoutes: RouteObject[] = [
      { path: '/purchase/returns/:id/edit', element: <PurchaseReturnEditPage /> },
    ];
    const posted = renderPage(
      `/purchase/returns/${POSTED.id}/edit`,
      testSession([], true),
      editRoutes,
      withRecord(POSTED),
    );
    expect(posted).toContain('can&#x27;t be edited');

    const draft = renderPage(
      `/purchase/returns/${DRAFT.id}/edit`,
      testSession([], true),
      editRoutes,
      (client) => {
        withRecord(DRAFT)(client);
        withReturnable(client);
      },
    );
    expect(draft).toContain('Edit draft purchase return');
    expect(draft).toContain('value="Rusted"');
    expect(draft).toContain('value="1.000"');
    expect(draft).toContain('ITEM-0002 — Bolt');
  });
});

describe('purchase return form values', () => {
  it('starts with no rows, or one empty row per returnable GRN line', () => {
    expect(emptyPurchaseReturnValues('2026-12-09', null)).toEqual({
      goodsReceiptId: '',
      documentDate: '2026-12-09',
      reason: '',
      notes: '',
      lines: [],
    });
    expect(emptyPurchaseReturnValues('2026-12-09', RETURNABLE)).toMatchObject({
      goodsReceiptId: GRN_ID,
      lines: [
        { itemId: ROD.id, qty: '', goodsReceiptLineId: ROD_LINE },
        { itemId: BOLT.id, qty: '', goodsReceiptLineId: BOLT_LINE },
      ],
    });
  });

  it('edits a draft over the GRN rows and keeps a draft line no longer returnable', () => {
    expect(toPurchaseReturnFormValues(DRAFT, RETURNABLE).lines).toEqual([
      { itemId: ROD.id, qty: '1.000', uomId: null, goodsReceiptLineId: ROD_LINE, binId: '' },
      { itemId: BOLT.id, qty: '', uomId: null, goodsReceiptLineId: BOLT_LINE, binId: '' },
    ]);
    const onlyBolt = { ...RETURNABLE, lines: RETURNABLE.lines.slice(1) };
    expect(toPurchaseReturnFormValues(DRAFT, onlyBolt).lines).toEqual([
      { itemId: BOLT.id, qty: '', uomId: null, goodsReceiptLineId: BOLT_LINE, binId: '' },
      { itemId: ROD.id, qty: '1.000', uomId: null, goodsReceiptLineId: ROD_LINE, binId: '' },
    ]);
    expect(toPurchaseReturnFormValues(DRAFT, undefined).lines).toEqual([
      { itemId: ROD.id, qty: '1.000', uomId: null, goodsReceiptLineId: ROD_LINE, binId: '' },
    ]);
  });

  it('treats empty and zero quantities as nothing to return, anything else is sent', () => {
    for (const qty of ['', '  ', '0', '0.000', '.0']) expect(isNothingToReturn(qty)).toBe(true);
    for (const qty of ['1', '0.5', 'abc', '-0', '.']) expect(isNothingToReturn(qty)).toBe(false);
  });

  it('sends only the rows being returned and maps the server line errors back to them', () => {
    const values = {
      ...emptyPurchaseReturnValues('2026-12-09', RETURNABLE),
      reason: 'Rusted',
      lines: [
        { itemId: ROD.id, qty: '0', uomId: null, goodsReceiptLineId: ROD_LINE, binId: '' },
        { itemId: BOLT.id, qty: '4', uomId: null, goodsReceiptLineId: BOLT_LINE, binId: '' },
      ],
    };
    const { input, formIndexOf } = toPurchaseReturnSubmission(values);
    expect(input).toEqual({
      goodsReceiptId: GRN_ID,
      documentDate: '2026-12-09',
      reason: 'Rusted',
      notes: '',
      lines: [{ goodsReceiptLineId: BOLT_LINE, qty: '4', uomId: null, binId: null }],
    });
    expect(formIndexOf).toEqual([1]);
    expect(
      toFormLineErrors(
        { 'lines[0].qty': 'Only 3 NOS can still be returned.', lines: 'Add at least one line.' },
        formIndexOf,
      ),
    ).toEqual({
      'lines[1].qty': 'Only 3 NOS can still be returned.',
      lines: 'Add at least one line.',
    });
  });
});

describe('toPostedReceiptOptions', () => {
  it('labels posted GRNs by number and keeps the saved GRN', () => {
    const page = { items: [GRN_ROW], total: 1, page: 1, pageSize: 50 };
    expect(toPostedReceiptOptions(page, undefined, null, 'Saved')).toEqual({
      items: [
        {
          id: GRN_ID,
          code: 'GRN-1226-0003',
          name: 'Steel Traders, 08 Dec 2026',
          isActive: true,
        },
      ],
      truncated: false,
    });
    const known = { id: 'b0c1d2e3-f4a5-4b6c-8d7e-9f0a1b2c3d4e', number: 'GRN-1126-0001' };
    expect(
      toPostedReceiptOptions(page, known.id, known, 'Saved on this return').items,
    ).toHaveLength(2);
    expect(toPostedReceiptOptions({ ...page, total: 70 }, undefined, null, '').truncated).toBe(
      true,
    );
  });
});
