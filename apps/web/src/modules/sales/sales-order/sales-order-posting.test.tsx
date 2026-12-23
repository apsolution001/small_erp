/**
 * Sales order form and View page per posting setting (Company settings → Sales) and per state of
 * the order: what Save is called, when Edit is offered, and why it is not. Rendered to HTML; the
 * confirm dialogs are drawn open by a plain stand-in.
 */
import type { PermissionKey, SalesOrder, SalesPosting } from '@erp/shared';
import type { RouteObject } from 'react-router';
import { describe, expect, it, vi } from 'vitest';
import type * as ConfirmModule from '@/components/document/ConfirmActionButton';
import { linkHref, pageText, renderPage } from '@/components/document/document-screen-test-utils';
import { CANCELLED_ORDER, CONFIRMED_ORDER, DRAFT_ORDER, postingSession } from '../sales-test-data';
import { salesOrderApi } from './sales-order.api';
import { SalesOrderCreatePage, SalesOrderEditPage } from './SalesOrderFormPage';
import { SalesOrderViewPage } from './SalesOrderViewPage';

vi.mock('@/components/document/ConfirmActionButton', async () => {
  const { createElement } = await import('react');
  return {
    ConfirmActionButton: ({ texts }: Parameters<typeof ConfirmModule.ConfirmActionButton>[0]) =>
      createElement('section', null, `[${texts.action}] `, texts.description),
  };
});

const OFF: Partial<SalesPosting> = { salesOrderPostingRequired: false };
const ON: Partial<SalesPosting> = { salesOrderPostingRequired: true };
const EDITABLE: SalesOrder = { ...CONFIRMED_ORDER, editable: true };

const SELLER: PermissionKey[] = [
  'sales.order.view',
  'sales.order.create',
  'sales.order.edit',
  'sales.order.post',
  'sales.order.cancel',
];
const without = (missing: PermissionKey) => SELLER.filter((permission) => permission !== missing);

const routes: RouteObject[] = [
  { path: '/sales/orders/new', element: <SalesOrderCreatePage /> },
  { path: '/sales/orders/:id', element: <SalesOrderViewPage /> },
  { path: '/sales/orders/:id/edit', element: <SalesOrderEditPage /> },
];

const newForm = (posting: Partial<SalesPosting>) =>
  renderPage('/sales/orders/new', postingSession(SELLER, posting), routes);

interface OpenOptions {
  posting?: Partial<SalesPosting>;
  permissions?: PermissionKey[];
}

function open(
  order: SalesOrder,
  page: 'view' | 'edit',
  { posting = ON, permissions = SELLER }: OpenOptions = {},
): string {
  const url = `/sales/orders/${order.id}${page === 'edit' ? '/edit' : ''}`;
  return renderPage(url, postingSession(permissions, posting), routes, (client) => {
    client.setQueryData(salesOrderApi.keys.detail(order.id), order);
  });
}

const hasForm = (html: string) => html.includes('id="customerId"');

describe('sales order form: what Save does', () => {
  it('posting on: "Save draft"', () => {
    const text = pageText(newForm(ON));
    expect(text).toContain('New sales order Saved as a draft.');
    expect(text).toContain('Save draft');
    expect(text).not.toContain('Save sales order');
  });

  it('posting off: "Save sales order"', () => {
    const text = pageText(newForm(OFF));
    expect(text).toContain('New sales order Saving gives it its number and marks it confirmed.');
    expect(text).toContain('Save sales order');
    expect(text).not.toContain('Save draft');
  });

  it('follows the sales order switch, not the quotation one', () => {
    const text = pageText(newForm({ ...ON, quotationPostingRequired: false }));
    expect(text).toContain('Save draft');
  });

  it('an older draft, posting off: saving posts it', () => {
    const text = pageText(open(DRAFT_ORDER, 'edit', { posting: OFF }));
    expect(text).toContain('Edit draft sales order');
    expect(text).toContain('Save sales order');
  });
});

describe('sales order Edit page', () => {
  it('opens the form for a confirmed order that is still editable', () => {
    const html = open(EDITABLE, 'edit', { posting: OFF });
    expect(hasForm(html)).toBe(true);
    expect(html).toContain('value="10.000"');
    const text = pageText(html);
    expect(text).toContain('Edit sales order SOR-1226-0003 This sales order is already confirmed.');
    expect(text).toContain('Save sales order');
  });

  it.each([
    ['cancelled', CANCELLED_ORDER, 'This sales order is cancelled. Make a new one instead.'],
    [
      'already confirmed',
      CONFIRMED_ORDER,
      'This sales order is already confirmed and can no longer be changed.',
    ],
  ])('%s: no form, but the reason', (_name, order, reason) => {
    const html = open(order, 'edit');
    expect(hasForm(html)).toBe(false);
    expect(pageText(html)).toContain(`This document can't be edited ${reason}`);
    expect(linkHref(html, 'Open the document')).toBe(`/sales/orders/${order.id}`);
  });
});

describe('sales order View page: Edit and Post', () => {
  it('a confirmed order has Edit only while it is editable', () => {
    expect(linkHref(open(EDITABLE, 'view', { posting: OFF }), 'Edit')).toBe(
      `/sales/orders/${CONFIRMED_ORDER.id}/edit`,
    );
    expect(linkHref(open(CONFIRMED_ORDER, 'view', { posting: OFF }), 'Edit')).toBeNull();
  });

  it('an editable confirmed order has no Edit without the edit permission', () => {
    const permissions = without('sales.order.edit');
    const html = open(EDITABLE, 'view', { posting: OFF, permissions });
    expect(linkHref(html, 'Edit')).toBeNull();
    expect(pageText(html)).toContain('[Cancel document]');
  });

  it.each([
    ['on', ON],
    ['off', OFF],
  ])('a draft can still be posted with posting %s', (_name, posting) => {
    expect(pageText(open(DRAFT_ORDER, 'view', { posting }))).toContain('[Post]');
    const permissions = without('sales.order.post');
    expect(pageText(open(DRAFT_ORDER, 'view', { posting, permissions }))).not.toContain('[Post]');
  });

  it('a confirmed order is never offered for posting', () => {
    expect(pageText(open(EDITABLE, 'view', { posting: OFF }))).not.toContain('[Post]');
  });

  it('the Post dialog says whether it can be edited afterwards', () => {
    const on = pageText(open(DRAFT_ORDER, 'view', { posting: ON }));
    expect(on).toContain("A posted sales order can't be edited;");
    const off = pageText(open(DRAFT_ORDER, 'view', { posting: OFF }));
    expect(off).toContain(
      'You can still edit it until a delivery challan or sales invoice uses it.',
    );
    expect(off).not.toContain("A posted sales order can't be edited;");
  });
});
