/**
 * Master admin billing settings (the seller on subscription GST invoices) on the test database:
 * read, save, replace, audit, validation and the platform-only access.
 */
import { platformBillingSettingsAnswerSchema } from '@erp/shared';
import { eq } from 'drizzle-orm';
import type { FastifyInstance } from 'fastify';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { Browser, signUpCompany } from '../../../core/auth/test-support.js';
import {
  signInPlatformUser,
  type SignedInPlatformUser,
} from '../../../core/platform/test-support.js';
import { buildTestApp } from '../../../core/testing.js';
import { platformAuditLog, platformBillingSettings } from '../../../db/schema/index.js';
import {
  acquireTestDatabase,
  DB_HOOK_TIMEOUT_MS,
  testDatabaseUrl,
  type TestDatabase,
} from '../../../db/testing/test-database.js';
import { TEST_SELLER } from './test-support.js';

const URL = '/api/platform/billing-settings';

describe.skipIf(testDatabaseUrl() === null)(
  'platform billing settings (needs the test database)',
  () => {
    let tdb: TestDatabase;
    let app: FastifyInstance;
    let team: SignedInPlatformUser;

    beforeAll(async () => {
      tdb = await acquireTestDatabase();
      app = await buildTestApp({ env: { RATE_LIMIT_MAX: '100000' }, deps: { db: tdb.handle } });
      await app.ready();
      team = await signInPlatformUser(app);
    }, DB_HOOK_TIMEOUT_MS);

    beforeEach(async () => {
      await tdb.db.delete(platformBillingSettings);
    });

    afterAll(async () => {
      await app.close();
      await tdb.release();
    });

    const save = (body: object) => team.browser.request({ method: 'PUT', url: URL, payload: body });

    async function read() {
      const response = await team.browser.get(URL);
      expect(response.statusCode, response.body).toBe(200);
      return platformBillingSettingsAnswerSchema.parse(response.json());
    }

    const audits = () =>
      tdb.db
        .select()
        .from(platformAuditLog)
        .where(eq(platformAuditLog.action, 'platform.billing_settings.update'));

    const rows = () => tdb.db.select().from(platformBillingSettings);

    describe('positive cases', () => {
      it('saves the seller, reads it back and writes an audit row', async () => {
        expect(await read()).toEqual({ settings: null, razorpayConfigured: false });
        const response = await save(TEST_SELLER);
        expect(response.statusCode, response.body).toBe(200);
        expect((await read()).settings).toMatchObject(TEST_SELLER);
        const written = await audits();
        expect(written).toHaveLength(1);
        expect(written[0]?.platformUserId).toBe(team.id);
        expect(written[0]?.changes).toMatchObject({ legalName: { to: TEST_SELLER.legalName } });
      });

      it('a second save replaces the one row and audits only what changed', async () => {
        await save(TEST_SELLER);
        const before = (await audits()).length;
        const response = await save({ ...TEST_SELLER, city: 'Surat' });
        expect(response.statusCode, response.body).toBe(200);
        expect(await rows()).toHaveLength(1);
        const written = await audits();
        expect(written).toHaveLength(before + 1);
        const change = written.find((row) => JSON.stringify(row.changes).includes('Surat'));
        expect(change?.changes).toEqual({ city: { from: 'Ahmedabad', to: 'Surat' } });
      });
    });

    describe('negative cases', () => {
      it.each([
        ['a GSTIN of another state', { stateCode: '27' }, 'gstin'],
        ['an empty GSTIN', { gstin: '' }, 'gstin'],
        ['a malformed GSTIN', { gstin: '24ABC' }, 'gstin'],
        ['an empty name', { legalName: '  ' }, 'legalName'],
        ['an empty address', { address: '' }, 'address'],
        ['an empty pincode', { pincode: '' }, 'pincode'],
        ['an unknown state', { stateCode: '99' }, 'stateCode'],
        ['a bad email', { email: 'nobody' }, 'email'],
        ['a 5-digit SAC code', { sacCode: '99733' }, 'sacCode'],
      ])('refuses %s and saves nothing', async (_label, override, field) => {
        const response = await save({ ...TEST_SELLER, ...override });
        expect(response.statusCode, response.body).toBe(400);
        expect(response.body).toContain(field);
        expect(await rows()).toEqual([]);
      });

      it('refuses anonymous callers and organization sessions', async () => {
        const browser = new Browser(app);
        await signUpCompany(browser);
        for (const caller of [new Browser(app), browser]) {
          expect((await caller.get(URL)).statusCode).toBe(401);
          const put = await caller.request({ method: 'PUT', url: URL, payload: TEST_SELLER });
          expect(put.statusCode).toBe(401);
        }
        expect(await rows()).toEqual([]);
      });
    });

    describe('edge cases', () => {
      it('trims the values and upper-cases the GSTIN', async () => {
        const response = await save({
          ...TEST_SELLER,
          gstin: ` ${TEST_SELLER.gstin.toLowerCase()} `,
          legalName: '  Spaced Name  ',
        });
        expect(response.statusCode, response.body).toBe(200);
        expect((await read()).settings).toMatchObject({
          gstin: TEST_SELLER.gstin,
          legalName: 'Spaced Name',
        });
      });

      it('two saves at the same moment leave exactly one row', async () => {
        const results = await Promise.all([
          save({ ...TEST_SELLER, city: 'One' }),
          save({ ...TEST_SELLER, city: 'Two' }),
        ]);
        expect(results.map((r) => r.statusCode)).toEqual([200, 200]);
        expect(await rows()).toHaveLength(1);
      });
    });
  },
);
