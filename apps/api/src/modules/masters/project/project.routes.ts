/**
 * Project routes (contract `masters/projects.ts`, permissions `projects.project.*`). Each route
 * declares its access, validates with the shared Zod schemas and calls the service. Managing a
 * project's tasks is editing the project (`projects.project.edit`).
 *
 *   GET    /api/projects                         list (paged, search, sort, filters)  projects.project.view
 *   GET    /api/projects/next-code               suggested code PRJ-0001 …            projects.project.create
 *   GET    /api/projects/export                  Excel (.xlsx) of all pages of the filters      projects.project.export
 *   GET    /api/projects/:id                     one project                          projects.project.view
 *   POST   /api/projects                         create                               projects.project.create
 *   PATCH  /api/projects/:id                     update (full input)                  projects.project.edit
 *   POST   /api/projects/:id/deactivate          deactivate                           projects.project.deactivate
 *   POST   /api/projects/:id/activate            activate                             projects.project.deactivate
 *   GET    /api/projects/:id/tasks               every task of the project            projects.project.view
 *   POST   /api/projects/:id/tasks               add a task                           projects.project.edit
 *   PATCH  /api/projects/:id/tasks/:taskId       update a task (full input)           projects.project.edit
 *   DELETE /api/projects/:id/tasks/:taskId       delete a task                        projects.project.edit
 */
import {
  API_BASE_PATH,
  idParamsSchema,
  nextCodeResponseSchema,
  PROJECT_STATUSES,
  projectInputSchema,
  projectListQuerySchema,
  projectListResponseSchema,
  projectSchema,
  projectTaskInputSchema,
  projectTaskListResponseSchema,
  projectTaskParamsSchema,
  projectTaskSchema,
  type Project,
} from '@erp/shared';
import type { FastifyPluginCallback } from 'fastify';
import { sendXlsx, toXlsx, xlsxFileName, type XlsxColumn } from '../../../core/export/xlsx.js';
import type { ZodTypeProvider } from '../../../core/http/validation.js';
import { serviceContext } from '../../../core/tenant/request-scope.js';
import { addTask, deleteTask, listTasks, updateTask } from './project-task.service.js';
import {
  createProject,
  exportProjects,
  getProject,
  listProjectPage,
  setProjectActive,
  suggestProjectCode,
  updateProjectRecord,
} from './project.service.js';

const BASE = `${API_BASE_PATH}/projects`;

const EXPORT_COLUMNS: readonly XlsxColumn<Project>[] = [
  { header: 'Code', value: (row) => row.code },
  { header: 'Name', value: (row) => row.name },
  { header: 'Customer code', value: (row) => row.customer?.code ?? null },
  { header: 'Customer', value: (row) => row.customer?.name ?? null },
  { header: 'Status', value: (row) => PROJECT_STATUSES[row.status] },
  { header: 'Start date', value: (row) => row.startDate },
  { header: 'Target end date', value: (row) => row.targetEndDate },
  { header: 'Actual end date', value: (row) => row.actualEndDate },
  { header: 'Overdue', value: (row) => (row.isOverdue ? 'Yes' : 'No') },
  { header: 'Owner', value: (row) => row.owner.name },
  { header: 'Value', value: (row) => row.value, numeric: true },
  { header: 'Tasks', value: (row) => row.taskCount, numeric: true },
  { header: 'Tasks done', value: (row) => row.doneTaskCount, numeric: true },
  { header: '% complete', value: (row) => row.percentComplete, numeric: true },
  { header: 'Description', value: (row) => row.description },
  { header: 'Active', value: (row) => (row.isActive ? 'Active' : 'Inactive') },
];

export const projectRoutes: FastifyPluginCallback = (app, _options, done) => {
  const routes = app.withTypeProvider<ZodTypeProvider>();

  routes.get(
    BASE,
    {
      config: { access: { permission: 'projects.project.view' } },
      schema: {
        querystring: projectListQuerySchema,
        response: { 200: projectListResponseSchema },
      },
    },
    (request) => listProjectPage(serviceContext(request), request.query),
  );

  routes.get(
    `${BASE}/next-code`,
    {
      config: { access: { permission: 'projects.project.create' } },
      schema: { response: { 200: nextCodeResponseSchema } },
    },
    (request) => suggestProjectCode(serviceContext(request)),
  );

  routes.get(
    `${BASE}/export`,
    {
      config: { access: { permission: 'projects.project.export' } },
      schema: { querystring: projectListQuerySchema },
    },
    async (request, reply) => {
      const rows = await exportProjects(serviceContext(request), request.query);
      return sendXlsx(
        reply,
        xlsxFileName('projects'),
        await toXlsx(EXPORT_COLUMNS, rows, 'Projects'),
      );
    },
  );

  routes.get(
    `${BASE}/:id`,
    {
      config: { access: { permission: 'projects.project.view' } },
      schema: { params: idParamsSchema, response: { 200: projectSchema } },
    },
    (request) => getProject(serviceContext(request), request.params.id),
  );

  routes.post(
    BASE,
    {
      config: { access: { permission: 'projects.project.create' } },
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
      config: { access: { permission: 'projects.project.edit' } },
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
      config: { access: { permission: 'projects.project.deactivate' } },
      schema: { params: idParamsSchema, response: { 200: projectSchema } },
    },
    (request) => setProjectActive(serviceContext(request), request.params.id, false),
  );

  routes.post(
    `${BASE}/:id/activate`,
    {
      config: { access: { permission: 'projects.project.deactivate' } },
      schema: { params: idParamsSchema, response: { 200: projectSchema } },
    },
    (request) => setProjectActive(serviceContext(request), request.params.id, true),
  );

  routes.get(
    `${BASE}/:id/tasks`,
    {
      config: { access: { permission: 'projects.project.view' } },
      schema: { params: idParamsSchema, response: { 200: projectTaskListResponseSchema } },
    },
    (request) => listTasks(serviceContext(request), request.params.id),
  );

  routes.post(
    `${BASE}/:id/tasks`,
    {
      config: { access: { permission: 'projects.project.edit' } },
      schema: {
        params: idParamsSchema,
        body: projectTaskInputSchema,
        response: { 201: projectTaskSchema },
      },
    },
    async (request, reply) => {
      const created = await addTask(serviceContext(request), request.params.id, request.body);
      return reply.code(201).send(created);
    },
  );

  routes.patch(
    `${BASE}/:id/tasks/:taskId`,
    {
      config: { access: { permission: 'projects.project.edit' } },
      schema: {
        params: projectTaskParamsSchema,
        body: projectTaskInputSchema,
        response: { 200: projectTaskSchema },
      },
    },
    (request) =>
      updateTask(serviceContext(request), request.params.id, request.params.taskId, request.body),
  );

  routes.delete(
    `${BASE}/:id/tasks/:taskId`,
    {
      config: { access: { permission: 'projects.project.edit' } },
      schema: { params: projectTaskParamsSchema },
    },
    async (request, reply) => {
      await deleteTask(serviceContext(request), request.params.id, request.params.taskId);
      return reply.code(204).send();
    },
  );

  done();
};
