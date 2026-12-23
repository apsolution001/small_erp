/**
 * Sales invoice screens without a browser (pages rendered to HTML, cache pre-filled), the form
 * value mapping, challan lines → invoice lines, the prefill from `?deliveryChallanId=` and the
 * sales order options of the chosen challans.
 */
import {
  salesInvoiceBillableSchema,
  type SalesInvoice,
  type SalesInvoiceBillable,
} from '@erp/shared';
import type { QueryClient } from '@tanstack/react-query';
import type { RouteObject } from 'react-router';
import { describe, expect, it } from 'vitest';
import { defaultListState } from '@/components/data-table/list-state';
import { todayIso } from '@/components/document/document-format';
import { toDocumentListQuery } from '@/components/document/document-list';
import { renderPage, testSession } from '@/components/document/document-screen-test-utils';
import { IN_KG, IN_NOS } from '../sales-test-data';
import { salesInvoiceApi, salesInvoicePaths } from './sales-invoice.api';
import { billableQuery, challanOrderOptions } from './sales-invoice-billable';
import {
  addChallanLines,
  commonSalesOrderId,
  emptySalesInvoiceLine,
  emptySalesInvoiceValues,
  linesFromBillable,
  removeChallanLines,
  salesInvoiceErrorHeader,
  toSalesInvoiceFormValues,
  toSalesInvoiceInput,
} from './sales-invoice-form';
import { SalesInvoiceCreatePage, SalesInvoiceEditPage } from './SalesInvoiceFormPage';
import { SalesInvoiceListPage } from './SalesInvoiceListPage';
import { SalesInvoiceViewPage } from './SalesInvoiceViewPage';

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
const BOLT = {
  id: '8e9f0a1b-2c3d-4e4f-9a5b-6c7d8e9f0a1b',
  code: 'ITEM-0002',
  name: 'Hex bolt',
  uomCode: 'NOS',
  uomDecimals: 0,
};
const DC_ID = '2b3c4d5e-6f7a-4b8c-9d0e-1f2a3b4c5d6e';
const DC_ROD_LINE = '6f7a8b9c-0d1e-4f2a-8b3c-4d5e6f7a8b9c';
const DC_BOLT_LINE = '7a8b9c0d-1e2f-4a3b-9c4d-5e6f7a8b9c0d';
const SO = { id: '1a2b3c4d-5e6f-4a7b-8c9d-0e1f2a3b4c5d', number: 'SOR-1226-0004' };
const TERM = { id: '0b9a4c8e-6c2f-4f7e-9d43-0f6a3c1d2e5b', name: 'Net 30' };

const BILLABLE: SalesInvoiceBillable = {
  deliveryChallan: {
    id: DC_ID,
    number: 'DCH-1226-0003',
    documentDate: '2026-12-08',
    customer: CUSTOMER,
    salesOrder: SO,
  },
  lines: [
    {
      deliveryChallanLineId: DC_ROD_LINE,
      item: ROD,
      ...IN_KG,
      deliveredQty: '10.000',
      invoicedQty: '3.000',
      billableQty: '7.000',
      rate: '140.00',
      sourceRate: '140.00',
      sourceUomFactor: '1.000',
      discountPct: '2.50',
      gstRate: 18,
    },
    {
      deliveryChallanLineId: DC_BOLT_LINE,
      item: BOLT,
      ...IN_NOS,
      deliveredQty: '4.000',
      invoicedQty: '4.000',
      billableQty: '0.000',
      rate: '12.50',
      sourceRate: '12.50',
      sourceUomFactor: '1.000',
      discountPct: '0.00',
      gstRate: 12,
    },
  ],
};

