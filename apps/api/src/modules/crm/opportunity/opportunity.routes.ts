/**
 * CRM opportunity (pipeline) routes (contract `crm/crm.ts`, permissions `crm.opportunity.*`).
 * Each route declares its access, validates with the shared Zod schemas and calls the service.
 *
 *   GET   /api/crm/opportunities            list (paged, search, sort, stage, ownerId)  crm.opportunity.view
 *   GET   /api/crm/opportunities/options    dropdown (title search, include)           signed in*
 *   GET   /api/crm/opportunities/export     Excel (.xlsx) of all pages of the filters   crm.opportunity.export
 *   GET   /api/crm/opportunities/:id        one opportunity                            crm.opportunity.view
 *   POST  /api/crm/opportunities            create                                     crm.opportunity.create
 *   PATCH /api/crm/opportunities/:id        update (full input)                        crm.opportunity.edit
 *   PATCH /api/crm/opportunities/:id/stage  move on the pipeline board                 crm.opportunity.edit
 *
 * * Any signed-in user may pick an opportunity (a quotation's optional link) without the screen.
 */
import {
  API_BASE_PATH,
  idParamsSchema,
  OPPORTUNITY_STAGES,
  opportunityInputSchema,
  opportunityListQuerySchema,
  opportunityListResponseSchema,
  opportunitySchema,
  opportunityStageInputSchema,
  optionsQuerySchema,
  optionsResponseSchema,
} from '@erp/shared';
import type { FastifyPluginCallback } from 'fastify';
import { sendXlsx, toXlsx, xlsxFileName, type XlsxColumn } from '../../../core/export/xlsx.js';
import type { ZodTypeProvider } from '../../../core/http/validation.js';
import { serviceContext } from '../../../core/tenant/request-scope.js';
import type { OpportunityRow } from './opportunity.repo.js';
import {
  createOpportunity,
  exportOpportunities,
  getOpportunity,
  listOpportunityOptions,
  listOpportunityPage,
  moveOpportunityStage,
  updateOpportunityRecord,
} from './opportunity.service.js';

const BASE = `${API_BASE_PATH}/crm/opportunities`;

const EXPORT_COLUMNS: readonly XlsxColumn<OpportunityRow>[] = [
  { header: 'Title', value: (row) => row.title },
  { header: 'Lead', value: (row) => row.leadPersonName },
  { header: 'Customer code', value: (row) => row.customerCode },
  { header: 'Customer', value: (row) => row.customerName },
  { header: 'Stage', value: (row) => OPPORTUNITY_STAGES[row.stage] },
  { header: 'Expected value', value: (row) => row.expectedValue, numeric: true },
  { header: 'Expected close date', value: (row) => row.expectedCloseDate },
  { header: 'Owner', value: (row) => row.ownerName },
  { header: 'Notes', value: (row) => row.notes },
  { header: 'Closed at', value: (row) => row.closedAt },
];

export const opportunityRoutes: FastifyPluginCallback = (app, _options, done) => {
  const routes = app.withTypeProvider<ZodTypeProvider>();

  routes.get(
    BASE,
    {
      config: { access: { permission: 'crm.opportunity.view' } },
      schema: {
        querystring: opportunityListQuerySchema,
        response: { 200: opportunityListResponseSchema },
      },
    },
    (request) => listOpportunityPage(serviceContext(request), request.query),
  );

  routes.get(
    `${BASE}/options`,
    {
      // Dropdown rule: any signed-in user of the company may pick an opportunity on the screens
      // they are allowed to use (a quotation's optional link). Only id and title are returned.
      config: { access: 'authenticated' },
      schema: { querystring: optionsQuerySchema, response: { 200: optionsResponseSchema } },
    },
    (request) => listOpportunityOptions(serviceContext(request), request.query),
  );

  routes.get(
    `${BASE}/export`,
    {
      config: { access: { permission: 'crm.opportunity.export' } },
      schema: { querystring: opportunityListQuerySchema },
    },
    async (request, reply) => {
      const rows = await exportOpportunities(serviceContext(request), request.query);
      return sendXlsx(
        reply,
        xlsxFileName('opportunities'),
        await toXlsx(EXPORT_COLUMNS, rows, 'Opportunities'),
      );
    },
  );

  routes.get(
    `${BASE}/:id`,
    {
      config: { access: { permission: 'crm.opportunity.view' } },
      schema: { params: idParamsSchema, response: { 200: opportunitySchema } },
    },
    (request) => getOpportunity(serviceContext(request), request.params.id),
  );

  routes.post(
    BASE,
    {
      config: { access: { permission: 'crm.opportunity.create' } },
      schema: { body: opportunityInputSchema, response: { 201: opportunitySchema } },
    },
    async (request, reply) => {
      const created = await createOpportunity(serviceContext(request), request.body);
      return reply.code(201).send(created);
    },
  );

  routes.patch(
    `${BASE}/:id`,
    {
      config: { access: { permission: 'crm.opportunity.edit' } },
      schema: {
        params: idParamsSchema,
        body: opportunityInputSchema,
        response: { 200: opportunitySchema },
      },
    },
    (request) => updateOpportunityRecord(serviceContext(request), request.params.id, request.body),
  );

  routes.patch(
    `${BASE}/:id/stage`,
    {
      config: { access: { permission: 'crm.opportunity.edit' } },
      schema: {
        params: idParamsSchema,
        body: opportunityStageInputSchema,
        response: { 200: opportunitySchema },
      },
    },
    (request) =>
      moveOpportunityStage(serviceContext(request), request.params.id, request.body.stage),
  );

  done();
};
