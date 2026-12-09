/**
 * Cross-site request refusal for state-changing requests (SEC-002), a second wall behind the
 * `SameSite=Lax` session cookie.
 *
 * A POST / PUT / PATCH / DELETE is refused with 403 `forbidden` when
 * - the browser says it is cross-site (`Sec-Fetch-Site: cross-site`), or
 * - it carries an `Origin` header that is not the app's own origin (`APP_URL`) or one of the
 *   allowed web origins (`WEB_ORIGIN`). `Origin: null` (sandboxed frames, some redirects) is
 *   refused too.
 * Requests without these headers (curl, server-to-server, tests) pass: browsers always send at
 * least one of them on a cross-site state-changing request.
 */
import type { FastifyPluginCallback } from 'fastify';
import fp from 'fastify-plugin';
import { AppError } from './app-error.js';

export interface OriginCheckOptions {
  /** Exact origins allowed to send state-changing requests (`APP_URL` + `WEB_ORIGIN`). */
  allowedOrigins: readonly string[];
}

const STATE_CHANGING = new Set(['POST', 'PUT', 'PATCH', 'DELETE']);

function single(value: string | string[] | undefined): string | undefined {
  return Array.isArray(value) ? value[0] : value;
}

/** True when the request must be refused. Pure, for unit tests. */
export function isCrossSiteWrite(
  method: string,
  headers: { origin?: string | string[]; 'sec-fetch-site'?: string | string[] },
  allowed: ReadonlySet<string>,
): boolean {
  if (!STATE_CHANGING.has(method.toUpperCase())) return false;
  if (single(headers['sec-fetch-site'])?.toLowerCase() === 'cross-site') return true;
  const origin = single(headers.origin);
  if (origin === undefined) return false;
  return !allowed.has(origin.trim().toLowerCase());
}

const originCheckPlugin: FastifyPluginCallback<OriginCheckOptions> = (app, options, done) => {
  const allowed = new Set(options.allowedOrigins.map((origin) => origin.toLowerCase()));
  app.addHook('onRequest', (request, _reply, next) => {
    const headers = request.headers as Parameters<typeof isCrossSiteWrite>[1];
    if (isCrossSiteWrite(request.method, headers, allowed)) {
      request.log.warn(
        { origin: headers.origin, secFetchSite: headers['sec-fetch-site'] },
        'cross-site state-changing request refused',
      );
      next(new AppError('forbidden'));
      return;
    }
    next();
  });
  done();
};

export default fp(originCheckPlugin, { name: 'erp-origin-check', fastify: '5.x' });
