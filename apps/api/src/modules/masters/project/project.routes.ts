/**
 * Project master routes (permission `masters.project.*`).
 * Each route declares its access, validates with the shared Zod schemas and calls the service.
 *
 *   GET   /api/masters/projects                 list (paged, search, sort, status) masters.project.view
 *   GET   /api/masters/projects/options         dropdown (active, include)                  signed in*
 *   GET   /api/masters/projects/next-code       suggested code PRJ-0001 …                   masters.project.create
 *   GET   /api/masters/projects/export          CSV of all pages of the filters             masters.project.export
 *   GET   /api/masters/projects/:id             one project with tasks                      masters.project.view
 *   POST  /api/masters/projects                 create                                      masters.project.create
 *   PATCH /api/masters/projects/:id             update (full input)                         masters.project.edit
 *   POST  /api/masters/projects/:id/deactivate  deactivate                                  masters.project.deactivate
 *   POST  /api/masters/projects/:id/activate    activate                                    masters.project.deactivate
 */
import {
  API_BASE_PATH,
  projectInputSchema,
  projectListQuerySchema,
  projectListResponseSchema,
  projectSchema,
  idParamsSchema,
  nextCodeResponseSchema,
  optionsQuerySchema,
  optionsResponseSchema,
} from '@erp/shared';
import type { FastifyPluginCallback } from 'fastify';
import { csvFileName, sendCsv, toCsv, type CsvColumn } from '../../../core/export/csv.js';
import type { ZodTypeProvider } from '../../../core/http/validation.js';
import { serviceContext } from '../../../core/tenant/request-scope.js';
import type { ProjectRow } from './project.repo.js';
import {
  createProject,
  exportProjects,
  getProject,
  listProjectOptions,
  listProjectPage,
  setProjectActive,
  suggestProjectCode,
  updateProjectRecord,
} from './project.service.js';

const BASE = `${API_BASE_PATH}/masters/projects`;

const CSV_COLUMNS: readonly CsvColumn<ProjectRow>[] = [
  { header: 'Code', value: (row) => row.code },
  { header: 'Name', value: (row) => row.name },
  { header: 'Customer', value: (row) => (row.customerCode ? `${row.customerCode} ${row.customerName}` : '') },
  { header: 'Start date', value: (row) => row.startDate },
  { header: 'Target end date', value: (row) => row.targetEndDate },
  { header: 'Actual end date', value: (row) => row.actualEndDate },
  { header: 'Status', value: (row) => row.status },
  { header: 'Owner', value: (row) => row.ownerName },
  { header: 'Value', value: (row) => row.value },
  { header: 'Description', value: (row) => row.description },
  { header: 'Status', value: (row) => (row.isActive ? 'Active' : 'Inactive') },
];

export const projectRoutes: FastifyPluginCallback = (app, _options, done) => {
  const routes = app.withTypeProvider<ZodTypeProvider>();

  routes.get(
    BASE,
    {
      config: { access: { permission: 'masters.project.view' } },
      schema: {
        querystring: projectListQuerySchema,
        response: { 200: projectListResponseSchema },
      },
    },
    (request) => listProjectPage(serviceContext(request), request.query),
  );

  routes.get(
    `${BASE}/options`,
    {
      config: { access: 'authenticated' },
      schema: { querystring: optionsQuerySchema, response: { 200: optionsResponseSchema } },
    },
    (request) => listProjectOptions(serviceContext(request), request.query),
  );

  routes.get(
    `${BASE}/next-code`,
    {
      config: { access: { permission: 'masters.project.create' } },
      schema: { response: { 200: nextCodeResponseSchema } },
    },
    (request) => suggestProjectCode(serviceContext(request)),
  );

  routes.get(
    `${BASE}/export`,
    {
      config: { access: { permission: 'masters.project.export' } },
      schema: { querystring: projectListQuerySchema },
    },
    async (request, reply) => {
      const rows = await exportProjects(serviceContext(request), request.query);
      return sendCsv(reply, csvFileName('projects'), toCsv(CSV_COLUMNS, rows));
    },
  );

  routes.get(
    `${BASE}/:id`,
    {
      config: { access: { permission: 'masters.project.view' } },
      schema: { params: idParamsSchema, response: { 200: projectSchema } },
    },
    (request) => getProject(serviceContext(request), request.params.id),
  );

  routes.post(
    BASE,
    {
      config: { access: { permission: 'masters.project.create' } },
      schema: { body: projectInputSchema, response: { 201: projectSchema } },
    },
    async (request, reply) => {
      const created = await createProject(serviceContext(request), request.body);
      return reply.code(201).send(created);
    },
  );

  routes.patch(
    `${BASE}/:id`,
    {
      config: { access: { permission: 'masters.project.edit' } },
      schema: {
        params: idParamsSchema,
        body: projectInputSchema,
        response: { 200: projectSchema },
      },
    },
    (request) => updateProjectRecord(serviceContext(request), request.params.id, request.body),
  );

  routes.post(
    `${BASE}/:id/deactivate`,
    {
      config: { access: { permission: 'masters.project.deactivate' } },
      schema: { params: idParamsSchema, response: { 200: projectSchema } },
    },
    (request) => setProjectActive(serviceContext(request), request.params.id, false),
  );

  routes.post(
    `${BASE}/:id/activate`,
    {
      config: { access: { permission: 'masters.project.deactivate' } },
      schema: { params: idParamsSchema, response: { 200: projectSchema } },
    },
    (request) => setProjectActive(serviceContext(request), request.params.id, true),
  );

  done();
};
