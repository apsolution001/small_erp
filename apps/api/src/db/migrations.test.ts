/**
 * The roles migration on a database that already has companies and users (made before roles
 * existed): every company gets Admin / Manager / Staff and every existing user becomes Admin.
 */
import { cpSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DEFAULT_ROLES } from '@erp/shared';
import { sql } from 'drizzle-orm';
import { migrate } from 'drizzle-orm/postgres-js/migrator';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { MIGRATIONS_FOLDER, runMigrations } from './migrate.js';
import {
  acquireTestDatabase,
  DB_HOOK_TIMEOUT_MS,
  testDatabaseUrl,
  type TestDatabase,
} from './testing/test-database.js';

interface Journal {
  entries: { idx: number; tag: string }[];
}

/** A copy of the migrations folder whose journal stops after the first `count` entries. */
function firstMigrations(count: number): string {
  const folder = mkdtempSync(join(tmpdir(), 'small-erp-migrations-'));
  cpSync(MIGRATIONS_FOLDER, folder, { recursive: true });
  const journalPath = join(folder, 'meta', '_journal.json');
  const journal = JSON.parse(readFileSync(journalPath, 'utf8')) as Journal;
  journal.entries = journal.entries.slice(0, count);
  writeFileSync(journalPath, JSON.stringify(journal));
  return folder;
}

describe.skipIf(testDatabaseUrl() === null)('roles backfill migration', () => {
  let tdb: TestDatabase;
  let partial: string;

  beforeAll(async () => {
    tdb = await acquireTestDatabase({ migrate: false });
    partial = firstMigrations(1); // 0000: companies + auth only
  }, DB_HOOK_TIMEOUT_MS);

  afterAll(async () => {
    rmSync(partial, { recursive: true, force: true });
    await tdb.release();
  });

  it('gives every existing company the default roles and makes every user Admin', async () => {
    await migrate(tdb.db, { migrationsFolder: partial });
    await tdb.db.execute(sql`
      with c as (
        insert into companies (name) values ('Old Co A'), ('Old Co B') returning id, name
      )
      insert into "user" (name, email, company_id)
      select 'Owner of ' || c.name, lower(replace(c.name, ' ', '')) || '@example.com', c.id from c
    `);

    await runMigrations(tdb.db);

    const users = await tdb.db.execute<{ email: string; role: string; is_admin: boolean }>(sql`
      select u.email, r.name as role, r.is_admin
      from "user" u join roles r on r.id = u.role_id and r.company_id = u.company_id
      order by u.email
    `);
    expect(users.map((u) => [u.email, u.role, u.is_admin])).toEqual([
      ['oldcoa@example.com', 'Admin', true],
      ['oldcob@example.com', 'Admin', true],
    ]);

    const perCompany = await tdb.db.execute<{ name: string; n: number }>(sql`
      select c.name, count(r.id)::int as n from companies c join roles r on r.company_id = c.id
      group by c.name order by c.name
    `);
    expect(perCompany.map((row) => [row.name, row.n])).toEqual([
      ['Old Co A', 3],
      ['Old Co B', 3],
    ]);

    const grants = await tdb.db.execute<{ name: string; permission: string }>(sql`
      select r.name, p.permission from roles r join role_permissions p on p.role_id = r.id
      where r.company_id = (select id from companies where name = 'Old Co A')
    `);
    const keysOf = (role: string) =>
      grants
        .filter((g) => g.name === role)
        .map((g) => g.permission)
        .sort();
    // The SQL snapshot equals the live registry today; a later registry change is fine.
    expect(keysOf('Manager')).toEqual([...DEFAULT_ROLES.manager.permissions].sort());
    // Migration 0059 leaves the shift master of existing Staff roles to the company admin; only new
    // companies get it by default.
    const newCompaniesOnly = ['masters.shift.create', 'masters.shift.view'];
    expect(DEFAULT_ROLES.staff.permissions).toEqual(expect.arrayContaining(newCompaniesOnly));
    expect(keysOf('Staff')).toEqual(
      DEFAULT_ROLES.staff.permissions.filter((key) => !newCompaniesOnly.includes(key)).sort(),
    );
    expect(keysOf('Admin')).toEqual([]);

    const nullable = await tdb.db.execute<{ is_nullable: string }>(sql`
      select is_nullable from information_schema.columns
      where table_name = 'user' and column_name = 'role_id'
    `);
    expect(nullable[0]?.is_nullable).toBe('NO');
    // Replays every migration from an empty schema; the list grows with each module, so the
    // default 5 s is too tight when all test files run in parallel.
  }, 30_000);
});
