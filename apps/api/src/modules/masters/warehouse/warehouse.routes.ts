/**
 * Warehouse master routes (contract `masters/warehouse-payment-term.ts`, permissions
 * `masters.warehouse.*`). Each route declares its access, validates with the shared Zod schemas
 * and calls the service. Nothing else lives here.
 *
 *   GET   /api/masters/warehouses                 list (paged, search, sort, status)  .view
 *   GET   /api/masters/warehouses/options         dropdown (active, include)          signed in*
 *   GET   /api/masters/warehouses/next-code       suggested code `WH-0001`            .create
 *   GET   /api/masters/warehouses/export          Excel (.xlsx) of all pages of the filters     .export
 *   GET   /api/masters/warehouses/:id             one warehouse                       .view
 *   POST  /api/masters/warehouses                 create                              .create
 *   PATCH /api/masters/warehouses/:id             update                              .edit
 *   POST  /api/masters/warehouses/:id/deactivate  deactivate                          .deactivate
 *   POST  /api/masters/warehouses/:id/activate    activate                            .deactivate
 *
 * Bulk import (`masters.warehouse.import`) comes with the Excel import feature.
 */
import {
  API_BASE_PATH,
  idParamsSchema,
  nextCodeResponseSchema,
  optionsQuerySchema,
  optionsResponseSchema,
  warehouseInputSchema,
  warehouseListQuerySchema,
  warehouseListResponseSchema,
  warehouseSchema,
} from '@erp/shared';
import type { FastifyPluginCallback } from 'fastify';
import { sendXlsx, toXlsx, xlsxFileName, type XlsxColumn } from '../../../core/export/xlsx.js';
import type { ZodTypeProvider } from '../../../core/http/validation.js';
import { serviceContext } from '../../../core/tenant/request-scope.js';
import type { WarehouseRow } from './warehouse.repo.js';
import {
  createWarehouse,
  exportWarehouses,
  getWarehouse,
  listWarehouseOptions,
  listWarehousePage,
  setWarehouseActive,
  suggestWarehouseCode,
  updateWarehouseRecord,
} from './warehouse.service.js';

const BASE = `${API_BASE_PATH}/masters/warehouses`;

const EXPORT_COLUMNS: readonly XlsxColumn<WarehouseRow>[] = [
  { header: 'Code', value: (row) => row.code },
  { header: 'Name', value: (row) => row.name },
  { header: 'Address', value: (row) => row.address },
  { header: 'Uses bins', value: (row) => (row.usesBins ? 'Yes' : 'No') },
  { header: 'Status', value: (row) => (row.isActive ? 'Active' : 'Inactive') },
];

export const warehouseRoutes: FastifyPluginCallback = (app, _options, done) => {
  const routes = app.withTypeProvider<ZodTypeProvider>();

  routes.get(
    BASE,
    {
      config: { access: { permission: 'masters.warehouse.view' } },
      schema: {
        querystring: warehouseListQuerySchema,
        response: { 200: warehouseListResponseSchema },
      },
    },
    (request) => listWarehousePage(serviceContext(request), request.query),
  );

  routes.get(
    `${BASE}/options`,
    {
      // Dropdown rule (owner, 2026-12-09): any signed-in user of the company may pick a warehouse
      // on the screens they are allowed to use (stock documents) without the Warehouses screen
      // itself. It returns only id, code, name and active flag of the company's own records.
      config: { access: 'authenticated' },
      schema: { querystring: optionsQuerySchema, response: { 200: optionsResponseSchema } },
    },
    (request) => listWarehouseOptions(serviceContext(request), request.query),
  );

  routes.get(
    `${BASE}/next-code`,
    {
      // Only someone who may create a warehouse needs the suggestion for the new-record form.
      config: { access: { permission: 'masters.warehouse.create' } },
      schema: { response: { 200: nextCodeResponseSchema } },
    },
    (request) => suggestWarehouseCode(serviceContext(request)),
  );

  routes.get(
    `${BASE}/export`,
    {
      config: { access: { permission: 'masters.warehouse.export' } },
      schema: { querystring: warehouseListQuerySchema },
    },
    async (request, reply) => {
      const rows = await exportWarehouses(serviceContext(request), request.query);
      return sendXlsx(
        reply,
        xlsxFileName('warehouses'),
        await toXlsx(EXPORT_COLUMNS, rows, 'Warehouses'),
      );
    },
  );

  routes.get(
    `${BASE}/:id`,
    {
      config: { access: { permission: 'masters.warehouse.view' } },
      schema: { params: idParamsSchema, response: { 200: warehouseSchema } },
    },
    (request) => getWarehouse(serviceContext(request), request.params.id),
  );

  routes.post(
    BASE,
    {
      config: { access: { permission: 'masters.warehouse.create' } },
      schema: { body: warehouseInputSchema, response: { 201: warehouseSchema } },
    },
    async (request, reply) => {
      const created = await createWarehouse(serviceContext(request), request.body);
      return reply.code(201).send(created);
    },
  );

  routes.patch(
    `${BASE}/:id`,
    {
      config: { access: { permission: 'masters.warehouse.edit' } },
      schema: {
        params: idParamsSchema,
        body: warehouseInputSchema,
        response: { 200: warehouseSchema },
      },
    },
    (request) => updateWarehouseRecord(serviceContext(request), request.params.id, request.body),
  );

  routes.post(
    `${BASE}/:id/deactivate`,
    {
      config: { access: { permission: 'masters.warehouse.deactivate' } },
      schema: { params: idParamsSchema, response: { 200: warehouseSchema } },
    },
    (request) => setWarehouseActive(serviceContext(request), request.params.id, false),
  );

  routes.post(
    `${BASE}/:id/activate`,
    {
      config: { access: { permission: 'masters.warehouse.deactivate' } },
      schema: { params: idParamsSchema, response: { 200: warehouseSchema } },
    },
    (request) => setWarehouseActive(serviceContext(request), request.params.id, true),
  );

  done();
};
