/**
 * Settings → Users (contract `settings/users-roles.ts`).
 *
 *   GET   /api/settings/users                     list (paged, search, sort, status)  settings.users.view
 *   GET   /api/settings/users/options             people dropdown (active, include)   signed in*
 *   GET   /api/settings/users/:id                 one user                            settings.users.view
 *   POST  /api/settings/users                     create (temporary password)         settings.users.create
 *   PATCH /api/settings/users/:id                 update (name, mobile, role)         settings.users.edit
 *   POST  /api/settings/users/:id/reset-password  temporary password, forced change   settings.users.edit
 *   POST  /api/settings/users/:id/logout          end all their sessions              settings.users.edit
 *   POST  /api/settings/users/:id/deactivate      deactivate (ends sessions)          settings.users.deactivate
 *   POST  /api/settings/users/:id/activate        activate                            settings.users.deactivate
 *
 * * Any signed-in user may pick a person to assign work to (CRM leads, follow-ups).
 * Expired subscription (read-only): only logout and deactivate stay open (`allowWhenReadOnly`), so
 * an organization can still cut a leaver's access; create, edit, reset and activate are refused.
 */
import {
  API_BASE_PATH,
  companyUserSchema,
  createUserInputSchema,
  idParamsSchema,
  optionsQuerySchema,
  optionsResponseSchema,
  resetUserPasswordInputSchema,
  updateUserInputSchema,
  userListQuerySchema,
  userListResponseSchema,
} from '@erp/shared';
import type { FastifyPluginCallback } from 'fastify';
import type { ZodTypeProvider } from '../../../core/http/validation.js';
import { serviceContext } from '../../../core/tenant/request-scope.js';
import {
  createUser,
  getUser,
  listUserOptions,
  listUserPage,
  logOutUser,
  resetUserPassword,
  setUserActive,
  updateUserRecord,
} from './users.service.js';

const BASE = `${API_BASE_PATH}/settings/users`;

/** Admin actions that create a password are limited like the login routes (per client IP). */
const PASSWORD_RATE_LIMIT = { max: 20, timeWindow: 60_000 } as const;

export const userRoutes: FastifyPluginCallback = (app, _options, done) => {
  const routes = app.withTypeProvider<ZodTypeProvider>();

  routes.get(
    BASE,
    {
      config: { access: { permission: 'settings.users.view' } },
      schema: { querystring: userListQuerySchema, response: { 200: userListResponseSchema } },
    },
    (request) => listUserPage(serviceContext(request), request.query),
  );

  routes.get(
    `${BASE}/options`,
    {
      // Anyone signed in may pick a person to assign work to. Only id, name and active flag of
      // the company's own users are returned (no email, mobile or role).
      config: { access: 'authenticated' },
      schema: { querystring: optionsQuerySchema, response: { 200: optionsResponseSchema } },
    },
    (request) => listUserOptions(serviceContext(request), request.query),
  );

  routes.get(
    `${BASE}/:id`,
    {
      config: { access: { permission: 'settings.users.view' } },
      schema: { params: idParamsSchema, response: { 200: companyUserSchema } },
    },
    (request) => getUser(serviceContext(request), request.params.id),
  );

  routes.post(
    BASE,
    {
      config: {
        access: { permission: 'settings.users.create' },
        rateLimit: PASSWORD_RATE_LIMIT,
      },
      schema: { body: createUserInputSchema, response: { 201: companyUserSchema } },
    },
    async (request, reply) => {
      const created = await createUser(serviceContext(request), request.body);
      return reply.code(201).send(created);
    },
  );

  routes.patch(
    `${BASE}/:id`,
    {
      config: { access: { permission: 'settings.users.edit' } },
      schema: {
        params: idParamsSchema,
        body: updateUserInputSchema,
        response: { 200: companyUserSchema },
      },
    },
    (request) => updateUserRecord(serviceContext(request), request.params.id, request.body),
  );

  routes.post(
    `${BASE}/:id/reset-password`,
    {
      config: { access: { permission: 'settings.users.edit' }, rateLimit: PASSWORD_RATE_LIMIT },
      schema: {
        params: idParamsSchema,
        body: resetUserPasswordInputSchema,
        response: { 200: companyUserSchema },
      },
    },
    (request) =>
      resetUserPassword(serviceContext(request), request.params.id, request.body.temporaryPassword),
  );

  routes.post(
    `${BASE}/:id/logout`,
    {
      // Security action: stays allowed while the subscription is expired (owner 2026-12-15).
      config: { access: { permission: 'settings.users.edit' }, allowWhenReadOnly: true },
      schema: { params: idParamsSchema, response: { 200: companyUserSchema } },
    },
    (request) => logOutUser(serviceContext(request), request.params.id),
  );

  routes.post(
    `${BASE}/:id/deactivate`,
    {
      // Security action: stays allowed while the subscription is expired (owner 2026-12-15).
      config: { access: { permission: 'settings.users.deactivate' }, allowWhenReadOnly: true },
      schema: { params: idParamsSchema, response: { 200: companyUserSchema } },
    },
    (request) => setUserActive(serviceContext(request), request.params.id, false),
  );

  routes.post(
    `${BASE}/:id/activate`,
    {
      config: { access: { permission: 'settings.users.deactivate' } },
      schema: { params: idParamsSchema, response: { 200: companyUserSchema } },
    },
    (request) => setUserActive(serviceContext(request), request.params.id, true),
  );

  done();
};
