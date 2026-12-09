/**
 * Every feature's routes, registered by `buildApp` after the access plugin (so each route's
 * `config.access` is checked at startup). A new feature adds ONE line here.
 */
import type { FastifyPluginAsync } from 'fastify';
import { uomRoutes } from './masters/uom/uom.routes.js';
import { roleRoutes } from './settings/roles/roles.routes.js';
import { userRoutes } from './settings/users/users.routes.js';

export const moduleRoutes: FastifyPluginAsync = async (app) => {
  // Settings
  await app.register(roleRoutes);
  await app.register(userRoutes);
  // Masters
  await app.register(uomRoutes);
};
