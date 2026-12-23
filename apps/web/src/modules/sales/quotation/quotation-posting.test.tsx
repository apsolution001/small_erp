/**
 * Quotation form and View page per posting setting (Company settings → Sales) and per state of the
 * quotation: what Save is called, when Edit is offered, why it is not, and the link to its sales
 * order. Rendered to HTML; the confirm dialogs are drawn open by a plain stand-in.
 */
import type { PermissionKey, Quotation, SalesPosting } from '@erp/shared';
import type { RouteObject } from 'react-router';
import { describe, expect, it, vi } from 'vitest';
import type * as ConfirmModule from '@/components/document/ConfirmActionButton';
import { linkHref, pageText, renderPage } from '@/components/document/document-screen-test-utils';
import {
  CANCELLED_QUOTATION,
  CONFIRMED_ORDER,
  DRAFT_ORDER,
  DRAFT_QUOTATION,
  postingSession,
  SENT_QUOTATION,
} from '../sales-test-data';
import { quotationApi } from './quotation.api';
import { QuotationCreatePage, QuotationEditPage } from './QuotationFormPage';
import { QuotationViewPage } from './QuotationViewPage';

vi.mock('@/components/document/ConfirmActionButton', async () => {
  const { createElement } = await import('react');
  return {
    ConfirmActionButton: ({ texts }: Parameters<typeof ConfirmModule.ConfirmActionButton>[0]) =>
      createElement('section', null, `[${texts.action}] `, texts.description),
  };
});

const OFF: Partial<SalesPosting> = { quotationPostingRequired: false };
const ON: Partial<SalesPosting> = { quotationPostingRequired: true };
const EDITABLE: Quotation = { ...SENT_QUOTATION, editable: true };
const ORDERED: Quotation = {
  ...SENT_QUOTATION,
  salesOrder: { id: CONFIRMED_ORDER.id, number: CONFIRMED_ORDER.number },
};
const ORDERED_BY_DRAFT: Quotation = {
  ...SENT_QUOTATION,
  salesOrder: { id: DRAFT_ORDER.id, number: null },
};

const QUOTER: PermissionKey[] = [
  'sales.quotation.view',
  'sales.quotation.create',
  'sales.quotation.edit',
  'sales.quotation.post',
  'sales.quotation.cancel',
];
const without = (missing: PermissionKey) => QUOTER.filter((permission) => permission !== missing);

const routes: RouteObject[] = [
  { path: '/sales/quotations/new', element: <QuotationCreatePage /> },
  { path: '/sales/quotations/:id', element: <QuotationViewPage /> },
  { path: '/sales/quotations/:id/edit', element: <QuotationEditPage /> },
];

const newForm = (posting: Partial<SalesPosting>) =>
  renderPage('/sales/quotations/new', postingSession(QUOTER, posting), routes);

function open(
  quotation: Quotation,
  page: 'view' | 'edit',
  { posting = ON, permissions = QUOTER }: OpenOptions = {},
): string {
  const url = `/sales/quotations/${quotation.id}${page === 'edit' ? '/edit' : ''}`;
  return renderPage(url, postingSession(permissions, posting), routes, (client) => {
    client.setQueryData(quotationApi.keys.detail(quotation.id), quotation);
  });
}
interface OpenOptions {
  posting?: Partial<SalesPosting>;
  permissions?: PermissionKey[];
}

const hasForm = (html: string) => html.includes('id="customerId"');

describe('quotation form: what Save does', () => {
  it('posting on: "Save draft"', () => {
    const text = pageText(newForm(ON));
    expect(text).toContain('New quotation Saved as a draft.');
    expect(text).toContain('Save draft');
    expect(text).not.toContain('Save quotation');
  });

  it('posting off: "Save quotation"', () => {
    const text = pageText(newForm(OFF));
    expect(text).toContain('New quotation Saving gives it its number and marks it sent.');
    expect(text).toContain('Save quotation');
    expect(text).not.toContain('Save draft');
  });

  it('follows the quotation switch, not the sales order one', () => {
    const text = pageText(newForm({ ...ON, salesOrderPostingRequired: false }));
    expect(text).toContain('Save draft');
  });

  it('an older draft, posting off: saving posts it', () => {
    const text = pageText(open(DRAFT_QUOTATION, 'edit', { posting: OFF }));
    expect(text).toContain('Edit draft quotation');
    expect(text).toContain('Save quotation');
  });
});

