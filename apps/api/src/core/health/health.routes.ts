import { API_BASE_PATH, healthResponseSchema, type DependencyStatus } from '@erp/shared';
import { sql } from 'drizzle-orm';
import type { FastifyInstance, FastifyPluginCallback } from 'fastify';
import type { ZodTypeProvider } from '../http/validation.js';

/** A dependency that has not answered within this time counts as down. */
const CHECK_TIMEOUT_MS = 2_000;

async function withTimeout<T>(work: Promise<T>): Promise<T> {
  let timer: NodeJS.Timeout | undefined;
  const timeout = new Promise<never>((_resolve, reject) => {
    timer = setTimeout(() => {
      reject(new Error('health check timed out'));
    }, CHECK_TIMEOUT_MS);
  });
  try {
    return await Promise.race([work, timeout]);
  } finally {
    clearTimeout(timer);
  }
}

async function databaseStatus(app: FastifyInstance): Promise<DependencyStatus> {
  if (!app.hasDatabase) return 'not_configured';
  try {
    await withTimeout(app.db.execute(sql`select 1`));
    return 'up';
  } catch (error) {
    app.log.warn({ err: error }, 'health: database check failed');
    return 'down';
  }
}

async function redisStatus(app: FastifyInstance): Promise<DependencyStatus> {
  const { redis } = app;
  if (!redis) return 'not_configured';
  try {
    await withTimeout(redis.ping());
    return 'up';
  } catch (error) {
    app.log.warn({ err: error }, 'health: redis check failed');
    return 'down';
  }
}

/**
 * `GET /api/health`, used by the web app, the dev scripts, Docker and the reverse proxy.
 * Always answers 200 while the process runs (liveness); `status` is `degraded` when the database
 * or Redis is down. Exempt from the rate limit, because the container checks it every 30 s.
 *
 * SEC-003: which dependency is down is internal detail. `database` and `redis` are sent to
 * signed-in users only; anonymous callers get `status` and `uptimeSeconds`. The route is public;
 * a session that cannot be resolved (database down) counts as anonymous (access.plugin.ts).
 */
export const healthRoutes: FastifyPluginCallback = (app, _options, done) => {
  app.withTypeProvider<ZodTypeProvider>().get(
    `${API_BASE_PATH}/health`,
    {
      schema: { response: { 200: healthResponseSchema } },
      // No rate limit: Docker checks it every 30 s.
      config: { access: 'public', rateLimit: false },
    },
    async (request) => {
      const [database, redis] = await Promise.all([databaseStatus(app), redisStatus(app)]);
      const degraded = database === 'down' || redis === 'down';
      const summary = {
        status: degraded ? ('degraded' as const) : ('ok' as const),
        uptimeSeconds: Math.round(process.uptime()),
      };
      return request.auth ? { ...summary, database, redis } : summary;
    },
  );
  done();
};
