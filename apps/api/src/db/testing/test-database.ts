/**
 * Test database helper. Tests never touch the dev data: they use a separate database whose name
 * must end in `_test` (default `small_erp_test`, on the same server as the dev database).
 *
 * Several test files may run in parallel workers, so each file takes a Postgres advisory lock for
 * its whole run (`acquireTestDatabase` in `beforeAll`, `release` in `afterAll`). Inside the lock
 * the database is wiped and migrated from scratch, so every file starts from an empty, current
 * schema. The database is created on first use (the dev user owns the local server).
 *
 * URL resolution: `TEST_DATABASE_URL`, else `DATABASE_URL` (env or `apps/api/.env`) with the
 * database name replaced by `small_erp_test` (or `TEST_DATABASE_NAME`, which must also end in
 * `_test`: lets parallel worktrees test on separate databases instead of queueing on one lock). When neither exists (a machine without a database)
 * `testDatabaseUrl()` returns null and DB test suites are skipped with a visible reason.
 */
import { existsSync, readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { parseEnv } from 'node:util';
import postgres from 'postgres';
import { createDatabase, type Database } from '../client.js';
import type { DatabaseHandle } from '../plugin.js';
import { runMigrations } from '../migrate.js';

const TEST_DB_NAME = 'small_erp_test';

/** The test database name: `TEST_DATABASE_NAME` when set, else `small_erp_test`. */
function testDatabaseName(): string {
  const name = process.env.TEST_DATABASE_NAME;
  return name === undefined || name === '' ? TEST_DB_NAME : name;
}
/** Arbitrary constant shared by every test file (advisory lock key). */
const LOCK_KEY = 5_150_017;
/**
 * Hook timeout for `acquireTestDatabase` / `release`. The lock makes the database files run one
 * after another, so a file's `beforeAll` also waits for every file queued before it: on a busy
 * machine that wait is most of a full API run (several minutes), and a 2-minute limit failed
 * healthy files at the back of the queue. The bound only catches a hang, not a slow queue.
 */
export const DB_HOOK_TIMEOUT_MS = 15 * 60_000;

function envFileDatabaseUrl(): string | undefined {
  const envPath = fileURLToPath(new URL('../../../.env', import.meta.url));
  if (!existsSync(envPath)) {
    return undefined;
  }
  return parseEnv(readFileSync(envPath, 'utf8')).DATABASE_URL;
}

function databaseName(url: string): string {
  return decodeURIComponent(new URL(url).pathname.replace(/^\//, ''));
}

function assertTestDatabase(url: string): void {
  if (!databaseName(url).endsWith('_test')) {
    throw new Error(`Refusing to use "${databaseName(url)}" for tests: the name must end in _test`);
  }
}

/** The test database URL, or null when no database is configured on this machine. */
export function testDatabaseUrl(): string | null {
  const explicit = process.env.TEST_DATABASE_URL;
  if (explicit !== undefined && explicit !== '') {
    assertTestDatabase(explicit);
    return explicit;
  }
  const base = process.env.DATABASE_URL ?? envFileDatabaseUrl();
  if (base === undefined || base === '') {
    return null;
  }
  const url = new URL(base);
  url.pathname = `/${testDatabaseName()}`;
  const result = url.toString();
  assertTestDatabase(result);
  return result;
}

/** Creates the test database when it is missing (connects to the `postgres` maintenance DB). */
async function ensureDatabaseExists(url: string): Promise<void> {
  const name = databaseName(url);
  const admin = new URL(url);
  admin.pathname = '/postgres';
  const sql = postgres(admin.toString(), { max: 1, onnotice: () => undefined });
  try {
    const rows = await sql`select 1 from pg_database where datname = ${name}`;
    if (rows.length === 0) {
      try {
        await sql.unsafe(`create database "${name.replaceAll('"', '""')}"`);
      } catch (error) {
        // Another worker created it at the same moment: 42P04 (already exists), or 23505 when
        // both inserts race on pg_database's unique name index.
        const raced =
          error instanceof postgres.PostgresError &&
          (error.code === '42P04' || error.code === '23505');
        if (!raced) {
          throw error;
        }
      }
    }
  } finally {
    await sql.end({ timeout: 5 });
  }
}

export interface TestDatabase extends Database {
  url: string;
  /** A handle for `buildTestApp({ deps: { db } })`; the test file closes the pool, not the app. */
  handle: DatabaseHandle;
  /** Releases the lock and closes all connections. Call in `afterAll`. */
  release: () => Promise<void>;
}

export interface AcquireOptions {
  /** Apply every migration after the wipe (default true). The migration tests apply their own. */
  migrate?: boolean;
}

/** Locks, wipes and (by default) migrates the test database. */
export async function acquireTestDatabase(options: AcquireOptions = {}): Promise<TestDatabase> {
  const url = testDatabaseUrl();
  if (url === null) {
    throw new Error('No test database configured (set TEST_DATABASE_URL or DATABASE_URL)');
  }
  assertTestDatabase(url);
  await ensureDatabaseExists(url);

  const lock = postgres(url, { max: 1, onnotice: () => undefined, idle_timeout: 0 });
  await lock`select pg_advisory_lock(${LOCK_KEY})`;
  let database: Database | null = null;
  try {
    await lock.unsafe(
      'drop schema if exists drizzle cascade; drop schema if exists public cascade; create schema public;',
    );
    database = createDatabase({ DATABASE_URL: url }, { maxConnections: 4 });
    if (options.migrate !== false) await runMigrations(database.db);
  } catch (error) {
    await database?.close();
    await lock`select pg_advisory_unlock(${LOCK_KEY})`;
    await lock.end({ timeout: 5 });
    throw error;
  }
  const opened = database;
  return {
    ...opened,
    url,
    handle: { db: opened.db, close: () => Promise.resolve() },
    release: async () => {
      try {
        await opened.close();
      } finally {
        await lock`select pg_advisory_unlock(${LOCK_KEY})`;
        await lock.end({ timeout: 5 });
      }
    },
  };
}
