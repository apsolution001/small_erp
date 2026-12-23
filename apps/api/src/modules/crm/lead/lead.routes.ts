/**
 * CRM Leads routes (contract `crm/crm.ts`, permissions `crm.lead.*`). Same shape as the master
 * routes: each route declares its access, validates with the shared Zod schemas and calls the
 * service.
 *
 *   GET   /api/crm/leads              list (paged, search, sort, filters)  crm.lead.view
 *   GET   /api/crm/leads/options      dropdown (open stages, include)      signed in*
 *   GET   /api/crm/leads/export       Excel (.xlsx) of all pages of the filters  crm.lead.export
 *   GET   /api/crm/leads/:id          one lead                             crm.lead.view
 *   GET   /api/crm/leads/:id/timeline the lead's history (cursor paged)    crm.lead.view**
 *   POST  /api/crm/leads              create                               crm.lead.create
 *   PATCH /api/crm/leads/:id          update (full input)                  crm.lead.edit
 *   PATCH /api/crm/leads/:id/stage    move on the pipeline board           crm.lead.edit
 *   POST  /api/crm/leads/:id/convert  convert to customer                  crm.lead.edit
 *                                                                          + masters.customer.create
 *
 * * Any signed-in user may pick a lead (follow-ups, quotations) without the Leads screen.
 * ** Contact person and activity events only with those screens' view rights (filtered in
 *    `lead-timeline.service.ts`).
 *
 * GET /:id, POST and PATCH answer the lead WITH its other active contact persons
 * (`leadDetailSchema`); a board move answers the lead (`leadSchema`); converting answers the
 * customer with its people (the lead's listed people are moved to it).
 */
import {
  API_BASE_PATH,
  convertLeadInputSchema,
  convertLeadResponseSchema,
  idParamsSchema,
  LEAD_SOURCES,
  leadDetailSchema,
  leadInputSchema,
  leadListQuerySchema,
  leadListResponseSchema,
  leadSchema,
  leadStageMoveInputSchema,
  leadTimelineQuerySchema,
  leadTimelineResponseSchema,
  optionsQuerySchema,
  optionsResponseSchema,
  type PermissionKey,
} from '@erp/shared';
import type { FastifyPluginCallback } from 'fastify';
import { requireAuth } from '../../../core/auth/guard.js';
import { sendXlsx, toXlsx, xlsxFileName, type XlsxColumn } from '../../../core/export/xlsx.js';
import type { ZodTypeProvider } from '../../../core/http/validation.js';
import { requireAlso } from '../../../core/permissions/require-also.js';
import { serviceContext } from '../../../core/tenant/request-scope.js';
import type { LeadRow } from './lead.repo.js';
import {
  convertLead,
  createLead,
  exportLeads,
  getLead,
  listLeadOptions,
  listLeadPage,
  moveLeadStage,
  updateLeadRecord,
} from './lead.service.js';
import { getLeadTimeline } from './lead-timeline.service.js';

const BASE = `${API_BASE_PATH}/crm/leads`;

/** Converting creates a customer, so it also needs the Customer screen's create right. */
const CONVERT_ALSO_NEEDS: PermissionKey = 'masters.customer.create';

const EXPORT_COLUMNS: readonly XlsxColumn<LeadRow>[] = [
  { header: 'Title', value: (row) => row.title },
  { header: 'Person name', value: (row) => row.personName },
  { header: 'Company name', value: (row) => row.companyName },
  { header: 'Mobile', value: (row) => row.mobile },
  { header: 'Email', value: (row) => row.email },
  { header: 'Source', value: (row) => LEAD_SOURCES[row.source] },
  { header: 'Stage', value: (row) => row.stageName },
  { header: 'Customer code', value: (row) => row.customerCode },
  { header: 'Customer', value: (row) => row.customerName },
  { header: 'Expected value', value: (row) => row.expectedValue, numeric: true },
  { header: 'Expected close date', value: (row) => row.expectedCloseDate },
  { header: 'Assigned to', value: (row) => row.assignedToName },
  { header: 'Notes', value: (row) => row.notes },
  { header: 'Closed at', value: (row) => row.closedAt },
  { header: 'Created at', value: (row) => row.createdAt },
];

