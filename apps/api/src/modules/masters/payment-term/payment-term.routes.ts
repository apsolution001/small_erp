import type { FastifyPluginCallback } from 'fastify';

/** Registered in modules/routes.ts; routes are being built (masters wave). */
export const paymentTermRoutes: FastifyPluginCallback = (_app, _options, done) => {
  done();
};
