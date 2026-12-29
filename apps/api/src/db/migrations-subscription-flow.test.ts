/**
 * The subscription flow tables (migrations 0068 / 0069) on the test database: what the tenant role
 * may do with them, that an organization reads only its own rows, and the constraints that keep a
 * payment's GST and gateway facts consistent.
 */
import { sql } from 'drizzle-orm';
import type { FastifyInstance } from 'fastify';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { Browser, signUpCompany } from '../core/auth/test-support.js';
import { signInPlatformUser } from '../core/platform/test-support.js';
import { buildTestApp } from '../core/testing.js';
import { withTenant } from '../core/tenant/with-tenant.js';
import { companyBillingDetails, gatewaySubscriptions } from './schema/index.js';
import {
  acquireTestDatabase,
  DB_HOOK_TIMEOUT_MS,
  testDatabaseUrl,
  type TestDatabase,
} from './testing/test-database.js';

const PLATFORM_ONLY = [
  'signup_requests',
  'platform_billing_settings',
  'gateway_plans',
  'gateway_events',
  'billing_emails',
];
const READ_OWN = ['company_billing_details', 'gateway_subscriptions'];
const WRITES = ['INSERT', 'UPDATE', 'DELETE', 'TRUNCATE'];

describe.skipIf(testDatabaseUrl() === null)('subscription flow tables', () => {
  let tdb: TestDatabase;
  let app: FastifyInstance;
  let a: string;
  let b: string;
  let teamId: string;

  beforeAll(async () => {
    tdb = await acquireTestDatabase();
    app = await buildTestApp({ env: { RATE_LIMIT_MAX: '100000' }, deps: { db: tdb.handle } });
    await app.ready();
    teamId = (await signInPlatformUser(app)).id;
    a = (await signUpCompany(new Browser(app))).session.company.id;
    b = (await signUpCompany(new Browser(app))).session.company.id;
    for (const companyId of [a, b]) {
      await tdb.db.insert(companyBillingDetails).values({
        companyId,
        name: companyId,
        email: 'a@example.com',
        address: '1 Road',
        city: 'Pune',
        stateCode: '27',
        pincode: '411001',
      });
      await tdb.db.insert(gatewaySubscriptions).values({
        companyId,
        gatewaySubscriptionId: `sub_${companyId}`,
        interval: 'MONTHLY',
        seats: 1,
        totalAmount: '236.00',
      });
    }
  }, DB_HOOK_TIMEOUT_MS);

  afterAll(async () => {
    await app.close();
    await tdb.release();
  });

  async function allowed(table: string, privilege: string): Promise<boolean> {
    const rows = await tdb.db.execute<{ ok: boolean }>(
      sql`select has_table_privilege('small_erp_app', ${`public.${table}`}, ${privilege}) as ok`,
    );
    return rows[0]?.ok ?? false;
  }

  /** An insert into `subscription_payments` with the given extra columns. */
  function insertPaymentRow(n: number, columns: Record<string, string>) {
    const values = {
      company_id: a,
      number: `SUB-0327-${String(n).padStart(4, '0')}`,
      kind: 'SUBSCRIPTION',
      seats: '1',
      period_from: '2027-03-10',
      period_to: '2027-04-09',
      amount: '236.00',
      received_on: '2027-03-10',
      mode: 'UPI',
      created_by: teamId,
      ...columns,
    };
    return tdb.db.execute(
      sql`insert into subscription_payments (${sql.join(
        Object.keys(values).map((name) => sql.identifier(name)),
        sql`, `,
      )}) values (${sql.join(
        Object.values(values).map((value) => sql`${value}`),
        sql`, `,
      )})`,
    );
  }

  const gst = (taxable: string) => ({
    gst_rate: '18',
    taxable_amount: taxable,
    cgst_amount: '18.00',
    sgst_amount: '18.00',
    igst_amount: '0',
    invoice_parties: '{}',
  });

  describe('positive cases', () => {
    it.each(READ_OWN)('the tenant role may read %s', async (table) => {
      expect(await allowed(table, 'SELECT')).toBe(true);
    });

    it.each(READ_OWN)('an organization reads only its own rows of %s', async (table) => {
      for (const companyId of [a, b]) {
        const rows = await withTenant(tdb.db, companyId, (t) =>
          t.tx.execute<{ company_id: string }>(
            sql`select company_id from ${sql.identifier(table)}`,
          ),
        );
        expect(rows.map((row) => row.company_id)).toEqual([companyId]);
      }
    });

    it('accepts a payment with a GST split that adds up to the amount', async () => {
      await expect(insertPaymentRow(1, gst('200.00'))).resolves.toBeDefined();
    });
  });

  describe('negative cases', () => {
    it.each(PLATFORM_ONLY)('the tenant role has no rights at all on %s', async (table) => {
      for (const privilege of ['SELECT', ...WRITES]) {
        expect(await allowed(table, privilege), privilege).toBe(false);
      }
    });

    it.each(READ_OWN)('the tenant role can never write %s', async (table) => {
      for (const privilege of WRITES) {
        expect(await allowed(table, privilege), privilege).toBe(false);
      }
      await expect(
        withTenant(tdb.db, a, (t) => t.tx.execute(sql`delete from ${sql.identifier(table)}`)),
      ).rejects.toThrow();
    });

    it.each(PLATFORM_ONLY)('a tenant transaction cannot read %s', async (table) => {
      await expect(
        withTenant(tdb.db, a, (t) => t.tx.execute(sql`select 1 from ${sql.identifier(table)}`)),
      ).rejects.toThrow();
    });

    it('refuses a GST split that does not add up, or only half of one', async () => {
      await expect(insertPaymentRow(2, gst('199.99'))).rejects.toThrow();
      await expect(insertPaymentRow(3, { gst_rate: '18' })).rejects.toThrow();
    });

    it('refuses a Razorpay payment without its id, and an id on a typed one', async () => {
      await expect(insertPaymentRow(4, { source: 'RAZORPAY' })).rejects.toThrow();
      await expect(insertPaymentRow(5, { gateway_payment_id: 'pay_x' })).rejects.toThrow();
    });
  });

  describe('edge cases', () => {
    it('a payment from before GST (no GST columns) is still accepted', async () => {
      await expect(insertPaymentRow(6, {})).resolves.toBeDefined();
    });

    it('one Razorpay charge id can be stored only once', async () => {
      const charge = { source: 'RAZORPAY', gateway_payment_id: 'pay_once' };
      await insertPaymentRow(7, charge);
      await expect(insertPaymentRow(8, charge)).rejects.toThrow();
    });
  });
});
