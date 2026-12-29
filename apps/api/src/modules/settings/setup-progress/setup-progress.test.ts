/**
 * Getting started (`GET /api/settings/setup-progress`) on the test database: every step comes from
 * the company's real records; drafts of opening stock, cancelled documents, deactivated masters and
 * another company's data do not count; needs `masters.company.view`.
 */
import { apiErrorBodySchema, openingStockSchema, setupProgressSchema } from '@erp/shared';
import type { FastifyInstance } from 'fastify';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { Browser, signUpCompany } from '../../../core/auth/test-support.js';
import { buildTestApp } from '../../../core/testing.js';
import {
  acquireTestDatabase,
  DB_HOOK_TIMEOUT_MS,
  testDatabaseUrl,
  type TestDatabase,
} from '../../../db/testing/test-database.js';
import { addAccountsCustomer, seedInvoice } from '../../accounts/receivables-test-support.js';
import { inventoryKit, OPENING_STOCK_URL } from '../../inventory/test-support.js';
import { addSupplier, seedPurchaseOrder } from '../../purchase/bill/test-support.js';
import { seedSalesOrder } from '../../sales/sales-invoice/test-support.js';
import { signInWithRole, signUpAdmin, type SignedInUser } from '../users/test-support.js';

const URL = '/api/settings/setup-progress';
const NOTHING = {
  warehouse: false,
  item: false,
  openingStock: false,
  purchase: false,
  sale: false,
  invoice: false,
  team: false,
};

describe.skipIf(testDatabaseUrl() === null)('setup progress (needs the test database)', () => {
  let tdb: TestDatabase;
  let app: FastifyInstance;

  beforeAll(async () => {
    tdb = await acquireTestDatabase();
    app = await buildTestApp({ env: { RATE_LIMIT_MAX: '100000' }, deps: { db: tdb.handle } });
    await app.ready();
  }, DB_HOOK_TIMEOUT_MS);

  afterAll(async () => {
    await app.close();
    await tdb.release();
  });

  async function progress(browser: Browser, query = '') {
    const response = await browser.get(`${URL}${query}`);
    expect(response.statusCode, response.body).toBe(200);
    return setupProgressSchema.parse(response.json());
  }

  /** A company with masters and a customer, ready to seed documents. */
  async function company(name: string) {
    const admin: SignedInUser = await signUpAdmin(app, name);
    const companyId = admin.session.company.id;
    const userId = admin.session.user.id;
    const kit = await inventoryKit(admin);
    const item = await kit.item('Rod');
    const supplierId = await addSupplier(admin, 'SUP-1', '27');
    const customer = await addAccountsCustomer(admin, 'CUS-1');
    const purchase = (status: string) =>
      seedPurchaseOrder(tdb.db, { companyId, userId }, { supplierId, status });
    const sale = (status: string) =>
      seedSalesOrder(tdb.db, { companyId, userId } as Parameters<typeof seedSalesOrder>[1], {
        customerId: customer,
        status,
        lines: [{ itemId: item, qty: '1', rate: '10', gstRate: 18 }],
      });
    const invoice = (status: 'DRAFT' | 'POSTED' | 'CANCELLED') =>
      seedInvoice(
        tdb.db,
        { companyId, userId },
        { customerId: customer, documentDate: '2026-12-01', status },
      );
    return { admin, kit, item, purchase, sale, invoice };
  }

  describe('positive cases', () => {
    it('ticks each step as the records appear', async () => {
      const admin = await signUpAdmin(app, 'Steps Co');
      expect(await progress(admin.browser)).toEqual({ steps: NOTHING, seatsFull: false });
      const kit = await inventoryKit(admin);
      expect((await progress(admin.browser)).steps).toEqual({ ...NOTHING, warehouse: true });
      const item = await kit.item('Rod');
      await kit.openingStock(kit.main, [{ itemId: item, qty: '5' }]);
      expect((await progress(admin.browser)).steps).toEqual({
        ...NOTHING,
        warehouse: true,
        item: true,
        openingStock: true,
      });
    });

    it('ticks purchase, sale and invoice for documents that are not cancelled', async () => {
      const co = await company('Documents Co');
      await co.purchase('DRAFT');
      await co.sale('CONFIRMED');
      expect((await progress(co.admin.browser)).steps).toMatchObject({
        purchase: true,
        sale: true,
        invoice: false,
      });
      await co.invoice('POSTED');
      expect((await progress(co.admin.browser)).steps.invoice).toBe(true);
    });

    it('ticks team once a second active user exists', async () => {
      const admin = await signUpAdmin(app, 'Team Co');
      expect((await progress(admin.browser)).steps.team).toBe(false);
      await signInWithRole(app, admin, 'Staff');
      expect((await progress(admin.browser)).steps.team).toBe(true);
    });
  });

  describe('negative cases', () => {
    it('cancelled documents do not count', async () => {
      const co = await company('Cancelled Co');
      await co.purchase('CANCELLED');
      await co.sale('CANCELLED');
      await co.invoice('CANCELLED');
      expect((await progress(co.admin.browser)).steps).toMatchObject({
        purchase: false,
        sale: false,
        invoice: false,
      });
    });

    it("another company's records never tick a step, whatever the query says", async () => {
      const full = await company('Full Co');
      await full.purchase('DRAFT');
      await full.sale('CONFIRMED');
      await full.invoice('POSTED');
      const browser = new Browser(app);
      await signUpCompany(browser, { companyName: 'Empty Co' });
      const seen = await progress(browser, `?companyId=${full.admin.session.company.id}`);
      expect(seen.steps).toEqual(NOTHING);
    });

    it('403 without masters.company.view and 401 without a session', async () => {
      const admin = await signUpAdmin(app, 'Permission Co');
      const role = await admin.browser.post('/api/settings/roles', {
        name: 'Units only',
        permissions: ['masters.uom.view'],
      });
      expect(role.statusCode, role.body).toBe(201);
      const limited = await signInWithRole(app, admin, 'Units only');
      const refused = await limited.browser.get(URL);
      expect(refused.statusCode).toBe(403);
      expect(apiErrorBodySchema.parse(refused.json()).error.code).toBe('forbidden');
      expect((await app.inject({ method: 'GET', url: URL })).statusCode).toBe(401);
    });
  });

  describe('edge cases', () => {
    it('a draft opening stock is not stock yet', async () => {
      const co = await company('Draft Stock Co');
      const response = await co.admin.browser.post(OPENING_STOCK_URL, {
        documentDate: '2026-11-02',
        warehouseId: co.kit.main,
        lines: [{ itemId: co.item, qty: '5' }],
      });
      expect(response.statusCode, response.body).toBe(201);
      openingStockSchema.parse(response.json());
      expect((await progress(co.admin.browser)).steps.openingStock).toBe(false);
    });

    it('deactivated warehouses and items do not count', async () => {
      const admin = await signUpAdmin(app, 'Inactive Co');
      const kit = await inventoryKit(admin);
      await kit.item('Old Rod', { active: false });
      for (const id of [kit.main, kit.yard]) {
        const response = await admin.browser.post(`/api/masters/warehouses/${id}/deactivate`);
        expect(response.statusCode, response.body).toBe(200);
      }
      expect((await progress(admin.browser)).steps).toEqual(NOTHING);
    });

    it('a trial with its one user says the seats are full', async () => {
      const browser = new Browser(app);
      await signUpCompany(browser);
      expect(await progress(browser)).toEqual({ steps: NOTHING, seatsFull: true });
    });
  });
});
