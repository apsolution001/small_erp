/**
 * Shift master routes (contract `masters/shift.ts`, permissions
 * `masters.shift.*`). Each route declares its access, validates with the shared Zod schemas
 * and calls the service. Nothing else lives here.
 *
 *   GET   /api/masters/shifts                 list (paged, search, sort, status)  .view
 *   GET   /api/masters/shifts/options         dropdown (active, include)          signed in*
 *   GET   /api/masters/shifts/export          Excel (.xlsx) of all pages of the filters     .export
 *   GET   /api/masters/shifts/:id             one shift                           .view
 *   POST  /api/masters/shifts                 create                              .create
 *   PATCH /api/masters/shifts/:id             update                              .edit
 *   POST  /api/masters/shifts/:id/deactivate  deactivate                          .deactivate
 *   POST  /api/masters/shifts/:id/activate    activate                            .deactivate
 *
 * No `next-code` (shifts have no code) and no Excel import (a company has only a few shifts).
 */
import {
  API_BASE_PATH,
  idParamsSchema,
  optionsQuerySchema,
  optionsResponseSchema,
  shiftInputSchema,
  shiftListQuerySchema,
  shiftListResponseSchema,
  shiftSchema,
} from '@erp/shared';
import type { FastifyPluginCallback } from 'fastify';
import { sendXlsx, toXlsx, xlsxFileName, type XlsxColumn } from '../../../core/export/xlsx.js';
import type { ZodTypeProvider } from '../../../core/http/validation.js';
import { serviceContext } from '../../../core/tenant/request-scope.js';
import type { ShiftRow } from './shift.repo.js';
import {
  createShift,
  exportShifts,
  getShift,
  listShiftOptions,
  listShiftPage,
  setShiftActive,
  updateShiftRecord,
} from './shift.service.js';

const BASE = `${API_BASE_PATH}/masters/shifts`;

const EXPORT_COLUMNS: readonly XlsxColumn<ShiftRow>[] = [
  { header: 'Name', value: (row) => row.name },
  { header: 'Start time', value: (row) => row.startTime },
  { header: 'End time', value: (row) => row.endTime },
  { header: 'Status', value: (row) => (row.isActive ? 'Active' : 'Inactive') },
];

export const shiftRoutes: FastifyPluginCallback = (app, _options, done) => {
  const routes = app.withTypeProvider<ZodTypeProvider>();

  routes.get(
    BASE,
    {
      config: { access: { permission: 'masters.shift.view' } },
      schema: {
        querystring: shiftListQuerySchema,
        response: { 200: shiftListResponseSchema },
      },
    },
    (request) => listShiftPage(serviceContext(request), request.query),
  );

  routes.get(
    `${BASE}/options`,
    {
      // Dropdown rule (owner, 2026-12-09): any signed-in user of the company may pick a shift on
      // the screens they are allowed to use (Daily Production Entry) without the Shifts screen
      // itself. It returns only id, name and active flag of the company's own records.
      config: { access: 'authenticated' },
      schema: { querystring: optionsQuerySchema, response: { 200: optionsResponseSchema } },
    },
    (request) => listShiftOptions(serviceContext(request), request.query),
  );

  routes.get(
    `${BASE}/export`,
    {
      config: { access: { permission: 'masters.shift.export' } },
      schema: { querystring: shiftListQuerySchema },
    },
    async (request, reply) => {
      const rows = await exportShifts(serviceContext(request), request.query);
      return sendXlsx(reply, xlsxFileName('shifts'), await toXlsx(EXPORT_COLUMNS, rows, 'Shifts'));
    },
  );

  routes.get(
    `${BASE}/:id`,
    {
      config: { access: { permission: 'masters.shift.view' } },
      schema: { params: idParamsSchema, response: { 200: shiftSchema } },
    },
    (request) => getShift(serviceContext(request), request.params.id),
  );

  routes.post(
    BASE,
    {
      config: { access: { permission: 'masters.shift.create' } },
      schema: { body: shiftInputSchema, response: { 201: shiftSchema } },
    },
    async (request, reply) => {
      const created = await createShift(serviceContext(request), request.body);
      return reply.code(201).send(created);
    },
  );

  routes.patch(
    `${BASE}/:id`,
    {
      config: { access: { permission: 'masters.shift.edit' } },
      schema: {
        params: idParamsSchema,
        body: shiftInputSchema,
        response: { 200: shiftSchema },
      },
    },
    (request) => updateShiftRecord(serviceContext(request), request.params.id, request.body),
  );

  routes.post(
    `${BASE}/:id/deactivate`,
    {
      config: { access: { permission: 'masters.shift.deactivate' } },
      schema: { params: idParamsSchema, response: { 200: shiftSchema } },
    },
    (request) => setShiftActive(serviceContext(request), request.params.id, false),
  );

  routes.post(
    `${BASE}/:id/activate`,
    {
      config: { access: { permission: 'masters.shift.deactivate' } },
      schema: { params: idParamsSchema, response: { 200: shiftSchema } },
    },
    (request) => setShiftActive(serviceContext(request), request.params.id, true),
  );

  done();
};
