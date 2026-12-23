/**
 * Bin master routes (contract `inventory/bin.ts`, permissions `inventory.bin.*`). Each route
 * declares its access, validates with the shared Zod schemas and calls the service.
 *
 *   GET   /api/inventory/bins                 list (paged, search, sort, status, warehouse)  .view
 *   GET   /api/inventory/bins/options         one warehouse's bins + usesBins               signed in*
 *   GET   /api/inventory/bins/export          Excel (.xlsx) of all pages of the filters       .export
 *   GET   /api/inventory/bins/:id             one bin                                        .view
 *   POST  /api/inventory/bins                 create                                         .create
 *   PATCH /api/inventory/bins/:id             update (code, name)                            .edit
 *   POST  /api/inventory/bins/:id/deactivate  deactivate (refused while it holds stock)      .deactivate
 *   POST  /api/inventory/bins/:id/activate    activate                                       .deactivate
 */
import {
  API_BASE_PATH,
  binInputSchema,
  binListQuerySchema,
  binListResponseSchema,
  binOptionsQuerySchema,
  binOptionsResponseSchema,
  binSchema,
  idParamsSchema,
} from '@erp/shared';
import type { FastifyPluginCallback } from 'fastify';
import { sendXlsx, toXlsx, xlsxFileName, type XlsxColumn } from '../../../core/export/xlsx.js';
import type { ZodTypeProvider } from '../../../core/http/validation.js';
import { serviceContext } from '../../../core/tenant/request-scope.js';
import type { BinRow } from './bin.repo.js';
import {
  createBin,
  exportBins,
  getBin,
  listBinOptions,
  listBinPage,
  setBinActive,
  updateBinRecord,
} from './bin.service.js';

const BASE = `${API_BASE_PATH}/inventory/bins`;

const EXPORT_COLUMNS: readonly XlsxColumn<BinRow>[] = [
  { header: 'Warehouse', value: (row) => row.warehouseCode },
  { header: 'Code', value: (row) => row.code },
  { header: 'Name', value: (row) => row.name },
  { header: 'Status', value: (row) => (row.isActive ? 'Active' : 'Inactive') },
];

export const binRoutes: FastifyPluginCallback = (app, _options, done) => {
  const routes = app.withTypeProvider<ZodTypeProvider>();

  routes.get(
    BASE,
    {
      config: { access: { permission: 'inventory.bin.view' } },
      schema: { querystring: binListQuerySchema, response: { 200: binListResponseSchema } },
    },
    (request) => listBinPage(serviceContext(request), request.query),
  );

  routes.get(
    `${BASE}/options`,
    {
      // Same dropdown rule as warehouses: anyone signed in may pick a bin on the stock screens
      // they may use. Only id, code, name and active flag of the company's own bins.
      config: { access: 'authenticated' },
      schema: { querystring: binOptionsQuerySchema, response: { 200: binOptionsResponseSchema } },
    },
    (request) => listBinOptions(serviceContext(request), request.query),
  );

  routes.get(
    `${BASE}/export`,
    {
      config: { access: { permission: 'inventory.bin.export' } },
      schema: { querystring: binListQuerySchema },
    },
    async (request, reply) => {
      const rows = await exportBins(serviceContext(request), request.query);
      return sendXlsx(reply, xlsxFileName('bins'), await toXlsx(EXPORT_COLUMNS, rows, 'Bins'));
    },
  );

  routes.get(
    `${BASE}/:id`,
    {
      config: { access: { permission: 'inventory.bin.view' } },
      schema: { params: idParamsSchema, response: { 200: binSchema } },
    },
    (request) => getBin(serviceContext(request), request.params.id),
  );

  routes.post(
    BASE,
    {
      config: { access: { permission: 'inventory.bin.create' } },
      schema: { body: binInputSchema, response: { 201: binSchema } },
    },
    async (request, reply) => {
      const created = await createBin(serviceContext(request), request.body);
      return reply.code(201).send(created);
    },
  );

  routes.patch(
    `${BASE}/:id`,
    {
      config: { access: { permission: 'inventory.bin.edit' } },
      schema: { params: idParamsSchema, body: binInputSchema, response: { 200: binSchema } },
    },
    (request) => updateBinRecord(serviceContext(request), request.params.id, request.body),
  );

  routes.post(
    `${BASE}/:id/deactivate`,
    {
      config: { access: { permission: 'inventory.bin.deactivate' } },
      schema: { params: idParamsSchema, response: { 200: binSchema } },
    },
    (request) => setBinActive(serviceContext(request), request.params.id, false),
  );

  routes.post(
    `${BASE}/:id/activate`,
    {
      config: { access: { permission: 'inventory.bin.deactivate' } },
      schema: { params: idParamsSchema, response: { 200: binSchema } },
    },
    (request) => setBinActive(serviceContext(request), request.params.id, true),
  );

  done();
};
