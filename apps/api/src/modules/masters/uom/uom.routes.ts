/**
 * UOM master routes (contract `masters/uom.ts`, permissions `masters.uom.*`). The reference for
 * every master: each route declares its access (permission), validates with the shared Zod
 * schemas and calls the service. Nothing else lives here.
 *
 *   GET   /api/masters/uoms                 list (paged, search, sort, status)   masters.uom.view
 *   GET   /api/masters/uoms/options         dropdown (active, include, truncated) signed in*
 *   GET   /api/masters/uoms/export          Excel (.xlsx) of all pages of the filters      masters.uom.export
 *   GET   /api/masters/uoms/:id             one unit                             masters.uom.view
 *   POST  /api/masters/uoms                 create                               masters.uom.create
 *   PATCH /api/masters/uoms/:id             update                               masters.uom.edit
 *   POST  /api/masters/uoms/:id/deactivate  deactivate                           masters.uom.deactivate
 *   POST  /api/masters/uoms/:id/activate    activate                             masters.uom.deactivate
 *
 * Bulk import (`masters.uom.import`) comes with the Excel import feature.
 */
import {
  API_BASE_PATH,
  idParamsSchema,
  optionsQuerySchema,
  optionsResponseSchema,
  uomInputSchema,
  uomListQuerySchema,
  uomListResponseSchema,
  uomSchema,
} from '@erp/shared';
import type { FastifyPluginCallback } from 'fastify';
import { sendXlsx, toXlsx, xlsxFileName, type XlsxColumn } from '../../../core/export/xlsx.js';
import type { ZodTypeProvider } from '../../../core/http/validation.js';
import { serviceContext } from '../../../core/tenant/request-scope.js';
import type { UomRow } from './uom.repo.js';
import {
  createUom,
  exportUoms,
  getUom,
  listUomOptions,
  listUomPage,
  setUomActive,
  updateUomRecord,
} from './uom.service.js';

const BASE = `${API_BASE_PATH}/masters/uoms`;

const EXPORT_COLUMNS: readonly XlsxColumn<UomRow>[] = [
  { header: 'Code', value: (row) => row.code },
  { header: 'Name', value: (row) => row.name },
  { header: 'Decimals', value: (row) => row.decimals, numeric: true },
  { header: 'Status', value: (row) => (row.isActive ? 'Active' : 'Inactive') },
];

export const uomRoutes: FastifyPluginCallback = (app, _options, done) => {
  const routes = app.withTypeProvider<ZodTypeProvider>();

  routes.get(
    BASE,
    {
      config: { access: { permission: 'masters.uom.view' } },
      schema: { querystring: uomListQuerySchema, response: { 200: uomListResponseSchema } },
    },
    (request) => listUomPage(serviceContext(request), request.query),
  );

  routes.get(
    `${BASE}/options`,
    {
      // Dropdown rule (owner, 2026-12-09): any signed-in user of the company may pick a unit on
      // the screens they are allowed to use (e.g. the Item form) without needing the UOM screen
      // itself. It returns only id, code, name and active flag of the company's own records.
      config: { access: 'authenticated' },
      schema: { querystring: optionsQuerySchema, response: { 200: optionsResponseSchema } },
    },
    (request) => listUomOptions(serviceContext(request), request.query),
  );

  routes.get(
    `${BASE}/export`,
    {
      config: { access: { permission: 'masters.uom.export' } },
      schema: { querystring: uomListQuerySchema },
    },
    async (request, reply) => {
      const rows = await exportUoms(serviceContext(request), request.query);
      return sendXlsx(reply, xlsxFileName('units'), await toXlsx(EXPORT_COLUMNS, rows, 'Units'));
    },
  );

  routes.get(
    `${BASE}/:id`,
    {
      config: { access: { permission: 'masters.uom.view' } },
      schema: { params: idParamsSchema, response: { 200: uomSchema } },
    },
    (request) => getUom(serviceContext(request), request.params.id),
  );

  routes.post(
    BASE,
    {
      config: { access: { permission: 'masters.uom.create' } },
      schema: { body: uomInputSchema, response: { 201: uomSchema } },
    },
    async (request, reply) => {
      const created = await createUom(serviceContext(request), request.body);
      return reply.code(201).send(created);
    },
  );

  routes.patch(
    `${BASE}/:id`,
    {
      config: { access: { permission: 'masters.uom.edit' } },
      schema: { params: idParamsSchema, body: uomInputSchema, response: { 200: uomSchema } },
    },
    (request) => updateUomRecord(serviceContext(request), request.params.id, request.body),
  );

  routes.post(
    `${BASE}/:id/deactivate`,
    {
      config: { access: { permission: 'masters.uom.deactivate' } },
      schema: { params: idParamsSchema, response: { 200: uomSchema } },
    },
    (request) => setUomActive(serviceContext(request), request.params.id, false),
  );

  routes.post(
    `${BASE}/:id/activate`,
    {
      config: { access: { permission: 'masters.uom.deactivate' } },
      schema: { params: idParamsSchema, response: { 200: uomSchema } },
    },
    (request) => setUomActive(serviceContext(request), request.params.id, true),
  );

  done();
};
