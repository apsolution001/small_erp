/**
 * Supplier master routes (contract `masters/parties.ts`, permissions `masters.supplier.*`). Copies
 * the UOM routes: each route declares its access, validates with the shared Zod schemas and calls
 * the service. Nothing else lives here.
 *
 *   GET   /api/masters/suppliers                 list (paged, search, sort, status)  masters.supplier.view
 *   GET   /api/masters/suppliers/options         dropdown (active, include)          signed in*
 *   GET   /api/masters/suppliers/next-code       suggested code (SUPP-0001 …)        masters.supplier.create
 *   GET   /api/masters/suppliers/export          Excel (.xlsx) of all pages of the filters     masters.supplier.export
 *   GET   /api/masters/suppliers/:id             one supplier + its people          masters.supplier.view
 *   POST  /api/masters/suppliers                 create                              masters.supplier.create
 *   PATCH /api/masters/suppliers/:id             update (full record)                masters.supplier.edit
 *   POST  /api/masters/suppliers/:id/deactivate  deactivate                          masters.supplier.deactivate
 *   POST  /api/masters/suppliers/:id/activate    activate                            masters.supplier.deactivate
 *
 * GET /:id, POST and PATCH answer the supplier WITH its active contact persons (detail schema);
 * the body carries the full list of people (`contactPersons`).
 *
 * Bulk import (`masters.supplier.import`) comes with the Excel import feature.
 */
import {
  API_BASE_PATH,
  idParamsSchema,
  nextCodeResponseSchema,
  optionsQuerySchema,
  optionsResponseSchema,
  supplierInputSchema,
  supplierListQuerySchema,
  supplierListResponseSchema,
  supplierDetailSchema,
  supplierSchema,
} from '@erp/shared';
import type { FastifyPluginCallback } from 'fastify';
import { sendXlsx, toXlsx, xlsxFileName, type XlsxColumn } from '../../../core/export/xlsx.js';
import type { ZodTypeProvider } from '../../../core/http/validation.js';
import { serviceContext } from '../../../core/tenant/request-scope.js';
import type { SupplierRow } from './supplier.repo.js';
import {
  createSupplier,
  exportSuppliers,
  getSupplier,
  listSupplierOptions,
  listSupplierPage,
  nextSupplierCode,
  setSupplierActive,
  stateName,
  updateSupplierRecord,
} from './supplier.service.js';

const BASE = `${API_BASE_PATH}/masters/suppliers`;

const EXPORT_COLUMNS: readonly XlsxColumn<SupplierRow>[] = [
  { header: 'Code', value: (row) => row.code },
  { header: 'Name', value: (row) => row.name },
  { header: 'Primary contact', value: (row) => row.primaryContact },
  { header: 'Mobile', value: (row) => row.mobile },
  { header: 'Email', value: (row) => row.email },
  { header: 'GSTIN', value: (row) => row.gstin },
  { header: 'Address', value: (row) => row.address },
  { header: 'City', value: (row) => row.city },
  { header: 'State', value: (row) => stateName(row.stateCode) ?? row.stateCode },
  { header: 'State code', value: (row) => row.stateCode },
  { header: 'Pincode', value: (row) => row.pincode },
  { header: 'Payment term', value: (row) => row.paymentTermName },
  { header: 'Status', value: (row) => (row.isActive ? 'Active' : 'Inactive') },
];

export const supplierRoutes: FastifyPluginCallback = (app, _options, done) => {
  const routes = app.withTypeProvider<ZodTypeProvider>();

  routes.get(
    BASE,
    {
      config: { access: { permission: 'masters.supplier.view' } },
      schema: {
        querystring: supplierListQuerySchema,
        response: { 200: supplierListResponseSchema },
      },
    },
    (request) => listSupplierPage(serviceContext(request), request.query),
  );

  routes.get(
    `${BASE}/options`,
    {
      // Dropdown rule (owner, 2026-12-09): any signed-in user of the company may pick a supplier
      // on the screens they are allowed to use (e.g. a purchase order) without needing the
      // Supplier screen itself. It returns only id, code, name and active flag of the company's
      // own records.
      config: { access: 'authenticated' },
      schema: { querystring: optionsQuerySchema, response: { 200: optionsResponseSchema } },
    },
    (request) => listSupplierOptions(serviceContext(request), request.query),
  );

  routes.get(
    `${BASE}/next-code`,
    {
      config: { access: { permission: 'masters.supplier.create' } },
      schema: { response: { 200: nextCodeResponseSchema } },
    },
    (request) => nextSupplierCode(serviceContext(request)),
  );

  routes.get(
    `${BASE}/export`,
    {
      config: { access: { permission: 'masters.supplier.export' } },
      schema: { querystring: supplierListQuerySchema },
    },
    async (request, reply) => {
      const rows = await exportSuppliers(serviceContext(request), request.query);
      return sendXlsx(
        reply,
        xlsxFileName('suppliers'),
        await toXlsx(EXPORT_COLUMNS, rows, 'Suppliers'),
      );
    },
  );

  routes.get(
    `${BASE}/:id`,
    {
      config: { access: { permission: 'masters.supplier.view' } },
      schema: { params: idParamsSchema, response: { 200: supplierDetailSchema } },
    },
    (request) => getSupplier(serviceContext(request), request.params.id),
  );

  routes.post(
    BASE,
    {
      config: { access: { permission: 'masters.supplier.create' } },
      schema: { body: supplierInputSchema, response: { 201: supplierDetailSchema } },
    },
    async (request, reply) => {
      const created = await createSupplier(serviceContext(request), request.body);
      return reply.code(201).send(created);
    },
  );

  routes.patch(
    `${BASE}/:id`,
    {
      config: { access: { permission: 'masters.supplier.edit' } },
      schema: {
        params: idParamsSchema,
        body: supplierInputSchema,
        response: { 200: supplierDetailSchema },
      },
    },
    (request) => updateSupplierRecord(serviceContext(request), request.params.id, request.body),
  );

  routes.post(
    `${BASE}/:id/deactivate`,
    {
      config: { access: { permission: 'masters.supplier.deactivate' } },
      schema: { params: idParamsSchema, response: { 200: supplierSchema } },
    },
    (request) => setSupplierActive(serviceContext(request), request.params.id, false),
  );

  routes.post(
    `${BASE}/:id/activate`,
    {
      config: { access: { permission: 'masters.supplier.deactivate' } },
      schema: { params: idParamsSchema, response: { 200: supplierSchema } },
    },
    (request) => setSupplierActive(serviceContext(request), request.params.id, true),
  );

  done();
};
