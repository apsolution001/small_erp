/**
 * Quotation screens without a browser (pages rendered to HTML, cache pre-filled), plus the form
 * value mapping and the customer GST state of the preview.
 */
import type { Customer, Quotation } from '@erp/shared';
import type { QueryClient } from '@tanstack/react-query';
import type { RouteObject } from 'react-router';
import { describe, expect, it } from 'vitest';
import { defaultListState } from '@/components/data-table/list-state';
import { todayIso } from '@/components/document/document-format';
import { emptyPricedLine } from '@/components/document/document-lines';
import { toDocumentListQuery } from '@/components/document/document-list';
import { customerGstState } from '@/components/document/document-parties';
import { renderPage, testSession } from '@/components/document/document-screen-test-utils';
import { IN_KG } from '../sales-test-data';
import { emptyQuotationValues, toQuotationFormValues, toQuotationInput } from './quotation-form';
import { canOrderFrom, quotationApi } from './quotation.api';
import { QuotationCreatePage, QuotationEditPage } from './QuotationFormPage';
import { QuotationListPage } from './QuotationListPage';
import { QuotationViewPage } from './QuotationViewPage';

const CUSTOMER = {
  id: '5b6c7d8e-9f0a-4b1c-8d2e-3f4a5b6c7d8e',
  code: 'CUST-0001',
  name: 'Pune Engineering',
  stateCode: '27',
};
const ROD = {
  id: '3c4d5e6f-7a8b-4c9d-8e0f-1a2b3c4d5e6f',
  code: 'ITEM-0001',
  name: 'Steel rod',
  uomCode: 'KG',
  uomDecimals: 3,
};

const SENT: Quotation = {
  id: '9e8d7c6b-5a49-4382-9716-05f4e3d2c1b0',
  number: 'QUO-1226-0007',
  documentDate: '2026-12-09',
  notes: 'Prices firm for the month',
  createdAt: '2026-12-09T10:00:00.000Z',
  updatedAt: '2026-12-09T10:00:00.000Z',
  postedAt: '2026-12-09T11:00:00.000Z',
  cancelledAt: null,
  status: 'SENT',
  customer: CUSTOMER,
  validUntil: '2026-12-31',
  paymentTerm: { id: '0b9a4c8e-6c2f-4f7e-9d43-0f6a3c1d2e5b', name: 'Net 30' },
  lead: {
    id: '7a8b9c0d-1e2f-4a3b-8c4d-5e6f7a8b9c0d',
    title: 'Plant expansion',
    personName: 'Amit Shah',
  },
  taxMode: 'INTRA',
  taxableTotal: '1425.00',
  cgstTotal: '128.25',
  sgstTotal: '128.25',
  igstTotal: '0.00',
  grandTotal: '1681.50',
  salesOrder: null,
  editable: false,
  lines: [
    {
      id: '1c2d3e4f-5a6b-4c7d-8e9f-0a1b2c3d4e5f',
      lineNo: 1,
      item: ROD,
      qty: '10.000',
      enteredQty: '10.000',
      ...IN_KG,
      rate: '150.00',
      discountPct: '5.00',
      gstRate: 18,
      taxableAmount: '1425.00',
      cgstAmount: '128.25',
      sgstAmount: '128.25',
      igstAmount: '0.00',
      lineTotal: '1681.50',
    },
  ],
};
const DRAFT: Quotation = {
  ...SENT,
  id: '4d5e6f7a-8b9c-4d0e-9f1a-2b3c4d5e6f7a',
  number: null,
  status: 'DRAFT',
  editable: true,
  postedAt: null,
};

const QUOTATION_PERMISSIONS = [
  'sales.quotation.view',
  'sales.quotation.edit',
  'sales.quotation.post',
  'sales.quotation.cancel',
] as const;

const withList = (client: QueryClient) => {
  // List rows carry no lines; the extra field is ignored by the table.
  client.setQueryData(quotationApi.keys.list(toDocumentListQuery(defaultListState())), {
    items: [SENT, DRAFT],
    total: 2,
    page: 1,
    pageSize: 50,
  });
};

const withRecord = (quotation: Quotation) => (client: QueryClient) => {
  client.setQueryData(quotationApi.keys.detail(quotation.id), quotation);
};

