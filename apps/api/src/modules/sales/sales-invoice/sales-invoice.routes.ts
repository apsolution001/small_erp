/**
 * Sales invoice routes (contract `sales/sales-invoice.ts`, permissions `sales.invoice.*`). Each
 * route declares its access, validates with the Zod schemas and calls the service.
 *
 *   GET    /api/sales/invoices                    list (paged, filters, search, sort)  sales.invoice.view
 *   GET    /api/sales/invoices/export             Excel of all pages of the filters   sales.invoice.export
 *   GET    /api/sales/invoices/challan-options    posted challans left to invoice     sales.invoice.view
 *   GET    /api/sales/invoices/billable/:id       a challan's lines left to invoice   sales.invoice.view
 *   GET    /api/sales/invoices/:id                one invoice with its lines          sales.invoice.view
 *   POST   /api/sales/invoices                    create a DRAFT                      sales.invoice.create
 *   PATCH  /api/sales/invoices/:id                edit a DRAFT (full input)           sales.invoice.edit
 *   DELETE /api/sales/invoices/:id                delete a DRAFT (204)                sales.invoice.edit
 *   POST   /api/sales/invoices/:id/post           post: INV number (no stock moves)   sales.invoice.post
 *   POST   /api/sales/invoices/:id/cancel         cancel a posted invoice             sales.invoice.cancel
 *   GET    /api/sales/invoices/:id/pdf            the tax invoice as an A4 PDF        sales.invoice.print
 *
 * Deleting a draft uses `edit`: the permission registry has no `delete` action for documents. The
 * two form helpers need only `view`: every invoice screen already requires it, and they show
 * nothing an invoice does not show (challan numbers, items, rates).
 */
import {
  API_BASE_PATH,
  BILL_PAYMENT_STATUSES,
  billPaymentStatus,
  idParamsSchema,
  optionsResponseSchema,
  paiseToMoney,
  salesInvoiceBillableSchema,
  salesInvoiceChallanOptionsQuerySchema,
  salesInvoiceInputSchema,
  salesInvoiceListQuerySchema,
  salesInvoiceListResponseSchema,
  salesInvoiceSchema,
  toPaise,
} from '@erp/shared';
import type { FastifyPluginCallback } from 'fastify';
import { sendXlsx, toXlsx, xlsxFileName, type XlsxColumn } from '../../../core/export/xlsx.js';
import type { ZodTypeProvider } from '../../../core/http/validation.js';
import { sendPdf } from '../../../core/pdf/pdf.plugin.js';
import { serviceContext } from '../../../core/tenant/request-scope.js';
import { printFilesOf } from '../../settings/company/company-print.js';
import { printSalesInvoice } from './sales-invoice-print.js';
import {
  getBillableChallan,
  listBillableChallanOptions,
} from './sales-invoice-billable.service.js';
import {
  cancelInvoice,
  createInvoice,
  deleteInvoice,
  exportInvoices,
  getInvoice,
  listInvoicePage,
  postInvoice,
  updateInvoice,
  type InvoiceExportRow,
} from './sales-invoice.service.js';

const BASE = `${API_BASE_PATH}/sales/invoices`;

const STATUS_LABEL: Readonly<Record<string, string>> = {
  DRAFT: 'Draft',
  POSTED: 'Posted',
  CANCELLED: 'Cancelled',
};

const EXPORT_COLUMNS: readonly XlsxColumn<InvoiceExportRow>[] = [
  { header: 'Number', value: (row) => row.number ?? 'Draft' },
  { header: 'Date', value: (row) => row.documentDate },
  { header: 'Status', value: (row) => STATUS_LABEL[row.status] ?? row.status },
  { header: 'Customer code', value: (row) => row.customerCode },
  { header: 'Customer', value: (row) => row.customerName },
  { header: 'Due date', value: (row) => row.dueDate },
  { header: 'Payment term', value: (row) => row.paymentTermName },
  { header: 'Sales order', value: (row) => row.salesOrderNumber },
  {
    header: 'Delivery challans',
    value: (row) => row.deliveryChallans.map((challan) => challan.number).join(' '),
  },
  { header: 'GST', value: (row) => (row.taxMode === 'INTRA' ? 'CGST + SGST' : 'IGST') },
  { header: 'Taxable', value: (row) => row.taxableTotal, numeric: true },
  { header: 'CGST', value: (row) => row.cgstTotal, numeric: true },
  { header: 'SGST', value: (row) => row.sgstTotal, numeric: true },
  { header: 'IGST', value: (row) => row.igstTotal, numeric: true },
  { header: 'Total', value: (row) => row.grandTotal, numeric: true },
  { header: 'Paid', value: (row) => row.paidAmount, numeric: true },
  {
    header: 'Balance',
    value: (row) => paiseToMoney(toPaise(row.grandTotal) - toPaise(row.paidAmount)),
    numeric: true,
  },
  {
    header: 'Payment',
    value: (row) => BILL_PAYMENT_STATUSES[billPaymentStatus(row.grandTotal, row.paidAmount)],
  },
];

