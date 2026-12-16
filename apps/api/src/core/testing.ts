/**
 * Helpers for API tests (`app.inject()`); no test framework imports, so any `*.test.ts` can use
 * them. A test app has no Redis (in-memory rate limit) and no database unless one is passed.
 *
 *   const app = await buildTestApp({ env: { LOG_LEVEL: 'info' } });
 */
import type { FastifyInstance } from 'fastify';
import { buildApp, type AppDependencies } from '../app.js';
import { loadConfig, type AppConfig } from './config/env.js';
import type { LogStream } from './http/request-context.js';

export const TEST_ENV: Readonly<Record<string, string>> = Object.freeze({
  NODE_ENV: 'test',
  LOG_LEVEL: 'silent',
  DATABASE_URL: 'postgres://user:pass@127.0.0.1:5433/small_erp_test',
  REDIS_URL: 'redis://127.0.0.1:6380',
  BETTER_AUTH_SECRET: 'test-secret-that-is-at-least-32-characters-long',
  SETTINGS_ENCRYPTION_KEY: 'MDEyMzQ1Njc4OWFiY2RlZjAxMjM0NTY3ODlhYmNkZWY=',
  APP_URL: 'http://localhost:5174',
  FILE_STORAGE_DIR: './data/test-files',
  WEB_ORIGIN: 'http://localhost:5173',
});

export function testConfig(overrides: Record<string, string> = {}): Readonly<AppConfig> {
  return loadConfig({ ...TEST_ENV, ...overrides });
}

/** Collects the app's JSON log lines; pass `stream` as `deps.logStream` and LOG_LEVEL=info. */
export function createLogCollector(): {
  lines: Record<string, unknown>[];
  stream: LogStream;
} {
  const lines: Record<string, unknown>[] = [];
  return {
    lines,
    stream: {
      write(line: string) {
        lines.push(JSON.parse(line) as Record<string, unknown>);
      },
    },
  };
}

export function buildTestApp(
  options: { env?: Record<string, string>; deps?: AppDependencies } = {},
): Promise<FastifyInstance> {
  return buildApp(testConfig(options.env), { db: null, redis: null, ...options.deps });
}