describe('Quotation list page', () => {
  const routes: RouteObject[] = [{ path: '/sales/quotations', element: <QuotationListPage /> }];

  it('shows number (or Draft), date, customer, valid until, status and grand total', () => {
    const html = renderPage('/sales/quotations', testSession([], true), routes, withList);
    expect(html).toContain('QUO-1226-0007');
    expect(html).toContain('Draft');
    expect(html).toContain('09 Dec 2026');
    expect(html).toContain('31 Dec 2026');
    expect(html).toContain('Pune Engineering');
    expect(html).toContain('Sent');
    expect(html).toContain('1,681.50');
    expect(html).toContain('New quotation');
    expect(html).toContain('Export Excel');
  });

  it('offers status, customer and date filters, not the active filter', () => {
    const html = renderPage('/sales/quotations', testSession([], true), routes, withList);
    expect(html).toContain('aria-label="Status"');
    expect(html).toContain('All customers');
    expect(html).toContain('aria-label="From date"');
    expect(html).toContain('aria-label="To date"');
    expect(html).not.toContain('Inactive');
  });

  it('asks the API for the status, customer and dates in the URL', () => {
    const url = `/sales/quotations?status=SENT&customerId=${CUSTOMER.id}&dateFrom=2026-12-01`;
    const html = renderPage(url, testSession([], true), routes, (client) => {
      const state = { ...defaultListState(), filters: { status: 'SENT' } };
      const query = toDocumentListQuery(state, { customerId: CUSTOMER.id, dateFrom: '2026-12-01' });
      client.setQueryData(quotationApi.keys.list(query), {
        items: [{ ...SENT, lines: undefined }],
        total: 1,
        page: 1,
        pageSize: 50,
      });
    });
    expect(html).toContain('QUO-1226-0007');
    expect(html).toContain('1 record');
  });

  it('hides New and Export without their permissions', () => {
    const html = renderPage(
      '/sales/quotations',
      testSession(['sales.quotation.view']),
      routes,
      withList,
    );
    expect(html).toContain('QUO-1226-0007');
    expect(html).not.toContain('New quotation');
    expect(html).not.toContain('Export Excel');
  });
});

describe('Quotation view page', () => {
  const routes: RouteObject[] = [{ path: '/sales/quotations/:id', element: <QuotationViewPage /> }];

  it('shows header, lead, lines, server totals split CGST / SGST, and Cancel', () => {
    const html = renderPage(
      `/sales/quotations/${SENT.id}`,
      testSession([...QUOTATION_PERMISSIONS]),
      routes,
      withRecord(SENT),
    );
    expect(html).toContain('QUO-1226-0007');
    expect(html).toContain('CUST-0001 — Pune Engineering');
    expect(html).toContain('Net 30');
    expect(html).toContain('31 Dec 2026');
    expect(html).toContain('Plant expansion — Amit Shah');
    expect(html).toContain('ITEM-0001 — Steel rod');
    // Shown with the unit's decimals (KG: 3).
    expect(html).toContain('10.000 KG');
    expect(html).toContain('150.00');
    expect(html).toContain('CGST');
    expect(html).toContain('SGST');
    expect(html).not.toContain('IGST');
    expect(html).toContain('1,681.50');
    expect(html).toContain('Cancel document');
    expect(html).not.toContain('>Post<');
    expect(html).not.toContain(`/sales/quotations/${SENT.id}/edit`);
  });

  it('offers Edit, Delete and Post on a draft, and no number yet', () => {
    const html = renderPage(
      `/sales/quotations/${DRAFT.id}`,
      testSession([...QUOTATION_PERMISSIONS]),
      routes,
      withRecord(DRAFT),
    );
    expect(html).toContain('Draft quotation');
    expect(html).toContain('Given when posted');
    expect(html).toContain(`href="/sales/quotations/${DRAFT.id}/edit"`);
    expect(html).toContain('Delete');
    expect(html).toContain('Post');
    expect(html).not.toContain('Cancel document');
  });

  it('shows no actions to a view-only user', () => {
    const html = renderPage(
      `/sales/quotations/${DRAFT.id}`,
      testSession(['sales.quotation.view']),
      routes,
      withRecord(DRAFT),
    );
    expect(html).not.toContain('/edit');
    expect(html).not.toContain('Delete');
    expect(html).not.toContain('Posting');
  });

  it('offers "Create sales order" on a sent quotation to a user who can create orders', () => {
    const html = renderPage(
      `/sales/quotations/${SENT.id}`,
      testSession(['sales.quotation.view', 'sales.order.create']),
      routes,
      withRecord(SENT),
    );
    expect(html).toContain('Create sales order');
    expect(html).toContain(`href="/sales/orders/new?quotationId=${SENT.id}"`);
  });

  it('hides "Create sales order" without the sales order create permission', () => {
    const html = renderPage(
      `/sales/quotations/${SENT.id}`,
      testSession([...QUOTATION_PERMISSIONS, 'sales.order.view']),
      routes,
      withRecord(SENT),
    );
    expect(html).not.toContain('Create sales order');
  });

  it('hides "Create sales order" on a draft or cancelled quotation', () => {
    const cancelled: Quotation = {
      ...SENT,
      status: 'CANCELLED',
      cancelledAt: '2026-12-10T10:00:00.000Z',
    };
    for (const quotation of [DRAFT, cancelled]) {
      const html = renderPage(
        `/sales/quotations/${quotation.id}`,
        testSession([], true),
        routes,
        withRecord(quotation),
      );
      expect(html).not.toContain('Create sales order');
    }
  });

  it('shows "not found" for a malformed id', () => {
    const html = renderPage('/sales/quotations/nope', testSession([], true), routes);
    expect(html).toContain('Not found');
  });
});

