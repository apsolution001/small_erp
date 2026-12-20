/**
 * Migration 0046 (contact person backfill, owner 2026-12-20 "double entry removed"): before 0047
 * drops `contact_person` from customers and suppliers, every filled value becomes a contact person
 * of that party, with the party's mobile and email, per company.
 *
 * How it is tested on the CURRENT schema: inside ONE transaction the old column is added back,
 * filled, the migration file's SQL is run as written, the result is read, and the transaction is
 * rolled back, so the test database is left exactly as it was (DDL is transactional in
 * PostgreSQL). Parties and their existing people are created through the real API first.
 */
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import {
  customerDetailSchema,
  supplierDetailSchema,
  type CustomerInput,
  type SupplierInput,
} from '@erp/shared';
import { eq, inArray, sql } from 'drizzle-orm';
import type { FastifyInstance } from 'fastify';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { buildTestApp } from '../core/testing.js';
import { customerInput } from '../modules/crm/lead/test-support.js';
import { supplierInput } from '../modules/crm/contact/test-support.js';
import { signUpAdmin, type SignedInUser } from '../modules/settings/users/test-support.js';
import { contacts } from './schema/index.js';
import {
  acquireTestDatabase,
  DB_HOOK_TIMEOUT_MS,
  testDatabaseUrl,
  type TestDatabase,
} from './testing/test-database.js';

const BACKFILL_SQL = readFileSync(
  fileURLToPath(new URL('../../drizzle/0046_contact_person_backfill.sql', import.meta.url)),
  'utf8',
);

/** Thrown at the end of the transaction so everything it did is rolled back. */
class Rollback extends Error {}

type BackfilledRow = typeof contacts.$inferSelect;

