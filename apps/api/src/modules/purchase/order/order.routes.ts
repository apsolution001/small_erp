import type { FastifyPluginCallback } from 'fastify';

/** Registered in modules/routes.ts; routes are being built (purchase + inventory wave). */
export const purchaseOrderRoutes: FastifyPluginCallback = (_app, _options, done) => {
  done();
};
