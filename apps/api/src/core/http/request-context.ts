/**
 * Request id + structured logging.
 *
 * - Every request gets an id: the caller's `X-Request-Id` when it is a safe token (so a proxy or
 *   the web client can correlate), otherwise a random UUID. It is echoed in the response header
 *   and written on every log line of the request as `reqId`.
 * - Logs are pino JSON. Credentials never reach them: auth headers, cookies, `Set-Cookie` and
 *   password/token/secret fields are redacted wherever a log call puts them.
 */
import { randomUUID } from 'node:crypto';
import type { IncomingMessage } from 'node:http';
import type { FastifyPluginCallback, FastifyServerOptions } from 'fastify';
import fp from 'fastify-plugin';
import type { AppConfig } from '../config/env.js';

export const REQUEST_ID_HEADER = 'x-request-id';

/** Letters, digits and `._:-`, up to 128 characters: no log injection, no header splitting. */
const SAFE_REQUEST_ID = /^[A-Za-z0-9._:-]{1,128}$/;

export function genReqId(request: IncomingMessage): string {
  const incoming = request.headers[REQUEST_ID_HEADER];
  const candidate = Array.isArray(incoming) ? incoming[0] : incoming;
  return candidate !== undefined && SAFE_REQUEST_ID.test(candidate) ? candidate : randomUUID();
}

/** pino paths whose values are replaced by `[Redacted]`. */
export const REDACTED_LOG_PATHS = [
  'req.headers.authorization',
  'req.headers.cookie',
  'req.headers["x-api-key"]',
  'res.headers["set-cookie"]',
  'headers.authorization',
  'headers.cookie',
  'headers["set-cookie"]',
  'headers["x-api-key"]',
  'password',
  'token',
  'secret',
  '*.password',
  '*.newPassword',
  '*.currentPassword',
  '*.token',
  '*.secret',
] as const;

export type LoggerOptions = Exclude<FastifyServerOptions['logger'], boolean | undefined>;

/** Destination for log lines; defaults to stdout. Tests pass a collector. */
export interface LogStream {
  write(line: string): void;
}

export function loggerOptions(config: Readonly<AppConfig>, stream?: LogStream): LoggerOptions {
  return {
    level: config.LOG_LEVEL,
    redact: { paths: [...REDACTED_LOG_PATHS], censor: '[Redacted]' },
    ...(stream ? { stream } : {}),
  };
}

const requestContextPlugin: FastifyPluginCallback = (app, _options, done) => {
  // Set first thing in `onRequest`: Fastify keeps reply headers through the error handler, so
  // errors, 404s and 429s carry the id too, and an SSE handler that hijacks the reply can copy it
  // from `reply.getHeaders()`.
  app.addHook('onRequest', (request, reply, next) => {
    reply.header(REQUEST_ID_HEADER, request.id);
    next();
  });
  done();
};

export default fp(requestContextPlugin, { name: 'erp-request-context', fastify: '5.x' });