describe.skipIf(testDatabaseUrl() === null)('contact person backfill migration 0046', () => {
  let tdb: TestDatabase;
  let app: FastifyInstance;
  let a: SignedInUser;
  let b: SignedInUser;

  beforeAll(async () => {
    tdb = await acquireTestDatabase();
    app = await buildTestApp({ deps: { db: tdb.handle } });
    a = await signUpAdmin(app, 'Backfill A Co');
    b = await signUpAdmin(app, 'Backfill B Co');
  }, DB_HOOK_TIMEOUT_MS);

  afterAll(async () => {
    await app.close();
    await tdb.release();
  });

  async function customer(as: SignedInUser, code: string, overrides: Partial<CustomerInput> = {}) {
    const response = await as.browser.post(
      '/api/masters/customers',
      customerInput(code, overrides),
    );
    expect(response.statusCode, response.body).toBe(201);
    return customerDetailSchema.parse(response.json());
  }

  async function supplier(as: SignedInUser, code: string, overrides: Partial<SupplierInput> = {}) {
    const response = await as.browser.post(
      '/api/masters/suppliers',
      supplierInput(code, overrides),
    );
    expect(response.statusCode, response.body).toBe(201);
    return supplierDetailSchema.parse(response.json());
  }

  it('copies each filled contact_person into a contact person of its party, per company', async () => {
    const plain = await customer(a, 'BF-1', { mobile: '9876543210', email: 'ravi@old.in' });
    const hasPrimary = await customer(a, 'BF-2', {
      contactPersons: [{ name: 'Existing Main', isPrimary: true }],
    });
    const sameName = await customer(a, 'BF-3', { contactPersons: [{ name: 'Same Name' }] });
    const blank = await customer(a, 'BF-4');
    const long = await customer(a, 'BF-5');
    const vendor = await supplier(a, 'BF-S1', { mobile: '9123456780' });
    const other = await customer(b, 'BF-1');
    const customerIds = [plain.id, hasPrimary.id, sameName.id, blank.id, long.id, other.id];
    const longName = `Long ${'n'.repeat(120)}`;

    let rows: BackfilledRow[] = [];
    let caught: unknown = null;
    try {
      await tdb.db.transaction(async (tx) => {
        // The columns as they were before 0047 dropped them.
        await tx.execute(sql`alter table customers add column contact_person text`);
        await tx.execute(sql`alter table suppliers add column contact_person text`);
        const fill = async (companyId: string, statements: () => Promise<unknown>) => {
          await tx.execute(sql`select set_config('app.company_id', ${companyId}, true)`);
          await statements();
        };
        await fill(a.session.company.id, async () => {
          const set = (id: string, value: string) =>
            tx.execute(sql`update customers set contact_person = ${value} where id = ${id}`);
          await set(plain.id, '  Ravi Kumar ');
          await set(hasPrimary.id, 'Second Person');
          await set(sameName.id, ' same NAME ');
          await set(blank.id, '   ');
          await set(long.id, longName);
          await tx.execute(
            sql`update suppliers set contact_person = 'Supplier Person' where id = ${vendor.id}`,
          );
        });
        await fill(b.session.company.id, () =>
          tx.execute(sql`update customers set contact_person = 'B Person' where id = ${other.id}`),
        );

        await tx.execute(sql.raw(BACKFILL_SQL));

        // Read per company (RLS), as the app would.
        for (const companyId of [a.session.company.id, b.session.company.id]) {
          await tx.execute(sql`select set_config('app.company_id', ${companyId}, true)`);
          const ofCustomers = await tx
            .select()
            .from(contacts)
            .where(inArray(contacts.customerId, customerIds));
          const ofSupplier = await tx
            .select()
            .from(contacts)
            .where(eq(contacts.supplierId, vendor.id));
          rows.push(...ofCustomers, ...ofSupplier);
        }
        rows = [...new Map(rows.map((row) => [row.id, row])).values()];
        throw new Rollback();
      });
    } catch (error) {
      caught = error;
    }
    expect(caught).toBeInstanceOf(Rollback);

    const peopleOf = (owner: string) =>
      rows
        .filter((row) => row.customerId === owner || row.supplierId === owner)
        .map((row) => ({
          name: row.name,
          mobile: row.mobile,
          email: row.email,
          isPrimary: row.isPrimary,
          isActive: row.isActive,
        }))
        .sort((x, y) => x.name.localeCompare(y.name));

    // Trimmed, with the party's mobile and email, primary (the customer had none).
    expect(peopleOf(plain.id)).toEqual([
      {
        name: 'Ravi Kumar',
        mobile: '9876543210',
        email: 'ravi@old.in',
        isPrimary: true,
        isActive: true,
      },
    ]);
    const copied = rows.find((row) => row.customerId === plain.id);
    expect(copied).toMatchObject({
      companyId: a.session.company.id,
      supplierId: null,
      leadId: null,
      createdBy: a.session.user.id,
      updatedBy: a.session.user.id,
    });
    // Already had a primary: the copy is not primary.
    expect(peopleOf(hasPrimary.id)).toEqual([
      { name: 'Existing Main', mobile: null, email: null, isPrimary: true, isActive: true },
      { name: 'Second Person', mobile: null, email: null, isPrimary: false, isActive: true },
    ]);
    // An active person of the same name (any case, trimmed): no copy.
    expect(peopleOf(sameName.id).map((p) => p.name)).toEqual(['Same Name']);
    // Blank: nothing.
    expect(peopleOf(blank.id)).toEqual([]);
    // Cut to the contract's 100 characters.
    expect(peopleOf(long.id).map((p) => p.name)).toEqual([longName.slice(0, 100)]);
    // Suppliers: always primary, with the supplier's mobile.
    expect(peopleOf(vendor.id)).toEqual([
      {
        name: 'Supplier Person',
        mobile: '9123456780',
        email: null,
        isPrimary: true,
        isActive: true,
      },
    ]);
    // The other company's customer got its own person, in its own company.
    expect(peopleOf(other.id).map((p) => p.name)).toEqual(['B Person']);
    expect(rows.find((row) => row.customerId === other.id)?.companyId).toBe(b.session.company.id);

    // Rolled back: the old columns are gone again and no copied person stayed.
    const columns = await tdb.db.execute<{ table_name: string }>(sql`
      select table_name from information_schema.columns
      where column_name = 'contact_person' and table_name in ('customers', 'suppliers')
    `);
    expect([...columns]).toEqual([]);
    const left = await tdb.db
      .select({ name: contacts.name })
      .from(contacts)
      .where(inArray(contacts.customerId, customerIds));
    expect(left.map((row) => row.name).sort()).toEqual(['Existing Main', 'Same Name']);
  }, 60_000);
});