describe('Quotation form page', () => {
  it('opens a new draft dated today with one priced line and a preview', () => {
    const routes: RouteObject[] = [
      { path: '/sales/quotations/new', element: <QuotationCreatePage /> },
    ];
    const html = renderPage('/sales/quotations/new', testSession([], true), routes);
    expect(html).toContain('New quotation');
    for (const id of [
      'customerId',
      'documentDate',
      'validUntil',
      'paymentTermId',
      'leadId',
      'notes',
      'lines[0].itemId',
      'lines[0].qty',
      'lines[0].rate',
      'lines[0].discountPct',
      'lines[0].gstRate',
    ]) {
      expect(html).toContain(`id="${id}"`);
    }
    expect(html).toContain(`value="${todayIso()}"`);
    expect(html).toContain('Add line');
    expect(html).toContain('Grand total (preview)');
    expect(html).toContain('1 line is not counted until filled in');
    expect(html).toContain('Save draft');
  });

  it('opens a draft with its lines and previews their amounts split by the saved customer', () => {
    const routes: RouteObject[] = [
      { path: '/sales/quotations/:id/edit', element: <QuotationEditPage /> },
    ];
    const html = renderPage(
      `/sales/quotations/${DRAFT.id}/edit`,
      testSession([], true),
      routes,
      withRecord(DRAFT),
    );
    expect(html).toContain('Edit draft quotation');
    expect(html).toContain('value="10.000"');
    expect(html).toContain('value="150.00"');
    expect(html).toContain('KG');
    expect(html).toContain('1,681.50');
    // The company's state is not loaded here: one GST figure, not a split.
    expect(html).toContain('>GST<');
  });

  it('refuses to edit a sent quotation', () => {
    const routes: RouteObject[] = [
      { path: '/sales/quotations/:id/edit', element: <QuotationEditPage /> },
    ];
    const html = renderPage(
      `/sales/quotations/${SENT.id}/edit`,
      testSession([], true),
      routes,
      withRecord(SENT),
    );
    expect(html).toContain('can&#x27;t be edited');
    expect(html).not.toContain('id="lines[0].qty"');
  });
});

describe('quotation form values', () => {
  it('starts a new quotation dated today with one empty priced line', () => {
    expect(emptyQuotationValues('2026-12-09', emptyPricedLine)).toEqual({
      customerId: '',
      documentDate: '2026-12-09',
      validUntil: '',
      paymentTermId: '',
      leadId: '',
      notes: '',
      lines: [emptyPricedLine()],
    });
  });

  it('round-trips a draft: empty term / lead → null, GST rate as text', () => {
    const values = toQuotationFormValues(DRAFT);
    expect(values.lines[0]).toEqual({
      itemId: ROD.id,
      qty: '10.000',
      uomId: null,
      rate: '150.00',
      rateBasis: { rate: '150.00', uomFactor: '1.000' },
      discountPct: '5.00',
      gstRate: '18',
    });
    expect(toQuotationInput(values)).toMatchObject({
      paymentTermId: SENT.paymentTerm?.id,
      leadId: SENT.lead?.id,
    });
    expect(toQuotationInput({ ...values, paymentTermId: '', leadId: '' })).toMatchObject({
      customerId: CUSTOMER.id,
      validUntil: '2026-12-31',
      paymentTermId: null,
      leadId: null,
      notes: 'Prices firm for the month',
    });
  });
});

describe('canOrderFrom', () => {
  it.each([
    ['SENT', true],
    ['DRAFT', false],
    ['CANCELLED', false],
  ] as const)('%s → %s', (status, allowed) => {
    expect(canOrderFrom(status)).toBe(allowed);
  });
});

describe('customerGstState', () => {
  const customer = {
    billing: { stateCode: '24' },
    shipping: { stateCode: '27' },
  } as unknown as Customer;

  it('uses the BILLING state of the customer record', () => {
    expect(customerGstState(customer, null, CUSTOMER.id)).toBe('24');
  });

  it("falls back to the saved document's customer while the same one is chosen", () => {
    expect(customerGstState(undefined, CUSTOMER, CUSTOMER.id)).toBe('27');
    expect(customerGstState(undefined, CUSTOMER, ROD.id)).toBeUndefined();
    expect(customerGstState(undefined, null, CUSTOMER.id)).toBeUndefined();
  });
});
