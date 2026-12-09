/**
 * Row-Level Security and the write-only audit trail, tested with hand-written SQL inside the
 * tenant helper: even a query that forgets its `company_id` filter only sees its own company.
 */
import { sql } from 'drizzle-orm';
import type { FastifyInstance } from 'fastify';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { pgErrorOf } from '../../db/pg-errors.js';
import { auditLog, roles } from '../../db/schema/index.js';
import {
  acquireTestDatabase,
  DB_HOOK_TIMEOUT_MS,
  testDatabaseUrl,
  type TestDatabase,
} from '../../db/testing/test-database.js';
import { signUpAdmin, type SignedInUser } from '../../modules/settings/users/test-support.js';
import { buildTestApp } from '../testing.js';
import { withoutTenant, withTenant } from './with-tenant.js';

describe.skipIf(testDatabaseUrl() === null)('tenant isolation (needs the test database)', () => {
  let tdb: TestDatabase;
  let app: FastifyInstance;
  let a: SignedInUser;
  let b: SignedInUser;
  let uomOfA: string;

  beforeAll(async () => {
    tdb = await acquireTestDatabase();
    app = await buildTestApp({ deps: { db: tdb.handle } });
    a = await signUpAdmin(app, 'Company A');
    b = await signUpAdmin(app, 'Company B');
    const created = await a.browser.post('/api/masters/uoms', {
      code: 'KG',
      name: 'Kilogram',
      decimals: 3,
    });
    uomOfA = created.json<{ id: string }>().id;
  }, DB_HOOK_TIMEOUT_MS);

  afterAll(async () => {
    await app.close();
    await tdb.release();
  });

  const companyOf = (user: SignedInUser) => user.session.company.id;

  it('an unfiltered SELECT in company B sees none of A’s rows', async () => {
    const seen = await withTenant(tdb.db, companyOf(b), async (t) => {
      const uomRows = await t.tx.execute<{ id: string }>(sql`select id from uoms`);
      const roleRows = await t.tx.execute<{ company_id: string }>(
        sql`select company_id from roles`,
      );
      const grants = await t.tx.execute<{ n: number }>(
        sql`select count(*)::int as n from role_permissions`,
      );
      const audit = await t.tx.execute<{ company_id: string }>(
        sql`select company_id from audit_log`,
      );
      return { uomRows, roleRows, grants: grants[0]?.n ?? 0, audit };
    });
    expect(seen.uomRows.map((r) => r.id)).not.toContain(uomOfA);
    expect(new Set(seen.roleRows.map((r) => r.company_id))).toEqual(new Set([companyOf(b)]));
    // Manager + Staff of B only: A's grants are invisible.
    expect(seen.grants).toBeGreaterThan(0);
    expect(seen.audit.every((r) => r.company_id === companyOf(b))).toBe(true);
  });

  it('company B cannot update or delete A’s rows, even by id', async () => {
    const result = await withTenant(tdb.db, companyOf(b), async (t) => {
      const updated = await t.tx.execute(
        sql`update uoms set name = 'Hacked' where id = ${uomOfA} returning id`,
      );
      const deleted = await t.tx.execute(sql`delete from uoms where id = ${uomOfA} returning id`);
      return { updated: updated.length, deleted: deleted.length };
    });
    expect(result).toEqual({ updated: 0, deleted: 0 });
    const still = await withTenant(tdb.db, companyOf(a), (t) =>
      t.tx.execute<{ name: string }>(sql`select name from uoms where id = ${uomOfA}`),
    );
    expect(still[0]?.name).toBe('Kilogram');
  });

  it('company B cannot insert a row for company A', async () => {
    const attempt = withTenant(tdb.db, companyOf(b), (t) =>
      t.tx.insert(roles).values({ companyId: companyOf(a), name: 'Planted' }),
    );
    await expect(attempt).rejects.toSatisfy((error: unknown) => pgErrorOf(error)?.code === '42501');
  });

  it('without a tenant, company tables read as empty', async () => {
    const rows = await withoutTenant(tdb.db, (tx) =>
      tx.execute<{ n: number }>(sql`select count(*)::int as n from uoms`),
    );
    expect(rows[0]?.n).toBe(0);
  });

  it('a tenant cannot write anonymous audit rows, nor rows for another company', async () => {
    const anonymous = withTenant(tdb.db, companyOf(b), (t) =>
      t.tx.insert(auditLog).values({ action: 'x', outcome: 'success' }),
    );
    await expect(anonymous).rejects.toSatisfy((e: unknown) => pgErrorOf(e)?.code === '42501');
    const foreign = withTenant(tdb.db, companyOf(b), (t) =>
      t.tx.insert(auditLog).values({ companyId: companyOf(a), action: 'x', outcome: 'success' }),
    );
    await expect(foreign).rejects.toSatisfy((e: unknown) => pgErrorOf(e)?.code === '42501');
  });

  it('the audit trail rejects UPDATE, DELETE and TRUNCATE, even for the table owner', async () => {
    const attempts = [
      sql`update audit_log set action = 'changed'`,
      sql`delete from audit_log`,
      sql`truncate audit_log`,
    ];
    for (const statement of attempts) {
      // tdb.db connects as the owner (a superuser in dev): only the trigger can stop it.
      await expect(tdb.db.execute(statement)).rejects.toSatisfy(
        (e: unknown) => pgErrorOf(e)?.code === '42501',
      );
      // And the tenant role has no UPDATE / DELETE grant at all.
      await expect(
        withTenant(tdb.db, companyOf(a), (t) => t.tx.execute(statement)),
      ).rejects.toSatisfy((e: unknown) => pgErrorOf(e)?.code === '42501');
    }
    const rows = await tdb.db.execute<{ n: number }>(
      sql`select count(*)::int as n from audit_log where action = 'changed'`,
    );
    expect(rows[0]?.n).toBe(0);
  });

  it('the tenant setting does not leak to the next transaction on a pooled connection', async () => {
    await withTenant(tdb.db, companyOf(a), (t) => t.tx.execute(sql`select 1`));
    const after = await tdb.db.execute<{ company: string | null; role: string }>(
      sql`select nullif(current_setting('app.company_id', true), '') as company, current_user as role`,
    );
    expect(after[0]?.company ?? null).toBeNull();
    expect(after[0]?.role).not.toBe('small_erp_app');
  });
});
