/**
 * Decorates `app.db` with the Drizzle client from `src/db/client.ts`. Repos query through it:
 * `app.db.select().from(item)…`, `app.db.query.item…`,
 * `app.db.transaction(async (tx) => …)`.
 *
 * - `buildApp` opens the pool from `DATABASE_URL` (postgres.js connects lazily, on the first
 *   query) and closes it on shutdown.
 * - Tests inject their own handle, e.g. from `acquireTestDatabase()`, or null for "no database":
 *   then every `app.db` use answers 503 `service_unavailable`.
 */
import type { FastifyPluginCallback } from 'fastify';
import fp from 'fastify-plugin';
import { createDatabase, type Db } from './client.js';
import { AppError } from '../core/http/app-error.js';

/** The Drizzle database every handler uses (full schema types, relational queries). */
export type AppDatabase = Db;

/** What the app needs from a database: the client and a way to close its pool. */
export interface DatabaseHandle {
  readonly db: AppDatabase;
  close(): Promise<void>;
}

declare module 'fastify' {
  interface FastifyInstance {
    /** The Drizzle client. Throws 503 `service_unavailable` when no database is configured. */
    readonly db: AppDatabase;
    /** False when the app runs without a database (tests); `app.db` would throw 503. */
    readonly hasDatabase: boolean;
  }
}

export interface DbPluginOptions {
  handle: DatabaseHandle | null;
  /** Close the handle when the app closes (true when the app opened it). */
  owned: boolean;
}

/** Opens the API's connection pool. Nothing connects until the first query. */
export function openDatabase(databaseUrl: string): DatabaseHandle {
  const database = createDatabase(
    { DATABASE_URL: databaseUrl },
    { applicationName: 'small-erp-api' },
  );
  return { db: database.db, close: () => database.close() };
}

const dbPlugin: FastifyPluginCallback<DbPluginOptions> = (app, options, done) => {
  const { handle, owned } = options;
  app.decorate('hasDatabase', handle !== null);
  app.decorate('db', {
    getter(): AppDatabase {
      if (!handle) {
        throw new AppError('service_unavailable');
      }
      return handle.db;
    },
  });
  if (handle && owned) {
    app.addHook('onClose', async () => {
      await handle.close();
    });
  }
  done();
};

export default fp(dbPlugin, { name: 'erp-db', fastify: '5.x' });
