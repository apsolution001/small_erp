import { API_ERROR_MESSAGES, apiErrorBodySchema, type ApiErrorBody } from '@erp/shared';
import type { FastifyInstance } from 'fastify';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { z } from 'zod';
import { AppError } from './app-error.js';
import { buildTestApp, createLogCollector } from '../testing.js';
import { NOT_FOUND_ROUTE_MESSAGE, validationAppError } from './errors.js';

const SECRET_DETAIL = 'connection to 10.0.0.7 refused';

function errorOf(body: unknown): ApiErrorBody['error'] {
  return apiErrorBodySchema.parse(body).error;
}

/** Test-only routes that fail in each way the error plugin must handle. */
async function addFailingRoutes(app: FastifyInstance): Promise<void> {
  await app.register(
    (child, _options, done) => {
      const open = { config: { access: 'public' as const } };
      child.get('/conflict', open, () => {
        throw new AppError('conflict');
      });
      child.get('/stock', open, () => {
        throw new AppError('insufficient_stock', 'Only 4 KG of Steel Rod left in Main Store.', {
          available: 4,
          requested: 10,
        });
      });
      child.get('/crash', open, () => {
        throw new Error(SECRET_DETAIL);
      });
      child.post('/echo', open, (request) => request.body);
      child.get('/db', open, (request) => {
        const { db } = request.server; // throws: no database is configured
        return { ok: db === request.server.db };
      });
      done();
    },
    { prefix: '/api/test' },
  );
}

describe('error plugin', () => {
  let app: FastifyInstance;
  const logs = createLogCollector();

  beforeAll(async () => {
    app = await buildTestApp({
      env: { LOG_LEVEL: 'info', RATE_LIMIT_MAX: '1000' },
      deps: { logStream: logs.stream },
    });
    await addFailingRoutes(app);
  });

  afterAll(async () => {
    await app.close();
  });

  it('404: unknown route → not_found', async () => {
    const response = await app.inject({ method: 'GET', url: '/api/nope' });
    expect(response.statusCode).toBe(404);
    expect(errorOf(response.json())).toEqual({
      code: 'not_found',
      message: NOT_FOUND_ROUTE_MESSAGE,
    });
  });

  it('409: AppError conflict → its contract status and default text', async () => {
    const response = await app.inject({ method: 'GET', url: '/api/test/conflict' });
    expect(response.statusCode).toBe(409);
    expect(errorOf(response.json())).toEqual({
      code: 'conflict',
      message: API_ERROR_MESSAGES.conflict,
    });
  });

  it('422: AppError keeps a custom message and details', async () => {
    const response = await app.inject({ method: 'GET', url: '/api/test/stock' });
    expect(response.statusCode).toBe(422);
    expect(errorOf(response.json())).toEqual({
      code: 'insufficient_stock',
      message: 'Only 4 KG of Steel Rod left in Main Store.',
      details: { available: 4, requested: 10 },
    });
  });

  it('400: malformed JSON → validation_failed with a clear text', async () => {
    const response = await app.inject({
      method: 'POST',
      url: '/api/test/echo',
      headers: { 'content-type': 'application/json' },
      payload: '{"name": ',
    });
    expect(response.statusCode).toBe(400);
    expect(errorOf(response.json())).toEqual({
      code: 'validation_failed',
      message: 'The request body is not valid JSON.',
    });
  });

  it('500: unexpected error → internal_error, logged with the stack, nothing leaked', async () => {
    const response = await app.inject({ method: 'GET', url: '/api/test/crash' });
    expect(response.statusCode).toBe(500);
    expect(errorOf(response.json())).toEqual({
      code: 'internal_error',
      message: API_ERROR_MESSAGES.internal_error,
    });
    expect(response.body).not.toContain('10.0.0.7');
    expect(response.body).not.toContain('stack');
    const logged = logs.lines.find((line) => line.level === 50);
    expect(JSON.stringify(logged)).toContain(SECRET_DETAIL);
    expect(JSON.stringify(logged)).toContain('"stack"');
  });

  it('503: using app.db without a database → service_unavailable', async () => {
    const response = await app.inject({ method: 'GET', url: '/api/test/db' });
    expect(response.statusCode).toBe(503);
    expect(errorOf(response.json()).code).toBe('service_unavailable');
  });
});

describe('error plugin in development and production', () => {
  async function crashBody(nodeEnv: string): Promise<ApiErrorBody['error']> {
    const app = await buildTestApp({ env: { NODE_ENV: nodeEnv } });
    try {
      await addFailingRoutes(app);
      const response = await app.inject({ method: 'GET', url: '/api/test/crash' });
      expect(response.statusCode).toBe(500);
      return errorOf(response.json());
    } finally {
      await app.close();
    }
  }

  it('development adds details.debug to speed up local debugging', async () => {
    const error = await crashBody('development');
    expect(error.details).toEqual({ debug: SECRET_DETAIL });
  });

  it('production sends the contract text only', async () => {
    const error = await crashBody('production');
    expect(error).toEqual({ code: 'internal_error', message: API_ERROR_MESSAGES.internal_error });
  });
});

describe('429 rate limit', () => {
  let app: FastifyInstance;

  beforeAll(async () => {
    app = await buildTestApp({ env: { RATE_LIMIT_MAX: '2', RATE_LIMIT_WINDOW_MS: '60000' } });
  });

  afterAll(async () => {
    await app.close();
  });

  it('answers rate_limited with Retry-After once the limit is used up', async () => {
    const url = '/api/unknown-route';
    expect((await app.inject({ method: 'GET', url })).statusCode).toBe(404);
    expect((await app.inject({ method: 'GET', url })).statusCode).toBe(404);
    const response = await app.inject({ method: 'GET', url });
    expect(response.statusCode).toBe(429);
    expect(Number(response.headers['retry-after'])).toBeGreaterThan(0);
    expect(response.headers['x-request-id']).toBeDefined();
    const error = errorOf(response.json());
    expect(error.code).toBe('rate_limited');
    expect(error.message).toBe(API_ERROR_MESSAGES.rate_limited);
    expect(error.details?.retryAfterSeconds).toBeGreaterThan(0);
  });

  it('never limits the health check', async () => {
    for (let i = 0; i < 5; i += 1) {
      expect((await app.inject({ method: 'GET', url: '/api/health' })).statusCode).toBe(200);
    }
  });
});

describe('validationAppError', () => {
  it('lists every invalid field', () => {
    const result = z.object({ a: z.string(), b: z.object({ c: z.int() }) }).safeParse({ b: {} });
    expect(result.success).toBe(false);
    const error = validationAppError(result.error?.issues ?? []);
    expect(error.code).toBe('validation_failed');
    expect(error.details).toMatchObject({ fields: [{ path: 'a' }, { path: 'b.c' }] });
  });

  it("uses a refinement's own errorCode (e.g. insufficient_stock)", () => {
    const schema = z.object({
      qty: z.number().refine((value) => value <= 4, {
        error: 'Only 4 left in stock.',
        params: { errorCode: 'insufficient_stock' },
      }),
    });
    const result = schema.safeParse({ qty: 10 });
    const error = validationAppError(result.error?.issues ?? []);
    expect(error.code).toBe('insufficient_stock');
    expect(error.statusCode).toBe(422);
    expect(error.message).toBe('Only 4 left in stock.');
  });

  it('ignores an errorCode that is not a contract code', () => {
    const schema = z.string().refine(() => false, { params: { errorCode: 'made_up' } });
    const error = validationAppError(schema.safeParse('x').error?.issues ?? []);
    expect(error.code).toBe('validation_failed');
  });
});
