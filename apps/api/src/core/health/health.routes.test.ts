import { healthResponseSchema } from '@erp/shared';
import { drizzle } from 'drizzle-orm/postgres-js';
import type { Redis } from 'ioredis';
import { describe, expect, it } from 'vitest';
import type { DatabaseHandle } from '../../db/plugin.js';
import * as schema from '../../db/schema/index.js';
import { buildTestApp } from '../testing.js';

function failingDatabase(): DatabaseHandle {
  const db = drizzle.mock({ schema });
  Object.assign(db, {
    execute: () => Promise.reject(new Error('connection refused')),
  });
  return { db, close: () => Promise.resolve() };
}

function fakeRedis(ping: () => Promise<string>): Redis {
  // The rate-limit plugin registers its Lua command at startup; health never runs it.
  return {
    ping,
    on: () => undefined,
    defineCommand: () => undefined,
    status: 'ready',
  } as unknown as Redis;
}

describe('GET /api/health', () => {
  it('reports ok with no database or Redis configured; anonymous gets no details', async () => {
    const app = await buildTestApp();
    try {
      const response = await app.inject({ method: 'GET', url: '/api/health' });
      expect(response.statusCode).toBe(200);
      const body = healthResponseSchema.parse(response.json());
      expect(body.status).toBe('ok');
      expect(Object.keys(body).sort()).toEqual(['status', 'uptimeSeconds']);
    } finally {
      await app.close();
    }
  });

  it('reports degraded (still 200) when the database is down', async () => {
    const app = await buildTestApp({ deps: { db: failingDatabase() } });
    try {
      const response = await app.inject({ method: 'GET', url: '/api/health' });
      expect(response.statusCode).toBe(200);
      const body = healthResponseSchema.parse(response.json());
      expect(body.status).toBe('degraded');
      // Which dependency is down is internal (SEC-003): signed-in users only.
      expect(body.database).toBeUndefined();
    } finally {
      await app.close();
    }
  });

  it('reports degraded when Redis does not answer the ping', async () => {
    const redis = fakeRedis(() => Promise.reject(new Error('down')));
    const app = await buildTestApp({ deps: { redis } });
    try {
      const response = await app.inject({ method: 'GET', url: '/api/health' });
      const body = healthResponseSchema.parse(response.json());
      expect(body.status).toBe('degraded');
      expect(body.redis).toBeUndefined();
    } finally {
      await app.close();
    }
  });
});