describe('quotation Edit page', () => {
  it('opens the form for a sent quotation that is still editable', () => {
    const html = open(EDITABLE, 'edit', { posting: OFF });
    expect(hasForm(html)).toBe(true);
    expect(html).toContain('value="10.000"');
    const text = pageText(html);
    expect(text).toContain('Edit quotation QUO-1226-0007 This quotation is already sent.');
    expect(text).toContain('Save quotation');
  });

  it.each([
    ['cancelled', CANCELLED_QUOTATION, 'This quotation is cancelled. Make a new one instead.'],
    [
      'with a sales order',
      ORDERED,
      'A sales order already uses this quotation, so it can no longer be changed.',
    ],
    [
      'with a draft sales order',
      ORDERED_BY_DRAFT,
      'A sales order already uses this quotation, so it can no longer be changed.',
    ],
    [
      'already sent',
      SENT_QUOTATION,
      'This quotation is already sent and can no longer be changed.',
    ],
  ])('%s: no form, but the reason', (_name, quotation, reason) => {
    const html = open(quotation, 'edit');
    expect(hasForm(html)).toBe(false);
    expect(pageText(html)).toContain(`This document can't be edited ${reason}`);
    expect(linkHref(html, 'Open the document')).toBe(`/sales/quotations/${quotation.id}`);
  });
});

describe('quotation View page: Edit and Post', () => {
  const EDIT_URL = `/sales/quotations/${SENT_QUOTATION.id}/edit`;

  it('a sent quotation has Edit only while it is editable', () => {
    expect(linkHref(open(EDITABLE, 'view', { posting: OFF }), 'Edit')).toBe(EDIT_URL);
    expect(linkHref(open(SENT_QUOTATION, 'view'), 'Edit')).toBeNull();
    expect(linkHref(open(ORDERED, 'view', { posting: OFF }), 'Edit')).toBeNull();
  });

  it('an editable sent quotation has no Edit without the edit permission', () => {
    const permissions = without('sales.quotation.edit');
    const html = open(EDITABLE, 'view', { posting: OFF, permissions });
    expect(linkHref(html, 'Edit')).toBeNull();
    expect(pageText(html)).toContain('[Cancel document]');
  });

  it.each([
    ['on', ON],
    ['off', OFF],
  ])('a draft can still be posted with posting %s', (_name, posting) => {
    expect(pageText(open(DRAFT_QUOTATION, 'view', { posting }))).toContain('[Post]');
    const permissions = without('sales.quotation.post');
    const html = open(DRAFT_QUOTATION, 'view', { posting, permissions });
    expect(pageText(html)).not.toContain('[Post]');
  });

  it('a sent quotation is never offered for posting', () => {
    expect(pageText(open(EDITABLE, 'view', { posting: OFF }))).not.toContain('[Post]');
  });

  it('the Post dialog says whether it can be edited afterwards', () => {
    const on = pageText(open(DRAFT_QUOTATION, 'view', { posting: ON }));
    expect(on).toContain("A posted quotation can't be edited;");
    const off = pageText(open(DRAFT_QUOTATION, 'view', { posting: OFF }));
    expect(off).toContain('You can still edit it until a sales order uses it.');
    expect(off).not.toContain("A posted quotation can't be edited;");
  });
});

describe('quotation View page: its sales order', () => {
  const ORDERER: PermissionKey[] = [
    'sales.quotation.view',
    'sales.order.view',
    'sales.order.create',
  ];

  it('opens the sales order it already has, instead of offering another one', () => {
    const html = open(ORDERED, 'view', { permissions: ORDERER });
    expect(linkHref(html, 'Open sales order SOR-1226-0003')).toBe(
      `/sales/orders/${CONFIRMED_ORDER.id}`,
    );
    expect(linkHref(html, 'Create sales order')).toBeNull();
  });

  it('a draft order has no number yet', () => {
    const html = open(ORDERED_BY_DRAFT, 'view', { permissions: ORDERER });
    expect(linkHref(html, 'Open draft sales order')).toBe(`/sales/orders/${DRAFT_ORDER.id}`);
    expect(linkHref(html, 'Create sales order')).toBeNull();
  });

  it.each([
    ['a posted order', ORDERED],
    ['a draft order', ORDERED_BY_DRAFT],
  ])('%s: nothing without sales.order.view, even with create', (_name, quotation) => {
    const permissions: PermissionKey[] = ['sales.quotation.view', 'sales.order.create'];
    const html = open(quotation, 'view', { permissions });
    expect(html).toContain('QUO-1226-0007');
    expect(html).not.toContain('/sales/orders/');
  });

  it('without a sales order: "Create sales order" from this quotation', () => {
    const html = open(SENT_QUOTATION, 'view', { permissions: ORDERER });
    expect(linkHref(html, 'Create sales order')).toBe(
      `/sales/orders/new?quotationId=${SENT_QUOTATION.id}`,
    );
  });
});
