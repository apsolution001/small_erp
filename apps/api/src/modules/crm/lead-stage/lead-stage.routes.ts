/**
 * Lead stage routes (contract `crm/lead-stages.ts`, owner 2026-12-23). The stages are a section of
 * Company settings → CRM, so every write needs `masters.company.edit`. Each route declares its
 * access, validates with the shared Zod schemas and calls the service. Nothing else lives here.
 *
 *   GET   /api/crm/lead-stages                 every stage (incl. inactive) + lead counts  signed in*
 *   POST  /api/crm/lead-stages                 new OPEN stage (before Won)        masters.company.edit
 *   PUT   /api/crm/lead-stages/order           new order of the OPEN stages       masters.company.edit
 *   PUT   /api/crm/lead-stages/quotation-stage choose / clear the quotation stage  masters.company.edit
 *   PATCH /api/crm/lead-stages/:id             rename (any kind)                  masters.company.edit
 *   POST  /api/crm/lead-stages/:id/deactivate  deactivate an OPEN stage           masters.company.edit
 *   POST  /api/crm/lead-stages/:id/activate    activate an OPEN stage             masters.company.edit
 *
 * * Every signed-in user of the company needs the stages: the lead form, the list filter and the
 *   pipeline board show them. Only the company's own stage names, kinds and counts are returned.
 *
 * POST, PATCH, deactivate and activate answer the stage (`leadStageSchema`); PUT /order and
 * PUT /quotation-stage answer the whole pipeline (`leadStageListResponseSchema`).
 */
import {
  API_BASE_PATH,
  idParamsSchema,
  leadQuotationStageInputSchema,
  leadStageInputSchema,
  leadStageListResponseSchema,
  leadStageOrderInputSchema,
  leadStageSchema,
} from '@erp/shared';
import type { FastifyPluginCallback } from 'fastify';
import type { ZodTypeProvider } from '../../../core/http/validation.js';
import { serviceContext } from '../../../core/tenant/request-scope.js';
import {
  createLeadStage,
  listLeadStages,
  renameLeadStage,
  reorderLeadStages,
  setLeadStageActive,
  setQuotationStage,
} from './lead-stage.service.js';

const BASE = `${API_BASE_PATH}/crm/lead-stages`;
const EDIT = { permission: 'masters.company.edit' } as const;

export const leadStageRoutes: FastifyPluginCallback = (app, _options, done) => {
  const routes = app.withTypeProvider<ZodTypeProvider>();

  routes.get(
    BASE,
    {
      config: { access: 'authenticated' },
      schema: { response: { 200: leadStageListResponseSchema } },
    },
    (request) => listLeadStages(serviceContext(request)),
  );

  routes.post(
    BASE,
    {
      config: { access: EDIT },
      schema: { body: leadStageInputSchema, response: { 201: leadStageSchema } },
    },
    async (request, reply) => {
      const created = await createLeadStage(serviceContext(request), request.body);
      return reply.code(201).send(created);
    },
  );

  routes.put(
    `${BASE}/order`,
    {
      config: { access: EDIT },
      schema: { body: leadStageOrderInputSchema, response: { 200: leadStageListResponseSchema } },
    },
    (request) => reorderLeadStages(serviceContext(request), request.body),
  );

  routes.put(
    `${BASE}/quotation-stage`,
    {
      config: { access: EDIT },
      schema: {
        body: leadQuotationStageInputSchema,
        response: { 200: leadStageListResponseSchema },
      },
    },
    (request) => setQuotationStage(serviceContext(request), request.body),
  );

  routes.patch(
    `${BASE}/:id`,
    {
      config: { access: EDIT },
      schema: {
        params: idParamsSchema,
        body: leadStageInputSchema,
        response: { 200: leadStageSchema },
      },
    },
    (request) => renameLeadStage(serviceContext(request), request.params.id, request.body),
  );

  routes.post(
    `${BASE}/:id/deactivate`,
    {
      config: { access: EDIT },
      schema: { params: idParamsSchema, response: { 200: leadStageSchema } },
    },
    (request) => setLeadStageActive(serviceContext(request), request.params.id, false),
  );

  routes.post(
    `${BASE}/:id/activate`,
    {
      config: { access: EDIT },
      schema: { params: idParamsSchema, response: { 200: leadStageSchema } },
    },
    (request) => setLeadStageActive(serviceContext(request), request.params.id, true),
  );

  done();
};
