/**
 * The delivery challan dropdown of a sales return lists only challans with something left to
 * return. The real dropdown, on a fake API (`picker-test-utils.tsx`).
 */
import type { DeliveryChallan, SalesReturn } from '@erp/shared';
import type { RouteObject } from 'react-router';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { callsTo, serveApi, unmountPages } from '@/components/document/client-render-test-utils';
import { MAIN, openForm, picker } from '@/components/document/picker-test-utils';
import { CUSTOMER, IN_KG } from '../sales-test-data';
import { salesReturnApi } from './sales-return.api';
import { SalesReturnCreatePage, SalesReturnEditPage } from './SalesReturnFormPage';

vi.mock('@/components/ui/popover', async () =>
  (await import('@/components/document/picker-test-utils')).popoverMock(),
);
vi.mock('@/components/ui/command', async () =>
  (await import('@/components/document/picker-test-utils')).commandMock(),
);

const LIST = 'GET /sales/delivery-challans';
const NEW_URL = '/sales/returns/new';
const WAREHOUSE = { id: MAIN.id, code: 'MAIN', name: MAIN.name };
const META = {
  documentDate: '2026-12-08',
  notes: null,
  createdAt: '2026-12-08T10:00:00.000Z',
  updatedAt: '2026-12-08T10:00:00.000Z',
  cancelledAt: null,
  customer: CUSTOMER,
  warehouse: WAREHOUSE,
};
const CHALLAN: Omit<DeliveryChallan, 'lines'> = {
  ...META,
  id: '4d5e6f7a-8b9c-4d0e-9f1a-2b3c4d5e6f7a',
  number: 'DCH-1226-0003',
  postedAt: '2026-12-08T11:00:00.000Z',
  status: 'POSTED',
  salesOrder: null,
  vehicleNo: null,
  transporter: null,
};
const CHALLAN_LABEL = 'DCH-1226-0003 — Pune Engineering, 08 Dec 2026';
const OTHER_CHALLAN = {
  ...CHALLAN,
  id: '5e6f7a8b-9c0d-4e1f-8a2b-3c4d5e6f7a8b',
  number: 'DCH-1226-0004',
};
const DRAFT: SalesReturn = {
  ...META,
  id: 'a2b3c4d5-e6f7-4a8b-9c0d-1e2f3a4b5c6d',
  number: null,
  postedAt: null,
  status: 'DRAFT',
  deliveryChallan: { id: CHALLAN.id, number: 'DCH-1226-0003' },
  reason: null,
  lines: [
    {
      id: 'f1a2b3c4-d5e6-4f7a-8b9c-0d1e2f3a4b5c',
      lineNo: 1,
      item: {
        id: '3c4d5e6f-7a8b-4c9d-8e0f-1a2b3c4d5e6f',
        code: 'ITEM-0001',
        name: 'Steel rod',
        uomCode: 'KG',
        uomDecimals: 3,
      },
      bin: null,
      qty: '1.000',
      enteredQty: '1.000',
      ...IN_KG,
      deliveryChallanLineId: '7a8b9c0d-1e2f-4a3b-8c4d-5e6f7a8b9c0d',
    },
  ],
};
const routes: RouteObject[] = [
  { path: NEW_URL, element: <SalesReturnCreatePage /> },
  { path: '/sales/returns/:id/edit', element: <SalesReturnEditPage /> },
];
const listOf = (items: (typeof CHALLAN)[]) => ({
  items,
  total: items.length,
  page: 1,
  pageSize: 50,
});

afterEach(() => {
  unmountPages();
  vi.unstubAllGlobals();
});

describe('the delivery challan of a sales return', () => {
  it('asks for posted challans with something left to return', async () => {
    const calls = serveApi({ [LIST]: () => listOf([CHALLAN]) });
    const challan = picker(await openForm(NEW_URL, routes), 'deliveryChallanId');
    await challan.open();
    await vi.waitFor(() => {
      expect(challan.offered()).toEqual([CHALLAN_LABEL]);
    });
    expect(callsTo(calls, LIST).map((call) => call.query)).toEqual([
      {
        status: 'POSTED',
        returnable: 'true',
        sort: 'documentDate',
        dir: 'desc',
        pageSize: '50',
      },
    ]);
  });

  it('says when nothing is left to return, and asks again once stock moved', async () => {
    let left: (typeof CHALLAN)[] = [];
    serveApi({ [LIST]: () => listOf(left) });
    const page = await openForm(NEW_URL, routes);
    const challan = picker(page, 'deliveryChallanId');
    await challan.open();
    await vi.waitFor(() => {
      expect(challan.emptyText()).toBe('No posted delivery challan with something left to return.');
    });

    left = [CHALLAN];
    await page.client.invalidateQueries({ queryKey: ['inventory'] });
    await vi.waitFor(() => {
      expect(challan.offered()).toEqual([CHALLAN_LABEL]);
    });
  });

  it("still shows and offers a draft's challan when nothing is left on it", async () => {
    serveApi({
      [LIST]: () => listOf([OTHER_CHALLAN]),
      [`GET /sales/delivery-challans/${CHALLAN.id}/returnable`]: () => ({
        deliveryChallan: CHALLAN,
        lines: [],
      }),
    });
    const page = await openForm(`/sales/returns/${DRAFT.id}/edit`, routes, (client) => {
      client.setQueryData(salesReturnApi.keys.detail(DRAFT.id), DRAFT);
    });
    const challan = picker(page, 'deliveryChallanId');
    const saved = 'DCH-1226-0003 — Saved on this return';
    await vi.waitFor(() => {
      expect(challan.shown()).toBe(saved);
    });
    await challan.open();
    expect(challan.offered()).toEqual(['DCH-1226-0004 — Pune Engineering, 08 Dec 2026', saved]);
  });
});
