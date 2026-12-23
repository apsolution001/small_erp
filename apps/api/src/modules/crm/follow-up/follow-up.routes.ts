/**
 * CRM Follow-ups routes (contract `crm/crm.ts`, permissions `crm.followUp.*`). Same shape as the
 * master routes: each route declares its access, validates with the shared Zod schemas and calls
 * the service.
 *
 *   GET   /api/crm/follow-ups          list (paged, search, sort, filters)  crm.followUp.view
 *   GET   /api/crm/follow-ups/export   Excel (.xlsx) of all pages of the filters      crm.followUp.export
 *   GET   /api/crm/follow-ups/:id      one follow-up                        crm.followUp.view
 *   POST  /api/crm/follow-ups          create                               crm.followUp.create
 *   PATCH /api/crm/follow-ups/:id      update (full input)                  crm.followUp.edit
 */
import {
  API_BASE_PATH,
  FOLLOW_UP_STATUSES,
  FOLLOW_UP_TYPES,
  followUpInputSchema,
  followUpListQuerySchema,
  followUpListResponseSchema,
  followUpSchema,
  idParamsSchema,
} from '@erp/shared';
import type { FastifyPluginCallback } from 'fastify';
import { sendXlsx, toXlsx, xlsxFileName, type XlsxColumn } from '../../../core/export/xlsx.js';
import type { ZodTypeProvider } from '../../../core/http/validation.js';
import { serviceContext } from '../../../core/tenant/request-scope.js';
import type { FollowUpRow } from './follow-up.repo.js';
import {
  createFollowUp,
  exportFollowUps,
  getFollowUp,
  listFollowUpPage,
  updateFollowUpRecord,
} from './follow-up.service.js';

const BASE = `${API_BASE_PATH}/crm/follow-ups`;

const EXPORT_COLUMNS: readonly XlsxColumn<FollowUpRow>[] = [
  { header: 'Due at', value: (row) => row.dueAt },
  { header: 'Type', value: (row) => FOLLOW_UP_TYPES[row.type] },
  { header: 'For', value: (row) => (row.leadId === null ? 'Customer' : 'Lead') },
  {
    header: 'Lead / customer',
    value: (row) =>
      row.leadId === null
        ? `${row.customerCode ?? ''} ${row.customerName ?? ''}`.trim()
        : row.leadPersonName,
  },
  { header: 'Assigned to', value: (row) => row.assignedToName },
  { header: 'Status', value: (row) => FOLLOW_UP_STATUSES[row.status] },
  { header: 'Notes', value: (row) => row.notes },
  { header: 'Outcome', value: (row) => row.outcome },
  { header: 'Completed at', value: (row) => row.completedAt },
];

export const followUpRoutes: FastifyPluginCallback = (app, _options, done) => {
  const routes = app.withTypeProvider<ZodTypeProvider>();

  routes.get(
    BASE,
    {
      config: { access: { permission: 'crm.followUp.view' } },
      schema: {
        querystring: followUpListQuerySchema,
        response: { 200: followUpListResponseSchema },
      },
    },
    (request) => listFollowUpPage(serviceContext(request), request.query),
  );

  routes.get(
    `${BASE}/export`,
    {
      config: { access: { permission: 'crm.followUp.export' } },
      schema: { querystring: followUpListQuerySchema },
    },
    async (request, reply) => {
      const rows = await exportFollowUps(serviceContext(request), request.query);
      return sendXlsx(
        reply,
        xlsxFileName('activities'),
        await toXlsx(EXPORT_COLUMNS, rows, 'Activities'),
      );
    },
  );

  routes.get(
    `${BASE}/:id`,
    {
      config: { access: { permission: 'crm.followUp.view' } },
      schema: { params: idParamsSchema, response: { 200: followUpSchema } },
    },
    (request) => getFollowUp(serviceContext(request), request.params.id),
  );

  routes.post(
    BASE,
    {
      config: { access: { permission: 'crm.followUp.create' } },
      schema: { body: followUpInputSchema, response: { 201: followUpSchema } },
    },
    async (request, reply) => {
      const created = await createFollowUp(serviceContext(request), request.body);
      return reply.code(201).send(created);
    },
  );

  routes.patch(
    `${BASE}/:id`,
    {
      config: { access: { permission: 'crm.followUp.edit' } },
      schema: {
        params: idParamsSchema,
        body: followUpInputSchema,
        response: { 200: followUpSchema },
      },
    },
    (request) => updateFollowUpRecord(serviceContext(request), request.params.id, request.body),
  );

  done();
};
