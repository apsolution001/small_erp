/**
 * Database client: one postgres.js connection pool plus the typed Drizzle instance.
 *
 * Create it once at startup (`createDatabase(config)`), share it, and call `close()` on shutdown
 * and in tests so the process can exit (postgres.js keeps sockets open otherwise).
 */
import { drizzle, type PostgresJsDatabase } from 'drizzle-orm/postgres-js';
import postgres from 'postgres';
import type { AppConfig } from '../core/config/env.js';
import * as schema from './schema/index.js';

export type DatabaseSchema = typeof schema;
export type Db = PostgresJsDatabase<DatabaseSchema>;
/** A transaction handle has the same query API as `Db`. */
export type Tx = Parameters<Parameters<Db['transaction']>[0]>[0];

export interface DatabaseOptions {
  /** Maximum pool size. Default 10. */
  maxConnections?: number;
  /** Seconds before an idle connection is closed. Default 30. */
  idleTimeoutSec?: number;
  /** Seconds to wait for a new connection. Default 10. */
  connectTimeoutSec?: number;
  /** Application name shown in `pg_stat_activity`. */
  applicationName?: string;
}

export interface Database {
  db: Db;
  /** The raw postgres.js client (for `LISTEN`, advisory locks, and the migrator). */
  sql: postgres.Sql;
  /** Closes every pooled connection; waits up to `timeoutSec` for running queries. */
  close: (timeoutSec?: number) => Promise<void>;
}

export function createDatabase(
  config: Pick<AppConfig, 'DATABASE_URL'>,
  options: DatabaseOptions = {},
): Database {
  const sql = postgres(config.DATABASE_URL, {
    max: options.maxConnections ?? 10,
    idle_timeout: options.idleTimeoutSec ?? 30,
    connect_timeout: options.connectTimeoutSec ?? 10,
    connection: { application_name: options.applicationName ?? 'small-erp-api' },
    // Notices (e.g. "relation already exists, skipping") are not errors; keep logs quiet.
    onnotice: () => undefined,
  });
  const db = drizzle(sql, { schema });
  let closed = false;
  return {
    db,
    sql,
    close: async (timeoutSec = 5) => {
      if (closed) {
        return;
      }
      closed = true;
      await sql.end({ timeout: timeoutSec });
    },
  };
}