export const salesInvoiceRoutes: FastifyPluginCallback = (app, _options, done) => {
  const routes = app.withTypeProvider<ZodTypeProvider>();

  routes.get(
    BASE,
    {
      config: { access: { permission: 'sales.invoice.view' } },
      schema: {
        querystring: salesInvoiceListQuerySchema,
        response: { 200: salesInvoiceListResponseSchema },
      },
    },
    (request) => listInvoicePage(serviceContext(request), request.query),
  );

  routes.get(
    `${BASE}/export`,
    {
      config: { access: { permission: 'sales.invoice.export' } },
      schema: { querystring: salesInvoiceListQuerySchema },
    },
    async (request, reply) => {
      const rows = await exportInvoices(serviceContext(request), request.query);
      const xlsx = await toXlsx(EXPORT_COLUMNS, rows, 'Sales invoices');
      return sendXlsx(reply, xlsxFileName('sales-invoices'), xlsx);
    },
  );

  routes.get(
    `${BASE}/challan-options`,
    {
      config: { access: { permission: 'sales.invoice.view' } },
      schema: {
        querystring: salesInvoiceChallanOptionsQuerySchema,
        response: { 200: optionsResponseSchema },
      },
    },
    (request) => listBillableChallanOptions(serviceContext(request), request.query),
  );

  routes.get(
    `${BASE}/billable/:id`,
    {
      config: { access: { permission: 'sales.invoice.view' } },
      schema: { params: idParamsSchema, response: { 200: salesInvoiceBillableSchema } },
    },
    (request) => getBillableChallan(serviceContext(request), request.params.id),
  );

  routes.get(
    `${BASE}/:id`,
    {
      config: { access: { permission: 'sales.invoice.view' } },
      schema: { params: idParamsSchema, response: { 200: salesInvoiceSchema } },
    },
    (request) => getInvoice(serviceContext(request), request.params.id),
  );

  routes.post(
    BASE,
    {
      config: { access: { permission: 'sales.invoice.create' } },
      schema: { body: salesInvoiceInputSchema, response: { 201: salesInvoiceSchema } },
    },
    async (request, reply) => {
      const created = await createInvoice(serviceContext(request), request.body);
      return reply.code(201).send(created);
    },
  );

  routes.patch(
    `${BASE}/:id`,
    {
      config: { access: { permission: 'sales.invoice.edit' } },
      schema: {
        params: idParamsSchema,
        body: salesInvoiceInputSchema,
        response: { 200: salesInvoiceSchema },
      },
    },
    (request) => updateInvoice(serviceContext(request), request.params.id, request.body),
  );

  routes.delete(
    `${BASE}/:id`,
    {
      config: { access: { permission: 'sales.invoice.edit' } },
      schema: { params: idParamsSchema },
    },
    async (request, reply) => {
      await deleteInvoice(serviceContext(request), request.params.id);
      return reply.code(204).send();
    },
  );

  routes.post(
    `${BASE}/:id/post`,
    {
      config: { access: { permission: 'sales.invoice.post' } },
      schema: { params: idParamsSchema, response: { 200: salesInvoiceSchema } },
    },
    (request) => postInvoice(serviceContext(request), request.params.id),
  );

  routes.post(
    `${BASE}/:id/cancel`,
    {
      config: { access: { permission: 'sales.invoice.cancel' } },
      schema: { params: idParamsSchema, response: { 200: salesInvoiceSchema } },
    },
    (request) => cancelInvoice(serviceContext(request), request.params.id),
  );

  routes.get(
    `${BASE}/:id/pdf`,
    {
      config: { access: { permission: 'sales.invoice.print' } },
      schema: { params: idParamsSchema },
    },
    async (request, reply) => {
      const pdf = await printSalesInvoice(
        serviceContext(request),
        printFilesOf(request),
        app.pdf,
        request.params.id,
      );
      return sendPdf(reply, pdf.fileName, pdf.bytes);
    },
  );

  done();
};
