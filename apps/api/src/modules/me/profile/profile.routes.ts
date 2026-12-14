/**
 * The signed-in user's own profile (contract `auth/profile.ts`). No id in the URL: the user is
 * always the session's own. Open to every signed-in user (no permission: it is their own data).
 *
 *   GET /api/me/profile   200 MyProfile   401 unauthorized
 */
import { API_BASE_PATH, ME_ROUTES, myProfileSchema } from '@erp/shared';
import type { FastifyPluginCallback } from 'fastify';
import { requireAuth } from '../../../core/auth/guard.js';
import type { ZodTypeProvider } from '../../../core/http/validation.js';
import { getMyProfile } from './profile.service.js';

export const myProfileRoutes: FastifyPluginCallback = (app, _options, done) => {
  const routes = app.withTypeProvider<ZodTypeProvider>();

  routes.get(
    `${API_BASE_PATH}${ME_ROUTES.profile}`,
    { config: { access: 'authenticated' }, schema: { response: { 200: myProfileSchema } } },
    (request) => getMyProfile(app.db, requireAuth(request)),
  );

  done();
};
