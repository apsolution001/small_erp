/**
 * Test helpers for the purchase document tests (no test framework imports): a company with a
 * GST state, units, items, suppliers in two states, a warehouse and a payment term, all created
 * through the real master APIs; plus error readers and a stock-on-hand reader.
 *
 *   const co = await setUpPurchaseCompany(app, tdb.db, 'Purchase A');   // company state 27 (MH)
 *   await co.admin.browser.post('/api/purchase/orders', { supplierId: co.supplierMh.id, … });
 */
import {
  DEFAULT_PURCHASE_POSTING,
  itemSchema,
  paymentTermSchema,
  supplierSchema,
  uomSchema,
  warehouseSchema,
  type Item,
  type PurchasePosting,
  type Supplier,
  type Warehouse,
} from '@erp/shared';
import { eq } from 'drizzle-orm';
import type { FastifyInstance } from 'fastify';
import type { Db } from '../../../db/client.js';
import { companies } from '../../../db/schema/index.js';
import { stockOnHand } from '../../../core/stock/stock.service.js';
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

export interface PurchaseCompany {
  admin: SignedInUser;
  companyId: string;
  userId: string;
  /** Supplier in the company's own state (INTRA: CGST + SGST). */
  supplierMh: Supplier;
  /** Supplier in another state (INTER: IGST). */
  supplierGj: Supplier;
  paymentTermId: string;
  /** KG: 3 decimals. */
  steel: Item;
  /** NOS: no decimals. */
  bolt: Item;
  warehouse: Warehouse;
}

/** A new company (GST state `stateCode`, default 27 Maharashtra) with its purchase masters. */
export async function setUpPurchaseCompany(
  app: FastifyInstance,
  db: Db,
  companyName: string,
  stateCode = '27',
): Promise<PurchaseCompany> {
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
  const supplier = (code: string, name: string, state: string) =>
    created(
      admin,
      '/api/masters/suppliers',
      { code, name, address: { stateCode: state }, paymentTermId: term.id },
      (v) => supplierSchema.parse(v),
    );
  const item = (code: string, name: string, uomId: string) =>
    created(admin, '/api/masters/items', { code, name, itemType: 'RM', uomId, gstRate: 18 }, (v) =>
      itemSchema.parse(v),
    );
  return {
    admin,
    companyId,
    userId: admin.session.user.id,
    supplierMh: await supplier('SUP-MH', 'Mumbai Metals', stateCode),
    supplierGj: await supplier('SUP-GJ', 'Gujarat Fasteners', stateCode === '24' ? '27' : '24'),
    paymentTermId: term.id,
    steel: await item('STEEL', 'Steel Rod', kg.id),
    bolt: await item('BOLT', 'Hex Bolt', nos.id),
    warehouse: await created(
      admin,
      '/api/masters/warehouses',
      { code: 'MAIN', name: 'Main Store' },
      (v) => warehouseSchema.parse(v),
    ),
  };
}

/** Another active item / warehouse of the company (for inactive-reference tests). */
export async function addItem(co: PurchaseCompany, code: string, uomOf: Item): Promise<Item> {
  return created(
    co.admin,
    '/api/masters/items',
    { code, name: `Item ${code}`, itemType: 'RM', uomId: uomOf.uom.id, gstRate: 18 },
    (v) => itemSchema.parse(v),
  );
}

export async function addWarehouse(co: PurchaseCompany, code: string): Promise<Warehouse> {
  return created(co.admin, '/api/masters/warehouses', { code, name: `Store ${code}` }, (v) =>
    warehouseSchema.parse(v),
  );
}

/**
 * Saves the company's posting switches through the settings API. A switch that is not named goes
 * back to its default (posting required), so each test states everything it relies on.
 */
export async function setPurchasePosting(
  co: PurchaseCompany,
  change: Partial<PurchasePosting> = {},
): Promise<void> {
  const response = await co.admin.browser.request({
    method: 'PUT',
    url: '/api/settings/company/purchase-posting',
    payload: { ...DEFAULT_PURCHASE_POSTING, ...change },
  });
  expectStatus(response, 200);
}

/** `POST …/:id/deactivate` on a master (`items`, `warehouses`, `suppliers`, `payment-terms`). */
export async function deactivate(co: PurchaseCompany, master: string, id: string): Promise<void> {
  expectStatus(await co.admin.browser.post(`/api/masters/${master}/${id}/deactivate`), 200);
}

/** Stock on hand of an item in a warehouse (`numeric` text, 3 decimals). */
export function onHand(db: Db, co: PurchaseCompany, itemId: string, warehouseId: string) {
  return withTenant(db, co.companyId, (t) => stockOnHand(t, { itemId, warehouseId }));
}
