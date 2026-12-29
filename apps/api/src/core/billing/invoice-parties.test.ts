/**
 * The two sides of a subscription GST invoice on the test database: the seller's one row, the
 * customer from saved billing details or else the company settings, never another company's, and
 * the GST inside a stored payment.
 */
import type { FastifyInstance } from 'fastify';
import { eq } from 'drizzle-orm';
import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  companies,
  companyBillingDetails,
  platformBillingSettings,
} from '../../db/schema/index.js';
import {
  acquireTestDatabase,
  DB_HOOK_TIMEOUT_MS,
  testDatabaseUrl,
  type TestDatabase,
} from '../../db/testing/test-database.js';
import {
  saveTestBillingSettings,
  TEST_SELLER,
} from '../../modules/platform/billing-settings/test-support.js';
import { Browser, signUpCompany } from '../auth/test-support.js';
import { signInPlatformUser } from '../platform/test-support.js';
import { buildTestApp } from '../testing.js';
import { loadInvoiceCustomer, loadSellerSettings, storedGstAmount } from './invoice-parties.js';

const details = (companyId: string, name: string) => ({
  companyId,
  name,
  email: 'accounts@example.com',
  gstin: null,
  address: '7 Billing Street',
  city: 'Pune',
  stateCode: '27',
  pincode: '411001',
});

describe.skipIf(testDatabaseUrl() === null)('invoice parties (needs the test database)', () => {
  let tdb: TestDatabase;
  let app: FastifyInstance;
  let withDetails: string;
  let plain: string;

  beforeAll(async () => {
    tdb = await acquireTestDatabase();
    app = await buildTestApp({ env: { RATE_LIMIT_MAX: '100000' }, deps: { db: tdb.handle } });
    await app.ready();
    const create = async (name: string) =>
      (await signUpCompany(new Browser(app), { companyName: name })).session.company.id;
    withDetails = await create('Details Co');
    plain = await create('Plain Co');
    await tdb.db.insert(companyBillingDetails).values(details(withDetails, 'Details Legal LLP'));
  }, DB_HOOK_TIMEOUT_MS);

  afterAll(async () => {
    await app.close();
    await tdb.release();
  });

  describe('positive cases', () => {
    it('the saved billing details are who the invoice is made out to', async () => {
      expect(await loadInvoiceCustomer(tdb.db, withDetails)).toEqual({
        name: 'Details Legal LLP',
        email: 'accounts@example.com',
        gstin: null,
        address: '7 Billing Street',
        city: 'Pune',
        stateCode: '27',
        pincode: '411001',
      });
    });

    it('without saved billing details the company settings are used', async () => {
      await tdb.db.update(companies).set({ stateCode: '24' }).where(eq(companies.id, plain));
      expect(await loadInvoiceCustomer(tdb.db, plain)).toMatchObject({
        name: 'Plain Co',
        stateCode: '24',
      });
    });

    it('the seller is the one saved row', async () => {
      const team = await signInPlatformUser(app);
      await saveTestBillingSettings(tdb.db, team.id);
      expect(await loadSellerSettings(tdb.db)).toMatchObject(TEST_SELLER);
    });
  });

  describe('negative cases', () => {
    it('the seller is null while nothing is saved', async () => {
      await tdb.db.delete(platformBillingSettings);
      expect(await loadSellerSettings(tdb.db)).toBeNull();
    });

    it('an unknown organization is not found', async () => {
      await expect(loadInvoiceCustomer(tdb.db, randomUUID())).rejects.toMatchObject({
        code: 'not_found',
      });
    });

    it("one organization never gets another's billing details", async () => {
      expect((await loadInvoiceCustomer(tdb.db, plain)).name).not.toBe('Details Legal LLP');
    });
  });

  describe('edge cases', () => {
    it('a customer state can be unknown', async () => {
      await tdb.db.update(companies).set({ stateCode: null }).where(eq(companies.id, plain));
      expect((await loadInvoiceCustomer(tdb.db, plain)).stateCode).toBeNull();
    });

    it('the stored GST is the amount minus the taxable value, exact to the paisa', () => {
      expect(storedGstAmount({ amount: '200.00', taxableAmount: '169.49' })).toBe('30.51');
      expect(storedGstAmount({ amount: '0.01', taxableAmount: '0.01' })).toBe('0.00');
      expect(storedGstAmount({ amount: '200.00', taxableAmount: null })).toBeNull();
    });
  });
});
