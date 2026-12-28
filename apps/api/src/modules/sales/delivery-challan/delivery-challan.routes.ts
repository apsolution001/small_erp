/**
 * Delivery challan routes (contract `sales/delivery-challan.ts`, permissions
 * `sales.deliveryChallan.*`). Each route declares its access, validates with the shared Zod
 * schemas and calls the service.
 *
 *   GET    /api/sales/delivery-challans                 list (paged, search, filters)  view
 *   GET    /api/sales/delivery-challans/export          Excel of the filters           export
 *   GET    /api/sales/delivery-challans/:id             one challan with its lines     view
 *   GET    /api/sales/delivery-challans/:id/returnable  lines left to return           view
 *   POST   /api/sales/delivery-challans                 create a DRAFT                 create
 *   PATCH  /api/sales/delivery-challans/:id             update a DRAFT (full input)    edit
 *   DELETE /api/sales/delivery-challans/:id             delete a DRAFT                 edit
 *   POST   /api/sales/delivery-challans/:id/post        number + SO qty + stock OUT    post
 *   POST   /api/sales/delivery-challans/:id/cancel      SO qty back + stock IN again   cancel
 *   GET    /api/sales/delivery-challans/:id/pdf         the challan as an A4 PDF       print
 *
 * `returnable=true` keeps only POSTED challans with something left to return (list and export).
 * Deleting a draft uses `edit`: the permission registry has no `delete` action for documents.
 */
import {
  API_BASE_PATH,
  deliveryChallanInputSchema,
  deliveryChallanListQuerySchema,
  deliveryChallanListResponseSchema,
  deliveryChallanReturnableSchema,
  deliveryChallanSchema,
  idParamsSchema,
} from '@erp/shared';
import type { FastifyPluginCallback } from 'fastify';
import { sendXlsx, toXlsx, xlsxFileName, type XlsxColumn } from '../../../core/export/xlsx.js';
import type { ZodTypeProvider } from '../../../core/http/validation.js';
import { sendPdf } from '../../../core/pdf/pdf.plugin.js';
import { serviceContext } from '../../../core/tenant/request-scope.js';
import { printFilesOf } from '../../settings/company/company-print.js';
import { printDeliveryChallan } from './delivery-challan-print.js';
import type { DeliveryChallanHeaderRow } from './delivery-challan.repo.js';
import {
  cancelDeliveryChallan,
  createDeliveryChallan,
  deleteDeliveryChallan,
  deliveryChallanStatusLabel,
  exportDeliveryChallans,
  getDeliveryChallan,
  getDeliveryChallanReturnable,
  listDeliveryChallanPage,
  postDeliveryChallan,
  updateDeliveryChallan,
} from './delivery-challan.service.js';

const BASE = `${API_BASE_PATH}/sales/delivery-challans`;

const EXPORT_COLUMNS: readonly XlsxColumn<DeliveryChallanHeaderRow>[] = [
  { header: 'Number', value: (row) => row.number ?? 'Draft' },
  { header: 'Date', value: (row) => row.documentDate },
  { header: 'Customer code', value: (row) => row.customerCode },
  { header: 'Customer', value: (row) => row.customerName },
  { header: 'Sales order', value: (row) => row.salesOrderNumber },
  { header: 'Warehouse', value: (row) => row.warehouseName },
  { header: 'Vehicle no.', value: (row) => row.vehicleNo },
  { header: 'Transporter', value: (row) => row.transporter },
  { header: 'Status', value: (row) => deliveryChallanStatusLabel(row.status) },
];

export const deliveryChallanRoutes: FastifyPluginCallback = (app, _options, done) => {
  const routes = app.withTypeProvider<ZodTypeProvider>();

  routes.get(
    BASE,
    {
      config: { access: { permission: 'sales.deliveryChallan.view' } },
      schema: {
        querystring: deliveryChallanListQuerySchema,
        response: { 200: deliveryChallanListResponseSchema },
      },
    },
    (request) => listDeliveryChallanPage(serviceContext(request), request.query),
  );

  routes.get(
    `${BASE}/export`,
    {
      config: { access: { permission: 'sales.deliveryChallan.export' } },
      schema: { querystring: deliveryChallanListQuerySchema },
    },
    async (request, reply) => {
      const rows = await exportDeliveryChallans(serviceContext(request), request.query);
      const xlsx = await toXlsx(EXPORT_COLUMNS, rows, 'Delivery challans');
      return sendXlsx(reply, xlsxFileName('delivery-challans'), xlsx);
    },
  );

  routes.get(
    `${BASE}/:id`,
    {
      config: { access: { permission: 'sales.deliveryChallan.view' } },
      schema: { params: idParamsSchema, response: { 200: deliveryChallanSchema } },
    },
    (request) => getDeliveryChallan(serviceContext(request), request.params.id),
  );

  routes.get(
    `${BASE}/:id/returnable`,
    {
      config: { access: { permission: 'sales.deliveryChallan.view' } },
      schema: { params: idParamsSchema, response: { 200: deliveryChallanReturnableSchema } },
    },
    (request) => getDeliveryChallanReturnable(serviceContext(request), request.params.id),
  );

  routes.post(
    BASE,
    {
      config: { access: { permission: 'sales.deliveryChallan.create' } },
      schema: { body: deliveryChallanInputSchema, response: { 201: deliveryChallanSchema } },
    },
    async (request, reply) => {
      const created = await createDeliveryChallan(serviceContext(request), request.body);
      return reply.code(201).send(created);
    },
  );

  routes.patch(
    `${BASE}/:id`,
    {
      config: { access: { permission: 'sales.deliveryChallan.edit' } },
      schema: {
        params: idParamsSchema,
        body: deliveryChallanInputSchema,
        response: { 200: deliveryChallanSchema },
      },
    },
    (request) => updateDeliveryChallan(serviceContext(request), request.params.id, request.body),
  );

  routes.delete(
    `${BASE}/:id`,
    {
      config: { access: { permission: 'sales.deliveryChallan.edit' } },
      schema: { params: idParamsSchema },
    },
    async (request, reply) => {
      await deleteDeliveryChallan(serviceContext(request), request.params.id);
      return reply.code(204).send();
    },
  );

  routes.post(
    `${BASE}/:id/post`,
    {
      config: { access: { permission: 'sales.deliveryChallan.post' } },
      schema: { params: idParamsSchema, response: { 200: deliveryChallanSchema } },
    },
    (request) => postDeliveryChallan(serviceContext(request), request.params.id),
  );

  routes.post(
    `${BASE}/:id/cancel`,
    {
      config: { access: { permission: 'sales.deliveryChallan.cancel' } },
      schema: { params: idParamsSchema, response: { 200: deliveryChallanSchema } },
    },
    (request) => cancelDeliveryChallan(serviceContext(request), request.params.id),
  );

  routes.get(
    `${BASE}/:id/pdf`,
    {
      config: { access: { permission: 'sales.deliveryChallan.print' } },
      schema: { params: idParamsSchema },
    },
    async (request, reply) => {
      const pdf = await printDeliveryChallan(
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
