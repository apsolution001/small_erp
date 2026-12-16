/**
 * The signed-in user's announcements (contract: `@erp/shared` platform/platform-announcements.ts).
 * Open to every signed-in user (`authenticated`, no permission): reading the notices meant for
 * one's own organization and closing them for oneself needs no role right. The company and the
 * user come from the session only; nothing in the request picks another organization.
 *
 *   GET  /api/me/announcements               200 { items }   active, not closed, newest first
 *   POST /api/me/announcements/:id/dismiss   204             404 when not meant for this company
 *   GET  /api/me/announcements/whats-new     200 page        started Update announcements
 */
import { API_BASE_PATH } from '@erp/shared';
import type { FastifyPluginCallback } from 'fastify';
import type { ZodTypeProvider } from '../../../core/http/validation.js';
import { serviceContext } from '../../../core/tenant/request-scope.js';
import {
  announcementParamsSchema,
  ME_ANNOUNCEMENT_ROUTES,
  myActiveAnnouncementsSchema,
  whatsNewListResponseSchema,
  whatsNewQuerySchema,
} from '@erp/shared';
import {
  dismissMyAnnouncement,
  listMyActiveAnnouncements,
  listMyWhatsNew,
} from './my-announcements.service.js';

const url = (path: string) => `${API_BASE_PATH}${path}`;
const ACCESS = { access: 'authenticated' } as const;

export interface MyAnnouncementRoutesOptions {
  /** Clock (tests). Default: the real time. */
  now?: () => Date;
}

export const myAnnouncementRoutes: FastifyPluginCallback<MyAnnouncementRoutesOptions> = (
  app,
  options,
  done,
) => {
  const routes = app.withTypeProvider<ZodTypeProvider>();
  const clock = options.now ?? (() => new Date());

  routes.get(
    url(ME_ANNOUNCEMENT_ROUTES.active),
    { config: ACCESS, schema: { response: { 200: myActiveAnnouncementsSchema } } },
    (request) => listMyActiveAnnouncements(serviceContext(request), clock()),
  );

  routes.post(
    url(ME_ANNOUNCEMENT_ROUTES.dismiss),
    { config: ACCESS, schema: { params: announcementParamsSchema } },
    async (request, reply) => {
      await dismissMyAnnouncement(serviceContext(request), request.params.id, clock());
      return reply.code(204).send();
    },
  );

  routes.get(
    url(ME_ANNOUNCEMENT_ROUTES.whatsNew),
    {
      config: ACCESS,
      schema: {
        querystring: whatsNewQuerySchema,
        response: { 200: whatsNewListResponseSchema },
      },
    },
    (request) => listMyWhatsNew(serviceContext(request), clock(), request.query),
  );

  done();
};
