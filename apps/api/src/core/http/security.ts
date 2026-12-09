/**
 * Security headers (Helmet) and CORS.
 *
 * CORS allows only the origins in `WEB_ORIGIN`, with credentials (the session cookie). With no
 * origin configured, no cross-origin request is allowed at all: production serves the web app and
 * the API from one origin behind Nginx, and the dev web app reaches the API via the Vite proxy.
 */
import cors from '@fastify/cors';
import helmet from '@fastify/helmet';
import type { FastifyPluginAsync } from 'fastify';
import fp from 'fastify-plugin';
import { REQUEST_ID_HEADER } from './request-context.js';

export interface SecurityPluginOptions {
  webOrigins: readonly string[];
}

const securityPlugin: FastifyPluginAsync<SecurityPluginOptions> = async (app, options) => {
  // The API only returns JSON and files; the strict default CSP blocks any script if a response
  // is ever opened directly in a browser.
  await app.register(helmet, { global: true });

  await app.register(cors, {
    origin: options.webOrigins.length > 0 ? [...options.webOrigins] : false,
    credentials: true,
    methods: ['GET', 'HEAD', 'POST', 'PUT', 'PATCH', 'DELETE'],
    allowedHeaders: ['accept', 'content-type', REQUEST_ID_HEADER],
    exposedHeaders: [REQUEST_ID_HEADER, 'retry-after', 'content-disposition'],
    maxAge: 600,
  });
};

export default fp(securityPlugin, { name: 'erp-security', fastify: '5.x' });
