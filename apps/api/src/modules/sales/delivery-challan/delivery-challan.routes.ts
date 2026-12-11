/**
 * Delivery challan routes (contract `sales/delivery-challan.ts`, permissions `sales.deliveryChallan.*`, base `/api/sales/delivery-challans`).
 *
 * Not built yet: this plugin registers no route (every request under the base answers 404). It is
 * already registered in `modules/routes.ts`, so building the feature only replaces this file's body
 * and adds the feature's own files next to it.
 */
import type { FastifyPluginCallback } from 'fastify';

export const deliveryChallanRoutes: FastifyPluginCallback = (_app, _options, done) => {
  done();
};