export const leadRoutes: FastifyPluginCallback = (app, _options, done) => {
  const routes = app.withTypeProvider<ZodTypeProvider>();

  routes.get(
    BASE,
    {
      config: { access: { permission: 'crm.lead.view' } },
      schema: { querystring: leadListQuerySchema, response: { 200: leadListResponseSchema } },
    },
    (request) => listLeadPage(serviceContext(request), request.query),
  );

  routes.get(
    `${BASE}/options`,
    {
      // Dropdown rule: any signed-in user of the company may pick a lead on the screens they are
      // allowed to use (follow-ups, quotations). Only id, person name, company name and the
      // "open stage" flag of the company's own leads are returned.
      config: { access: 'authenticated' },
      schema: { querystring: optionsQuerySchema, response: { 200: optionsResponseSchema } },
    },
    (request) => listLeadOptions(serviceContext(request), request.query),
  );

  routes.get(
    `${BASE}/export`,
    {
      config: { access: { permission: 'crm.lead.export' } },
      schema: { querystring: leadListQuerySchema },
    },
    async (request, reply) => {
      const rows = await exportLeads(serviceContext(request), request.query);
      return sendXlsx(reply, xlsxFileName('leads'), await toXlsx(EXPORT_COLUMNS, rows, 'Leads'));
    },
  );

  routes.get(
    `${BASE}/:id`,
    {
      config: { access: { permission: 'crm.lead.view' } },
      schema: { params: idParamsSchema, response: { 200: leadDetailSchema } },
    },
    (request) => getLead(serviceContext(request), request.params.id),
  );

  routes.get(
    `${BASE}/:id/timeline`,
    {
      config: { access: { permission: 'crm.lead.view' } },
      schema: {
        params: idParamsSchema,
        querystring: leadTimelineQuerySchema,
        response: { 200: leadTimelineResponseSchema },
      },
    },
    (request) =>
      getLeadTimeline(
        serviceContext(request),
        requireAuth(request),
        request.params.id,
        request.query,
      ),
  );

  routes.post(
    BASE,
    {
      config: { access: { permission: 'crm.lead.create' } },
      schema: { body: leadInputSchema, response: { 201: leadDetailSchema } },
    },
    async (request, reply) => {
      const created = await createLead(serviceContext(request), request.body);
      return reply.code(201).send(created);
    },
  );

  routes.patch(
    `${BASE}/:id`,
    {
      config: { access: { permission: 'crm.lead.edit' } },
      schema: {
        params: idParamsSchema,
        body: leadInputSchema,
        response: { 200: leadDetailSchema },
      },
    },
    (request) => updateLeadRecord(serviceContext(request), request.params.id, request.body),
  );

  routes.patch(
    `${BASE}/:id/stage`,
    {
      config: { access: { permission: 'crm.lead.edit' } },
      schema: {
        params: idParamsSchema,
        body: leadStageMoveInputSchema,
        response: { 200: leadSchema },
      },
    },
    (request) => moveLeadStage(serviceContext(request), request.params.id, request.body.stageId),
  );

  routes.post(
    `${BASE}/:id/convert`,
    {
      config: { access: { permission: 'crm.lead.edit' } },
      preParsing: async (request, _reply, payload) => {
        await requireAlso(request, [CONVERT_ALSO_NEEDS]);
        return payload;
      },
      schema: {
        params: idParamsSchema,
        body: convertLeadInputSchema,
        response: { 200: convertLeadResponseSchema },
      },
    },
    (request) => convertLead(serviceContext(request), request.params.id, request.body),
  );

  done();
};
