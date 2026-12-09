/**
 * CRM Leads routes (contract `crm/crm.ts`, permissions `crm.lead.*`). Same shape as the master
 * routes: each route declares its access, validates with the shared Zod schemas and calls the
 * service.
 *
 *   GET   /api/crm/leads              list (paged, search, sort, filters)  crm.lead.view
 *   GET   /api/crm/leads/options      dropdown (not converted, include)    signed in*
 *   GET   /api/crm/leads/export       CSV of all pages of the filters      crm.lead.export
 *   GET   /api/crm/leads/:id          one lead                             crm.lead.view
 *   POST  /api/crm/leads              create                               crm.lead.create
 *   PATCH /api/crm/leads/:id          update (full input)                  crm.lead.edit
 *   POST  /api/crm/leads/:id/convert  convert to customer                  crm.lead.edit
 *                                                                          + masters.customer.create
 *
 * * Any signed-in user may pick a lead (follow-ups, opportunities) without the Leads screen.
 */
import {
  API_BASE_PATH,
  convertLeadInputSchema,
  convertLeadResponseSchema,
  idParamsSchema,
  LEAD_SOURCES,
  LEAD_STATUSES,
  leadInputSchema,
  leadListQuerySchema,
  leadListResponseSchema,
  leadSchema,
  optionsQuerySchema,
  optionsResponseSchema,
  type PermissionKey,
} from '@erp/shared';
import type { FastifyPluginCallback, FastifyRequest } from 'fastify';
import { writeAudit } from '../../../core/audit/audit.js';
import { hasPermission } from '../../../core/auth/auth-context.js';
import { requireAuth } from '../../../core/auth/guard.js';
import { csvFileName, sendCsv, toCsv, type CsvColumn } from '../../../core/export/csv.js';
import { AppError } from '../../../core/http/app-error.js';
import type { ZodTypeProvider } from '../../../core/http/validation.js';
import { scopeOf, serviceContext } from '../../../core/tenant/request-scope.js';
import { withTenant } from '../../../core/tenant/with-tenant.js';
import type { LeadRow } from './lead.repo.js';
import {
  convertLead,
  createLead,
  exportLeads,
  getLead,
  listLeadOptions,
  listLeadPage,
  updateLeadRecord,
} from './lead.service.js';

const BASE = `${API_BASE_PATH}/crm/leads`;

/** Converting creates a customer, so it also needs the Customer screen's create right. */
const CONVERT_ALSO_NEEDS: PermissionKey = 'masters.customer.create';

const CSV_COLUMNS: readonly CsvColumn<LeadRow>[] = [
  { header: 'Person name', value: (row) => row.personName },
  { header: 'Company name', value: (row) => row.companyName },
  { header: 'Mobile', value: (row) => row.mobile },
  { header: 'Email', value: (row) => row.email },
  { header: 'Source', value: (row) => LEAD_SOURCES[row.source] },
  { header: 'Status', value: (row) => LEAD_STATUSES[row.status] },
  { header: 'Assigned to', value: (row) => row.assignedToName },
  { header: 'Notes', value: (row) => row.notes },
  { header: 'Converted customer', value: (row) => row.convertedCustomerCode },
  { header: 'Created at', value: (row) => row.createdAt },
];

/**
 * A second permission on top of the route's `config.access` (which holds one key). Runs as a
 * route `preParsing` hook, i.e. after the access hook and still before the body is read, and
 * answers like the access hook: 403 `forbidden` plus an audit row (outcome `denied`).
 */
async function requireAlso(request: FastifyRequest, permission: PermissionKey): Promise<void> {
  const auth = requireAuth(request);
  if (hasPermission(auth, permission)) return;
  const scope = scopeOf(request);
  try {
    await withTenant(request.server.db, scope.companyId, (t) =>
      writeAudit(t.tx, scope, {
        action: permission,
        outcome: 'denied',
        changes: { method: request.method, route: request.routeOptions.url ?? request.url },
      }),
    );
  } catch (error) {
    // The 403 still goes out; a lost audit row is an incident for the logs, not for the user.
    request.log.error({ err: error, permission }, 'audit: could not record a denied request');
  }
  throw new AppError('forbidden');
}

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
      // allowed to use (follow-ups, opportunities). Only id, person name, company name and the
      // "not converted" flag of the company's own leads are returned.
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
      return sendCsv(reply, csvFileName('leads'), toCsv(CSV_COLUMNS, rows));
    },
  );

  routes.get(
    `${BASE}/:id`,
    {
      config: { access: { permission: 'crm.lead.view' } },
      schema: { params: idParamsSchema, response: { 200: leadSchema } },
    },
    (request) => getLead(serviceContext(request), request.params.id),
  );

  routes.post(
    BASE,
    {
      config: { access: { permission: 'crm.lead.create' } },
      schema: { body: leadInputSchema, response: { 201: leadSchema } },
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
      schema: { params: idParamsSchema, body: leadInputSchema, response: { 200: leadSchema } },
    },
    (request) => updateLeadRecord(serviceContext(request), request.params.id, request.body),
  );

  routes.post(
    `${BASE}/:id/convert`,
    {
      config: { access: { permission: 'crm.lead.edit' } },
      preParsing: async (request, _reply, payload) => {
        await requireAlso(request, CONVERT_ALSO_NEEDS);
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