const POSTED: SalesInvoice = {
  id: '9e8d7c6b-5a49-4382-9716-05f4e3d2c1b0',
  number: 'INV-1226-0007',
  documentDate: '2026-12-09',
  notes: 'Thank you',
  createdAt: '2026-12-09T10:00:00.000Z',
  updatedAt: '2026-12-09T10:00:00.000Z',
  postedAt: '2026-12-09T11:00:00.000Z',
  cancelledAt: null,
  status: 'POSTED',
  customer: CUSTOMER,
  salesOrder: SO,
  deliveryChallans: [{ id: DC_ID, number: 'DCH-1226-0003' }],
  dueDate: '2027-01-08',
  paymentTerm: TERM,
  taxMode: 'INTRA',
  taxableTotal: '955.50',
  cgstTotal: '86.00',
  sgstTotal: '86.00',
  igstTotal: '0.00',
  grandTotal: '1127.50',
  paidAmount: '127.50',
  balance: '1000.00',
  paymentStatus: 'PARTLY_PAID',
  lines: [
    {
      id: '1c2d3e4f-5a6b-4c7d-8e9f-0a1b2c3d4e5f',
      lineNo: 1,
      item: ROD,
      qty: '7.000',
      enteredQty: '7.000',
      ...IN_KG,
      rate: '140.00',
      discountPct: '2.50',
      gstRate: 18,
      taxableAmount: '955.50',
      cgstAmount: '86.00',
      sgstAmount: '86.00',
      igstAmount: '0.00',
      lineTotal: '1127.50',
      deliveryChallanLineId: DC_ROD_LINE,
    },
  ],
};
const DRAFT: SalesInvoice = {
  ...POSTED,
  id: '4d5e6f7a-8b9c-4d0e-9f1a-2b3c4d5e6f7a',
  number: null,
  status: 'DRAFT',
  postedAt: null,
};

const withRecord = (invoice: SalesInvoice) => (client: QueryClient) => {
  client.setQueryData(salesInvoiceApi.keys.detail(invoice.id), invoice);
};

describe('Sales invoice list page', () => {
  const routes: RouteObject[] = [{ path: '/sales/invoices', element: <SalesInvoiceListPage /> }];

  it('shows number (or Draft), date, customer, challans, due date, status and total', () => {
    const html = renderPage('/sales/invoices', testSession([], true), routes, (client) => {
      client.setQueryData(salesInvoiceApi.keys.list(toDocumentListQuery(defaultListState())), {
        items: [POSTED, DRAFT],
        total: 2,
        page: 1,
        pageSize: 50,
      });
    });
    expect(html).toContain('INV-1226-0007');
    expect(html).toContain('Draft');
    expect(html).toContain('09 Dec 2026');
    expect(html).toContain('08 Jan 2027');
    expect(html).toContain('Pune Engineering');
    expect(html).toContain('DCH-1226-0003');
    expect(html).toContain('Posted');
    expect(html).toContain('1,127.50');
    expect(html).toContain('New sales invoice');
    expect(html).toContain('Export Excel');
    expect(html).toContain('All customers');
  });

  it('hides New and Export without their rights', () => {
    const html = renderPage(
      '/sales/invoices',
      testSession(['sales.invoice.view']),
      routes,
      (client) => {
        client.setQueryData(salesInvoiceApi.keys.list(toDocumentListQuery(defaultListState())), {
          items: [],
          total: 0,
          page: 1,
          pageSize: 50,
        });
      },
    );
    expect(html).toContain('No sales invoices yet.');
    expect(html).not.toContain('New sales invoice');
    expect(html).not.toContain('Export Excel');
  });
});

