/**
 * Master admin announcement routes (contract: `@erp/shared` platform/platform-announcements.ts).
 * Every route `config.access: 'platform'`; platform tables only, never `withTenant`.
 *
 *   GET  /api/platform/announcements            list (search title, type, status), latest start first
 *   POST /api/platform/announcements            create                 201
 *   GET  /api/platform/announcements/:id        detail (with the chosen organizations)
 *   PUT  /api/platform/announcements/:id        edit (refused once ended)
 *   DELETE /api/platform/announcements/:id      delete a scheduled one 204 (refused once started)
 *   POST /api/platform/announcements/:id/end    end now (refused when scheduled or ended)
 */
import { API_BASE_PATH } from '@erp/shared';
import type { FastifyPluginCallback } from 'fastify';
import type { ZodTypeProvider } from '../../../core/http/validation.js';
import { platformContext } from '../platform-common/platform-context.js';
import type { PlatformAdminRoutesOptions } from '../platform.routes.js';
import {
  announcementInputSchema,
  announcementParamsSchema,
  PLATFORM_ANNOUNCEMENT_ROUTES,
  platformAnnouncementListQuerySchema,
  platformAnnouncementListResponseSchema,
  platformAnnouncementSchema,
} from '@erp/shared';
import { listAnnouncements } from './announcements.repo.js';
import {
  createAnnouncement,
  deleteAnnouncement,
  endAnnouncement,
  getAnnouncement,
  updateAnnouncement,
} from './announcements.service.js';

const url = (path: string) => `${API_BASE_PATH}${path}`;
const ACCESS = { access: 'platform' } as const;

export const platformAnnouncementRoutes: FastifyPluginCallback<PlatformAdminRoutesOptions> = (
  app,
  options,
  done,
) => {
  const routes = app.withTypeProvider<ZodTypeProvider>();
  const clock = options.now ?? (() => new Date());

  routes.get(
    url(PLATFORM_ANNOUNCEMENT_ROUTES.list),
    {
      config: ACCESS,
      schema: {
        querystring: platformAnnouncementListQuerySchema,
        response: { 200: platformAnnouncementListResponseSchema },
      },
    },
    async (request) => {
      const ctx = platformContext(request, clock);
      const page = await listAnnouncements(ctx.db, request.query, ctx.now);
      return { ...page, page: request.query.page, pageSize: request.query.pageSize };
    },
  );

  routes.post(
    url(PLATFORM_ANNOUNCEMENT_ROUTES.list),
    {
      config: ACCESS,
      schema: { body: announcementInputSchema, response: { 201: platformAnnouncementSchema } },
    },
    async (request, reply) => {
      const created = await createAnnouncement(platformContext(request, clock), request.body);
      return reply.code(201).send(created);
    },
  );

  routes.get(
    url(PLATFORM_ANNOUNCEMENT_ROUTES.detail),
    {
      config: ACCESS,
      schema: { params: announcementParamsSchema, response: { 200: platformAnnouncementSchema } },
    },
    (request) => getAnnouncement(platformContext(request, clock), request.params.id),
  );

  routes.put(
    url(PLATFORM_ANNOUNCEMENT_ROUTES.detail),
    {
      config: ACCESS,
      schema: {
        params: announcementParamsSchema,
        body: announcementInputSchema,
        response: { 200: platformAnnouncementSchema },
      },
    },
    (request) =>
      updateAnnouncement(platformContext(request, clock), request.params.id, request.body),
  );

  routes.delete(
    url(PLATFORM_ANNOUNCEMENT_ROUTES.detail),
    { config: ACCESS, schema: { params: announcementParamsSchema } },
    async (request, reply) => {
      await deleteAnnouncement(platformContext(request, clock), request.params.id);
      return reply.code(204).send();
    },
  );

  routes.post(
    url(PLATFORM_ANNOUNCEMENT_ROUTES.end),
    {
      config: ACCESS,
      schema: { params: announcementParamsSchema, response: { 200: platformAnnouncementSchema } },
    },
    (request) => endAnnouncement(platformContext(request, clock), request.params.id),
  );

  done();
};
