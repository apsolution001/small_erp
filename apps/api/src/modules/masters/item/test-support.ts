/**
 * Test helpers for the item tests (no test framework imports): a company with two units, items
 * created and edited through the real API, and items saved before the 12% / 28% GST rates ended.
 *
 *   const co = await setUpItemCompany(app, 'Items A');
 *   const bolt = await createItem(co, 'BOLT', { barcode: '890123' });
 *   await patchItem(co, bolt, { barcode: '' });     // every other field as saved
 */
import {
  itemSchema,
  supplierSchema,
  uomSchema,
  warehouseSchema,
  type Item,
  type ItemInput,
  type Supplier,
  type Uom,
  type Warehouse,
} from '@erp/shared';
import type { FastifyInstance } from 'fastify';
import type { Db } from '../../../db/client.js';
import { items } from '../../../db/schema/index.js';
import { expectStatus } from '../../documents/test-support.js';
import { signUpAdmin, type SignedInUser } from '../../settings/users/test-support.js';

export { errorOf, expectStatus, fieldsOf } from '../../documents/test-support.js';

export const ITEMS_URL = '/api/masters/items';
export const UNKNOWN_ID = '00000000-0000-4000-8000-000000000000';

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

export interface ItemCompany {
  admin: SignedInUser;
  companyId: string;
  /** No decimals. */
  nos: Uom;
  /** 3 decimals. */
  kg: Uom;
}

export async function setUpItemCompany(
  app: FastifyInstance,
  companyName: string,
): Promise<ItemCompany> {
  const admin = await signUpAdmin(app, companyName);
  const unit = (code: string, decimals: number) =>
    created(admin, '/api/masters/uoms', { code, name: `${code} unit`, decimals }, (v) =>
      uomSchema.parse(v),
    );
  return {
    admin,
    companyId: admin.session.company.id,
    nos: await unit('NOS', 0),
    kg: await unit('KG', 3),
  };
}

export function addSupplier(co: ItemCompany, code: string): Promise<Supplier> {
  const body = { code, name: `Supplier ${code}`, address: { stateCode: '27' } };
  return created(co.admin, '/api/masters/suppliers', body, (v) => supplierSchema.parse(v));
}

export function addWarehouse(co: ItemCompany, code: string): Promise<Warehouse> {
  const body = { code, name: `Store ${code}` };
  return created(co.admin, '/api/masters/warehouses', body, (v) => warehouseSchema.parse(v));
}

export async function deactivate(
  co: ItemCompany,
  master: 'items' | 'suppliers' | 'uoms' | 'warehouses',
  id: string,
): Promise<void> {
  expectStatus(await co.admin.browser.post(`/api/masters/${master}/${id}/deactivate`), 200);
}

/** `POST /`; the raw response (the test checks its status). An 18% item in NOS by default. */
export function tryCreateItem(co: ItemCompany, code: string, overrides: Partial<ItemInput> = {}) {
  return co.admin.browser.post(ITEMS_URL, {
    code,
    name: `Item ${code}`,
    itemType: 'RM',
    uomId: co.nos.id,
    gstRate: 18,
    ...overrides,
  });
}

export async function createItem(
  co: ItemCompany,
  code: string,
  overrides: Partial<ItemInput> = {},
): Promise<Item> {
  const response = await tryCreateItem(co, code, overrides);
  expectStatus(response, 201);
  return itemSchema.parse(response.json());
}

export async function readItem(co: ItemCompany, id: string): Promise<Item> {
  const response = await co.admin.browser.get(`${ITEMS_URL}/${id}`);
  expectStatus(response, 200);
  return itemSchema.parse(response.json());
}

/** The full body the edit form sends for a saved item. */
function inputOf(item: Item): ItemInput {
  return {
    code: item.code,
    name: item.name,
    itemType: item.itemType,
    isSales: item.isSales,
    isPurchase: item.isPurchase,
    uomId: item.uom.id,
    hsnCode: item.hsnCode ?? '',
    gstRate: item.gstRate,
    salePrice: item.salePrice,
    purchasePrice: item.purchasePrice,
    reorderLevel: item.reorderLevel,
    maxStockLevel: item.maxStockLevel,
    description: item.description ?? '',
    taxType: item.taxType,
    defaultSupplierId: item.defaultSupplier?.id ?? null,
    minOrderQty: item.minOrderQty,
    leadTimeDays: item.leadTimeDays,
    defaultWarehouseId: item.defaultWarehouse?.id ?? null,
    brand: item.brand ?? '',
    partNumber: item.partNumber ?? '',
    size: item.size ?? '',
    materialGrade: item.materialGrade ?? '',
    weightPerUnit: item.weightPerUnit,
    barcode: item.barcode ?? '',
    secondUomId: item.secondUom?.id ?? null,
    secondUomFactor: item.secondUomFactor,
  };
}

/** `PATCH /:id` with the item as saved plus the changes; the raw response. */
export function patchItem(co: Pick<ItemCompany, 'admin'>, item: Item, changes: Partial<ItemInput>) {
  return co.admin.browser.request({
    method: 'PATCH',
    url: `${ITEMS_URL}/${item.id}`,
    payload: { ...inputOf(item), ...changes },
  });
}

export async function editItem(
  co: Pick<ItemCompany, 'admin'>,
  item: Item,
  changes: Partial<ItemInput>,
): Promise<Item> {
  const response = await patchItem(co, item, changes);
  expectStatus(response, 200);
  return itemSchema.parse(response.json());
}

export interface OldRateItem {
  code: string;
  uomId: string;
  gstRate: 12 | 28;
  salePrice?: string;
}

/** An item saved while 12% and 28% were still current; the API no longer creates one. */
export async function insertOldRateItem(
  db: Db,
  admin: SignedInUser,
  { code, uomId, gstRate, salePrice = '0' }: OldRateItem,
): Promise<Item> {
  const userId = admin.session.user.id;
  const [row] = await db
    .insert(items)
    .values({
      companyId: admin.session.company.id,
      code,
      name: `Item ${code}`,
      itemType: 'RM',
      uomId,
      gstRate: String(gstRate),
      salePrice,
      createdBy: userId,
      updatedBy: userId,
    })
    .returning({ id: items.id });
  if (!row) throw new Error('Item not created');
  const response = await admin.browser.get(`${ITEMS_URL}/${row.id}`);
  expectStatus(response, 200);
  return itemSchema.parse(response.json());
}