describe('Sales invoice view page', () => {
  const routes: RouteObject[] = [
    { path: '/sales/invoices/:id', element: <SalesInvoiceViewPage /> },
  ];

  it('shows a posted invoice with links to its order and challans, the totals and Cancel', () => {
    const html = renderPage(
      `/sales/invoices/${POSTED.id}`,
      testSession([], true),
      routes,
      withRecord(POSTED),
    );
    expect(html).toContain('INV-1226-0007');
    expect(html).toContain(`href="/sales/orders/${SO.id}"`);
    expect(html).toContain(`href="/sales/delivery-challans/${DC_ID}"`);
    expect(html).toContain('Net 30');
    expect(html).toContain('08 Jan 2027');
    expect(html).toContain('7.000 KG');
    expect(html).toContain('1,127.50');
    // Paid / balance from receipts.
    expect(html).toContain('Partly paid');
    expect(html).toContain('127.50');
    expect(html).toContain('1,000.00');
    expect(html).toContain('Cancel');
    expect(html).not.toContain('>Post<');
  });

  it('shows order and challan numbers as text without their view rights; a draft offers Post', () => {
    const html = renderPage(
      `/sales/invoices/${DRAFT.id}`,
      testSession(['sales.invoice.view', 'sales.invoice.edit', 'sales.invoice.post']),
      routes,
      withRecord(DRAFT),
    );
    expect(html).toContain('Draft sales invoice');
    expect(html).toContain('SOR-1226-0004');
    expect(html).toContain('DCH-1226-0003');
    expect(html).not.toContain(`href="/sales/delivery-challans/${DC_ID}"`);
    expect(html).toContain('Post');
    expect(html).toContain('Edit');
  });

  it('offers Print / Download PDF only with sales.invoice.print, on a draft too', () => {
    for (const record of [POSTED, DRAFT]) {
      const allowed = renderPage(
        `/sales/invoices/${record.id}`,
        testSession(['sales.invoice.view', 'sales.invoice.print']),
        routes,
        withRecord(record),
      );
      expect(allowed).toContain('Print / Download PDF');
    }
    const denied = renderPage(
      `/sales/invoices/${POSTED.id}`,
      testSession(['sales.invoice.view', 'sales.invoice.edit', 'sales.invoice.cancel']),
      routes,
      withRecord(POSTED),
    );
    expect(denied).not.toContain('Print / Download PDF');
  });
});

describe('Sales invoice form page', () => {
  const routes: RouteObject[] = [
    { path: '/sales/invoices/new', element: <SalesInvoiceCreatePage /> },
    { path: '/sales/invoices/:id/edit', element: <SalesInvoiceEditPage /> },
  ];

  it('opens dated today with the header, the challan picker (customer first) and no lines', () => {
    const html = renderPage('/sales/invoices/new', testSession([], true), routes);
    expect(html).toContain('New sales invoice');
    expect(html).toContain(`value="${todayIso()}"`);
    expect(html).toContain('Delivery challans');
    expect(html).toContain('Choose the customer first.');
    expect(html).toContain('Sales order');
    expect(html).toContain('No lines yet.');
    expect(html).toContain('Save draft');
  });

  it('?deliveryChallanId= opens filled from that challan: customer, order, lines left to invoice', () => {
    const html = renderPage(
      salesInvoicePaths.createFromChallan(DC_ID),
      // No customer rights: nothing to wait for (the term stays empty).
      testSession(['sales.invoice.view', 'sales.invoice.create']),
      routes,
      (client) => {
        client.setQueryData(billableQuery(DC_ID).queryKey, BILLABLE);
      },
    );
    expect(html).toContain('DCH-1226-0003');
    expect(html).toContain('Left to invoice');
    expect(html).toContain('7.000 KG');
    expect(html).toContain('value="140.00"');
    expect(html).toContain('value="2.50"');
    // The bolt line is fully invoiced: not prefilled.
    expect(html).not.toContain('ITEM-0002');
    // The challan-linked line's item is fixed: shown as text, no item picker for it.
    expect(html).toContain('ITEM-0001 — Steel rod');
  });

  it('refuses to edit a posted invoice and opens a draft with its values and linked lines', () => {
    const posted = renderPage(
      `/sales/invoices/${POSTED.id}/edit`,
      testSession([], true),
      routes,
      withRecord(POSTED),
    );
    expect(posted).toContain('can&#x27;t be edited');

    const draft = renderPage(
      `/sales/invoices/${DRAFT.id}/edit`,
      testSession([], true),
      routes,
      (client) => {
        withRecord(DRAFT)(client);
        client.setQueryData(billableQuery(DC_ID).queryKey, BILLABLE);
      },
    );
    expect(draft).toContain('Edit draft sales invoice');
    expect(draft).toContain('value="7.000"');
    expect(draft).toContain('DCH-1226-0003');
    expect(draft).toContain('Left to invoice');
  });
});

