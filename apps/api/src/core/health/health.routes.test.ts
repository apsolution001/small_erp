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
  it('reports ok with no database or Redis configured', async () => {
    const app = await buildTestApp();
    try {
      const response = await app.inject({ method: 'GET', url: '/api/health' });
      expect(response.statusCode).toBe(200);
      const body = healthResponseSchema.parse(response.json());
      expect(body).toMatchObject({
        status: 'ok',
        database: 'not_configured',
        redis: 'not_configured',
      });
    } finally {
      await app.close();
    }
  });

  it('reports degraded (still 200) when the database is down', async () => {
    const app = await buildTestApp({ deps: { db: failingDatabase() } });
    try {
      const response = await app.inject({ method: 'GET', url: '/api/health' });
      expect(response.statusCode).toBe(200);
      expect(healthResponseSchema.parse(response.json())).toMatchObject({
        status: 'degraded',
        database: 'down',
      });
    } finally {
      await app.close();
    }
  });

  it('reports redis up when it answers the ping', async () => {
    const redis = fakeRedis(() => Promise.resolve('PONG'));
    const app = await buildTestApp({ deps: { redis } });
    try {
      const response = await app.inject({ method: 'GET', url: '/api/health' });
      expect(healthResponseSchema.parse(response.json())).toMatchObject({
        status: 'ok',
        redis: 'up',
      });
    } finally {
      await app.close();
    }
  });
});
