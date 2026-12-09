import type { FastifyPluginCallback } from 'fastify';

/** Registered in modules/routes.ts; routes are being built (CRM wave). */
export const contactRoutes: FastifyPluginCallback = (_app, _options, done) => {
  done();
};