describe('sales invoice form values', () => {
  it('starts empty, or filled from a challan with only the lines left to invoice', () => {
    expect(emptySalesInvoiceValues('2026-12-09', null)).toEqual({
      customerId: '',
      deliveryChallanIds: [],
      salesOrderId: '',
      documentDate: '2026-12-09',
      dueDate: '',
      paymentTermId: '',
      notes: '',
      lines: [],
    });
    expect(emptySalesInvoiceValues('2026-12-09', BILLABLE, TERM.id)).toMatchObject({
      customerId: CUSTOMER.id,
      deliveryChallanIds: [DC_ID],
      salesOrderId: SO.id,
      paymentTermId: TERM.id,
      lines: [
        {
          itemId: ROD.id,
          qty: '7.000',
          uomId: null,
          rate: '140.00',
          discountPct: '2.50',
          gstRate: '18',
          deliveryChallanLineId: DC_ROD_LINE,
        },
      ],
    });
  });

  it('round-trips a draft; empty references go as null, a hand-added line as ""', () => {
    const values = toSalesInvoiceFormValues(DRAFT);
    expect(toSalesInvoiceInput(values)).toEqual({
      customerId: CUSTOMER.id,
      deliveryChallanIds: [DC_ID],
      salesOrderId: SO.id,
      documentDate: '2026-12-09',
      dueDate: '2027-01-08',
      paymentTermId: TERM.id,
      notes: 'Thank you',
      lines: [
        {
          itemId: ROD.id,
          qty: '7.000',
          uomId: null,
          rate: '140.00',
          discountPct: '2.50',
          gstRate: '18',
          deliveryChallanLineId: DC_ROD_LINE,
        },
      ],
    });
    expect(
      toSalesInvoiceInput({
        ...values,
        salesOrderId: '',
        paymentTermId: '',
        dueDate: '',
        lines: [emptySalesInvoiceLine()],
      }),
    ).toMatchObject({
      salesOrderId: null,
      paymentTermId: null,
      dueDate: '',
      lines: [{ deliveryChallanLineId: '' }],
    });
  });

  it('names one error target per chosen challan', () => {
    expect(salesInvoiceErrorHeader(2)).toEqual(
      expect.arrayContaining([
        'deliveryChallanIds',
        'deliveryChallanIds[0]',
        'deliveryChallanIds[1]',
      ]),
    );
  });
});

describe('challan lines on an invoice', () => {
  it('adding drops blank lines and skips challan lines already on the invoice', () => {
    const added = linesFromBillable(BILLABLE);
    const once = addChallanLines([emptySalesInvoiceLine()], added);
    expect(once).toEqual(added);
    expect(addChallanLines(once, added)).toEqual(once);
  });

  it('removing drops that challan’s lines only', () => {
    const added = linesFromBillable(BILLABLE);
    const typed = { ...emptySalesInvoiceLine(), itemId: BOLT.id };
    expect(removeChallanLines([...added, typed], new Set([DC_ROD_LINE]))).toEqual([typed]);
  });

  it('preselects the sales order only when every chosen challan shares it', () => {
    expect(commonSalesOrderId([{ salesOrder: SO }, { salesOrder: SO }])).toBe(SO.id);
    expect(commonSalesOrderId([{ salesOrder: SO }, { salesOrder: null }])).toBe('');
    expect(commonSalesOrderId([])).toBe('');
  });

  it('offers the chosen challans’ sales orders, searched, without duplicates', async () => {
    const other = { id: '2c3d4e5f-6a7b-4c8d-9e0f-1a2b3c4d5e6f', number: 'SOR-1226-0009' };
    const source = challanOrderOptions([SO, SO, other]);
    const signal = new AbortController().signal;
    const all = await source.fetch({}, signal);
    expect(all.items.map((option) => option.code)).toEqual(['SOR-1226-0004', 'SOR-1226-0009']);
    const searched = await source.fetch({ q: '0009' }, signal);
    expect(searched.items.map((option) => option.id)).toEqual([other.id]);
  });

  it('parses the billable answer of the API', () => {
    expect(salesInvoiceBillableSchema.parse(BILLABLE)).toEqual(BILLABLE);
  });
});
