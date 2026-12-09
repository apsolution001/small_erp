import type { FastifyInstance } from 'fastify';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { buildTestApp, createLogCollector } from '../testing.js';

describe('structured logging', () => {
  let app: FastifyInstance;
  const logs = createLogCollector();

  beforeAll(async () => {
    app = await buildTestApp({ env: { LOG_LEVEL: 'info' }, deps: { logStream: logs.stream } });
    app.post('/api/test/log', { config: { access: 'public' } }, (request) => {
      request.log.info({ headers: request.headers, body: request.body }, 'test request');
      return { ok: true };
    });
  });

  afterAll(async () => {
    await app.close();
  });

  it('redacts auth headers, cookies and password fields, and tags lines with the request id', async () => {
    const response = await app.inject({
      method: 'POST',
      url: '/api/test/log',
      headers: {
        authorization: 'Bearer secret-token',
        cookie: 'session=secret-cookie',
        'x-request-id': 'req-redaction-1',
      },
      payload: { email: 'a@example.com', password: 'hunter2' },
    });
    expect(response.statusCode).toBe(200);

    const line = logs.lines.find((entry) => entry.msg === 'test request');
    expect(line).toBeDefined();
    expect(line?.reqId).toBe('req-redaction-1');
    expect(line?.headers).toMatchObject({
      authorization: '[Redacted]',
      cookie: '[Redacted]',
    });
    expect(line?.body).toMatchObject({ email: 'a@example.com', password: '[Redacted]' });

    const everything = JSON.stringify(logs.lines);
    expect(everything).not.toContain('secret-token');
    expect(everything).not.toContain('secret-cookie');
    expect(everything).not.toContain('hunter2');
  });
});
