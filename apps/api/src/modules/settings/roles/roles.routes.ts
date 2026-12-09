/**
 * Settings → Roles (contract `settings/users-roles.ts`).
 *
 *   GET   /api/settings/roles                 list (paged, search, sort, status)  settings.roles.view
 *   GET   /api/settings/roles/options         role dropdown of the user form      settings.users.view
 *   GET   /api/settings/roles/:id             one role                            settings.roles.view
 *   POST  /api/settings/roles                 create (name + permissions)         settings.roles.create
 *   PATCH /api/settings/roles/:id             update (name + permissions)         settings.roles.edit
 *   POST  /api/settings/roles/:id/deactivate  deactivate                          settings.roles.deactivate
 *   POST  /api/settings/roles/:id/activate    activate                            settings.roles.deactivate
 */
import {
  API_BASE_PATH,
  idParamsSchema,
  optionsQuerySchema,
  optionsResponseSchema,
  roleInputSchema,
  roleListQuerySchema,
  roleListResponseSchema,
  roleSchema,
  type PermissionKey,
} from '@erp/shared';
import type { FastifyPluginCallback } from 'fastify';
import type { ZodTypeProvider } from '../../../core/http/validation.js';
import { serviceContext } from '../../../core/tenant/request-scope.js';
import {
  createRole,
  getRole,
  listRoleOptions,
  listRolePage,
  setRoleActive,
  updateRoleRecord,
} from './roles.service.js';

const BASE = `${API_BASE_PATH}/settings/roles`;

/** The shared schema refines strings to known keys; this narrows the type to match. */
function asRoleValues(body: { name: string; permissions: string[] }) {
  return { name: body.name, permissions: body.permissions as PermissionKey[] };
}

export const roleRoutes: FastifyPluginCallback = (app, _options, done) => {
  const routes = app.withTypeProvider<ZodTypeProvider>();

  routes.get(
    BASE,
    {
      config: { access: { permission: 'settings.roles.view' } },
      schema: { querystring: roleListQuerySchema, response: { 200: roleListResponseSchema } },
    },
    (request) => listRolePage(serviceContext(request), request.query),
  );

  routes.get(
    `${BASE}/options`,
    {
      config: { access: { permission: 'settings.users.view' } },
      schema: { querystring: optionsQuerySchema, response: { 200: optionsResponseSchema } },
    },
    (request) => listRoleOptions(serviceContext(request), request.query),
  );

  routes.get(
    `${BASE}/:id`,
    {
      config: { access: { permission: 'settings.roles.view' } },
      schema: { params: idParamsSchema, response: { 200: roleSchema } },
    },
    (request) => getRole(serviceContext(request), request.params.id),
  );

  routes.post(
    BASE,
    {
      config: { access: { permission: 'settings.roles.create' } },
      schema: { body: roleInputSchema, response: { 201: roleSchema } },
    },
    async (request, reply) => {
      const created = await createRole(serviceContext(request), asRoleValues(request.body));
      return reply.code(201).send(created);
    },
  );

  routes.patch(
    `${BASE}/:id`,
    {
      config: { access: { permission: 'settings.roles.edit' } },
      schema: { params: idParamsSchema, body: roleInputSchema, response: { 200: roleSchema } },
    },
    (request) =>
      updateRoleRecord(serviceContext(request), request.params.id, asRoleValues(request.body)),
  );

  routes.post(
    `${BASE}/:id/deactivate`,
    {
      config: { access: { permission: 'settings.roles.deactivate' } },
      schema: { params: idParamsSchema, response: { 200: roleSchema } },
    },
    (request) => setRoleActive(serviceContext(request), request.params.id, false),
  );

  routes.post(
    `${BASE}/:id/activate`,
    {
      config: { access: { permission: 'settings.roles.deactivate' } },
      schema: { params: idParamsSchema, response: { 200: roleSchema } },
    },
    (request) => setRoleActive(serviceContext(request), request.params.id, true),
  );

  done();
};
