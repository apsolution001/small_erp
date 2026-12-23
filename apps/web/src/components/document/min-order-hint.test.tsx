/**
 * "Minimum order is …" under a quantity: when it shows, how it reads, and that only purchase orders
 * show it.
 */
import type { Item, PermissionKey, PurchaseOrder } from '@erp/shared';
import type { RouteObject } from 'react-router';
import { describe, expect, it } from 'vitest';
import { itemApi } from '@/modules/masters/item/item.api';
import { PLAIN_ITEM } from '@/modules/masters/item/item-test-data';
import { purchaseOrderApi } from '@/modules/purchase/order/order.api';
import { PurchaseOrderEditPage } from '@/modules/purchase/order/PurchaseOrderFormPage';
import { quotationApi } from '@/modules/sales/quotation/quotation.api';
import { QuotationEditPage } from '@/modules/sales/quotation/QuotationFormPage';
import { DRAFT_QUOTATION, postingSession } from '@/modules/sales/sales-test-data';
import { renderPage } from './document-screen-test-utils';
import { minOrderHint } from './min-order-hint';

const NOS = { ...PLAIN_ITEM.uom, code: 'NOS', name: 'Numbers', decimals: 0 };
const rod: Item = { ...PLAIN_ITEM, minOrderQty: '50.000' };

describe('minOrderHint', () => {
  it('shows below the minimum, in the unit and its decimals', () => {
    expect(minOrderHint('49.999', rod)).toBe('Minimum order is 50.000 KG.');
    expect(minOrderHint('1', { ...rod, uom: NOS })).toBe('Minimum order is 50 NOS.');
  });

  it('compares numbers, not text', () => {
    expect(minOrderHint('9', rod)).not.toBeNull();
    expect(minOrderHint('100', rod)).toBeNull();
    expect(minOrderHint(' 050 ', rod)).toBeNull();
  });

  it.each(['50', '50.000', '50.001'])('nothing at or above it: %s', (qty) => {
    expect(minOrderHint(qty, rod)).toBeNull();
  });

  it.each(['', '0', '0.000', 'abc', '-5', '1.2345'])('nothing for %j', (qty) => {
    expect(minOrderHint(qty, rod)).toBeNull();
  });

  it('nothing without a minimum, or while the item is not known', () => {
    expect(minOrderHint('1', PLAIN_ITEM)).toBeNull();
    expect(minOrderHint('1', undefined)).toBeNull();
  });

  it('compares a quantity in boxes in the main unit', () => {
    // The minimum is 50 KG, a box holds 12.5 KG.
    expect(minOrderHint('3', rod, '12.500')).toBe('Minimum order is 50.000 KG.');
    expect(minOrderHint('3.999', rod, '12.500')).not.toBeNull();
    expect(minOrderHint('4', rod, '12.500')).toBeNull();
    expect(minOrderHint('0', rod, '12.500')).toBeNull();
  });
});

describe('where the hint shows', () => {
  const HINT = 'Minimum order is 50.000 KG.';
  /** The same line on both documents: 10 KG of the item with a minimum of 50. */
  const [line] = DRAFT_QUOTATION.lines;
  if (line === undefined) throw new Error('The quotation has no line.');
  const ORDER: PurchaseOrder = {
    ...DRAFT_QUOTATION,
    status: 'DRAFT',
    supplier: DRAFT_QUOTATION.customer,
    expectedDate: null,
    lines: [{ ...line, receivedQty: '0.000', pendingQty: '10.000' }],
  };
  const routes: RouteObject[] = [
    { path: '/purchase/orders/:id/edit', element: <PurchaseOrderEditPage /> },
    { path: '/sales/quotations/:id/edit', element: <QuotationEditPage /> },
  ];
  const open = (path: string, permissions: PermissionKey[]) =>
    renderPage(`${path}/${ORDER.id}/edit`, postingSession(permissions), routes, (client) => {
      client.setQueryData(itemApi.keys.detail(rod.id), rod);
      client.setQueryData(purchaseOrderApi.keys.detail(ORDER.id), ORDER);
      client.setQueryData(quotationApi.keys.detail(DRAFT_QUOTATION.id), DRAFT_QUOTATION);
    });

  it('on a purchase order line, tied to its quantity', () => {
    const html = open('/purchase/orders', ['purchase.order.edit', 'masters.item.view']);
    expect(html).toContain('value="10.000"');
    expect(html).toContain(HINT);
    expect(html).toContain('aria-describedby="lines[0].qty-hint"');
  });

  it('not without masters.item.view', () => {
    const html = open('/purchase/orders', ['purchase.order.edit']);
    expect(html).toContain('value="10.000"');
    expect(html).not.toContain('Minimum order');
  });

  it('not on a quotation line', () => {
    const html = open('/sales/quotations', ['sales.quotation.edit', 'masters.item.view']);
    expect(html).toContain('value="10.000"');
    expect(html).not.toContain('Minimum order');
  });
});
