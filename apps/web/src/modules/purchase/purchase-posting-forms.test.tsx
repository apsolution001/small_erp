/**
 * What the purchase forms and the order's View page say per posting setting (pages rendered to HTML,
 * cache pre-filled): "Save draft" while posting is required, "Save <document>" when saving posts it.
 */
import { DEFAULT_PURCHASE_POSTING, type PurchaseOrder, type PurchasePosting } from '@erp/shared';
import type { ReactElement } from 'react';
import { describe, expect, it } from 'vitest';
import {
  pageText,
  renderPage,
  testSession,
} from '@/components/document/document-screen-test-utils';
import { PurchaseBillCreatePage } from './bill/PurchaseBillFormPage';
import { purchaseOrderApi } from './order/order.api';
import { PurchaseOrderCreatePage, PurchaseOrderEditPage } from './order/PurchaseOrderFormPage';
import { PurchaseOrderViewPage } from './order/PurchaseOrderViewPage';
import { BOX_ORDER } from './purchase-unit-test-data';
import { PurchaseReturnCreatePage } from './return/PurchaseReturnFormPage';

const SENT: PurchaseOrder = { ...BOX_ORDER, status: 'SENT', editable: true };

function session(posting: Partial<PurchasePosting> = {}) {
  const base = testSession([], true);
  const purchasePosting = { ...DEFAULT_PURCHASE_POSTING, ...posting };
  return { ...base, company: { ...base.company, purchasePosting } };
}

const render = (page: ReactElement, posting: Partial<PurchasePosting>) =>
  pageText(renderPage('/new', session(posting), [{ path: '/new', element: page }]));

const renderOrder = (order: PurchaseOrder, path: string, element: ReactElement) =>
  renderPage(
    path.replace(':id', order.id),
    session({ purchaseOrderPostingRequired: false }),
    [{ path, element }],
    (client) => {
      client.setQueryData(purchaseOrderApi.keys.detail(order.id), order);
    },
  );

describe('new purchase documents', () => {
  it.each([
    ['purchase order', <PurchaseOrderCreatePage />, { purchaseOrderPostingRequired: false }],
    ['purchase bill', <PurchaseBillCreatePage />, { purchaseBillPostingRequired: false }],
    ['purchase return', <PurchaseReturnCreatePage />, { purchaseReturnPostingRequired: false }],
  ])('%s: the Save button follows its own switch', (entity, page, off) => {
    const required = render(page, {});
    expect(required).toContain('Save draft');
    const direct = render(page, off);
    expect(direct).toContain(`Save ${entity}`);
    expect(direct).not.toContain('Save draft');
  });
});

describe('a sent purchase order', () => {
  it('offers Edit while it is editable', () => {
    const view = (order: PurchaseOrder) =>
      renderOrder(order, '/purchase/orders/:id', <PurchaseOrderViewPage />);
    const editLink = `href="/purchase/orders/${SENT.id}/edit"`;
    expect(view(SENT)).toContain(editLink);
    expect(view({ ...SENT, editable: false })).not.toContain(editLink);
  });

  it('opens the form while it is editable, else says why not', () => {
    const edit = (order: PurchaseOrder) =>
      pageText(renderOrder(order, '/purchase/orders/:id/edit', <PurchaseOrderEditPage />));
    expect(edit(SENT)).toContain('Edit purchase order POR-1226-0007');
    expect(edit({ ...SENT, editable: false })).toContain('can no longer be changed');
  });
});
