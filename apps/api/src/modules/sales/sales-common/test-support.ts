/**
 * Test helpers for every sales document test (no test framework imports): a company with a GST
 * state, units, FG items with a sale price, customers billed in two states, a warehouse and a
 * payment term, all created through the real master APIs; plus stock seeding and readers.
 *
 *   const co = await setUpSalesCompany(app, tdb.db, 'Sales A');   // company state 27 (MH)
 *   await seedStock(tdb.db, co, co.steel.id, co.warehouse.id, '100');
 *   await co.admin.browser.post('/api/sales/quotations', { customerId: co.customerMh.id, … });
 */
import { randomUUID } from 'node:crypto';
import {
  customerSchema,
  DEFAULT_SALES_POSTING,
  itemSchema,
  paymentTermSchema,
  uomSchema,
  warehouseSchema,
  type Customer,
  type Item,
  type SalesPosting,
  type Warehouse,
} from '@erp/shared';
import { eq } from 'drizzle-orm';
import type { FastifyInstance } from 'fastify';
import type { Db } from '../../../db/client.js';
import { companies } from '../../../db/schema/index.js';
import { postStock, stockOnHand } from '../../../core/stock/stock.service.js';
import { withTenant } from '../../../core/tenant/with-tenant.js';
import { expectStatus } from '../../documents/test-support.js';
import { signUpAdmin, type SignedInUser } from '../../settings/users/test-support.js';

export { errorOf, expectStatus, fieldsOf } from '../../documents/test-support.js';

async function created<T>(
  admin: SignedInUser,
  url: string,
  body: object,
  parse: (value: unknown) => T,
): Promise<T> {
  const response = await admin.browser.post(url, body);
  expectStatus(response, 201);
  return parse(response.json());
}

export interface SalesCompany {
  admin: SignedInUser;
  companyId: string;
  userId: string;
  /** Customer billed in the company's own state (INTRA: CGST + SGST). */
  customerMh: Customer;
  /** Customer billed in another state (INTER: IGST). */
  customerGj: Customer;
  /** Net 30 (30 days); the default term of both customers. */
  paymentTermId: string;
  /** KG: 3 decimals; FG, GST 18 %, sale price 150.00. */
  steel: Item;
  /** NOS: no decimals; FG, GST 12 %, sale price 12.50. */
  bolt: Item;
  warehouse: Warehouse;
}

/** A new company (GST state `stateCode`, default 27 Maharashtra) with its sales masters. */
export async function setUpSalesCompany(
  app: FastifyInstance,
  db: Db,
  companyName: string,
  stateCode = '27',
): Promise<SalesCompany> {
  const admin = await signUpAdmin(app, companyName);
  const companyId = admin.session.company.id;
  await db.update(companies).set({ stateCode }).where(eq(companies.id, companyId));

  const kg = await created(
    admin,
    '/api/masters/uoms',
    { code: 'KG', name: 'Kilogram', decimals: 3 },
    (v) => uomSchema.parse(v),
  );
  const nos = await created(
    admin,
    '/api/masters/uoms',
    { code: 'NOS', name: 'Numbers', decimals: 0 },
    (v) => uomSchema.parse(v),
  );
  const term = await created(
    admin,
    '/api/masters/payment-terms',
    { name: 'Net 30', days: 30 },
    (v) => paymentTermSchema.parse(v),
  );
  const customer = (code: string, name: string, state: string) =>
    created(
      admin,
      '/api/masters/customers',
      { code, name, billing: { stateCode: state }, paymentTermId: term.id },
      (v) => customerSchema.parse(v),
    );
  const item = (code: string, name: string, uomId: string, gstRate: number, salePrice: string) =>
    created(
      admin,
      '/api/masters/items',
      { code, name, itemType: 'FG', uomId, gstRate, salePrice },
      (v) => itemSchema.parse(v),
    );
  return {
    admin,
    companyId,
    userId: admin.session.user.id,
    customerMh: await customer('CUS-MH', 'Pune Engineering', stateCode),
    customerGj: await customer('CUS-GJ', 'Surat Traders', stateCode === '24' ? '27' : '24'),
    paymentTermId: term.id,
    steel: await item('STEEL', 'Steel Rod', kg.id, 18, '150'),
    bolt: await item('BOLT', 'Hex Bolt', nos.id, 12, '12.5'),
    warehouse: await created(
      admin,
      '/api/masters/warehouses',
      { code: 'MAIN', name: 'Main Store' },
      (v) => warehouseSchema.parse(v),
    ),
  };
}

/**
 * Saves the company's posting switches through the settings API. A switch that is not named goes
 * back to its default (posting required), so each test states everything it relies on.
 */
export async function setSalesPosting(
  co: SalesCompany,
  change: Partial<SalesPosting> = {},
): Promise<void> {
  const response = await co.admin.browser.request({
    method: 'PUT',
    url: '/api/settings/company/sales-posting',
    payload: { ...DEFAULT_SALES_POSTING, ...change },
  });
  expectStatus(response, 200);
}

/** Another active FG item of the company, in the unit of `uomOf` (inactive-reference tests). */
export async function addSalesItem(co: SalesCompany, code: string, uomOf: Item): Promise<Item> {
  return created(
    co.admin,
    '/api/masters/items',
    { code, name: `Item ${code}`, itemType: 'FG', uomId: uomOf.uom.id, gstRate: 18 },
    (v) => itemSchema.parse(v),
  );
}

export async function addSalesWarehouse(co: SalesCompany, code: string): Promise<Warehouse> {
  return created(co.admin, '/api/masters/warehouses', { code, name: `Store ${code}` }, (v) =>
    warehouseSchema.parse(v),
  );
}

/** Another customer of the company, billed in `stateCode`, without a payment term. */
export async function addCustomer(
  co: SalesCompany,
  code: string,
  stateCode: string,
): Promise<Customer> {
  return created(
    co.admin,
    '/api/masters/customers',
    { code, name: `Customer ${code}`, billing: { stateCode } },
    (v) => customerSchema.parse(v),
  );
}

/** `POST …/:id/deactivate` on a master (`items`, `warehouses`, `customers`, `payment-terms`). */
export async function deactivateMaster(
  co: SalesCompany,
  master: string,
  id: string,
): Promise<void> {
  expectStatus(await co.admin.browser.post(`/api/masters/${master}/${id}/deactivate`), 200);
}

/**
 * Puts `qty` of an item into a warehouse through the stock engine (a stock adjustment IN with no
 * document behind it), so a delivery challan has stock to take out.
 */
export async function seedStock(
  db: Db,
  co: SalesCompany,
  itemId: string,
  warehouseId: string,
  qty: string,
  postingDate = '2026-12-01',
): Promise<void> {
  await withTenant(db, co.companyId, (t) =>
    postStock(t, {
      documentType: 'stockAdjustment',
      documentId: randomUUID(),
      postingDate,
      userId: co.userId,
      lines: [{ itemId, warehouseId, qty, direction: 'IN' }],
    }),
  );
}

/** Stock on hand of an item in a warehouse (`numeric` text, 3 decimals). */
export function onHand(db: Db, co: SalesCompany, itemId: string, warehouseId: string) {
  return withTenant(db, co.companyId, (t) => stockOnHand(t, { itemId, warehouseId }));
}
