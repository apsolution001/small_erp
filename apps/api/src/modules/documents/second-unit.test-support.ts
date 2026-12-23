/**
 * Test helpers for documents entered in an item's second unit (no test framework imports): a unit,
 * an item counted in NOS and bought or sold in boxes of 12, and every purchase and sales document
 * through its real API.
 *
 *   const box = await addUnit(co, 'BOX', 0);
 *   const clip = await addBoxedItem(co, 'CLIP', box);                 // 1 BOX = 12 NOS
 *   const po = await create(co, PURCHASE_ORDER, { …, lines: [priced(clip, '2', '120', box)] });
 *   expect(first(po.lines)).toMatchObject({ qty: '24.000', enteredQty: '2.000', ...unitOf(box, '12.000') });
 */
import {
  deliveryChallanSchema,
  goodsReceiptSchema,
  itemSchema,
  purchaseBillSchema,
  purchaseOrderSchema,
  purchaseReturnSchema,
  quotationSchema,
  salesInvoiceSchema,
  salesOrderSchema,
  salesReturnSchema,
  uomSchema,
  type Item,
  type Uom,
} from '@erp/shared';
import { asc, eq } from 'drizzle-orm';
import type { Db } from '../../db/client.js';
import { stockLedger } from '../../db/schema/index.js';
import { editItem } from '../masters/item/test-support.js';
import type { SignedInUser } from '../settings/users/test-support.js';
import { expectStatus } from './test-support.js';

/** What both `PurchaseCompany` and `SalesCompany` have. */
export interface UnitCompany {
  admin: SignedInUser;
  companyId: string;
  /** NOS: no decimals. */
  bolt: Item;
}

type UnitRef = Pick<Uom, 'id' | 'code' | 'decimals'>;

// ---------- masters ----------

export async function addUnit(
  co: Pick<UnitCompany, 'admin'>,
  code: string,
  decimals: number,
): Promise<Uom> {
  const body = { code, name: `${code} unit`, decimals };
  const response = await co.admin.browser.post('/api/masters/uoms', body);
  expectStatus(response, 201);
  return uomSchema.parse(response.json());
}

/** An active item in NOS (sale price 10.00 per piece) whose second unit holds `factor` pieces. */
export async function addBoxedItem(
  co: UnitCompany,
  code: string,
  second: UnitRef,
  factor = '12',
): Promise<Item> {
  const response = await co.admin.browser.post('/api/masters/items', {
    code,
    name: `Item ${code}`,
    itemType: co.bolt.itemType,
    uomId: co.bolt.uom.id,
    gstRate: 18,
    salePrice: '10',
    secondUomId: second.id,
    secondUomFactor: factor,
  });
  expectStatus(response, 201);
  return itemSchema.parse(response.json());
}

/** Changes how many pieces the item's second unit holds. */
export const setFactor = (co: UnitCompany, item: Item, factor: string) =>
  editItem(co, item, { secondUomFactor: factor });

export const removeSecondUnit = (co: UnitCompany, item: Item) =>
  editItem(co, item, { secondUomId: null, secondUomFactor: null });

// ---------- request lines and expected units ----------

/** A priced request line; without `unit` it has no `uomId` at all, like an older client's. */
export function priced(item: Item, qty: string, rate: string, unit?: UnitRef) {
  return { ...quantity(item, qty, unit), rate, discountPct: '0', gstRate: 18 };
}

/** A quantity-only request line. */
export function quantity(item: Item, qty: string, unit?: UnitRef) {
  return { itemId: item.id, qty, ...(unit ? { uomId: unit.id } : {}) };
}

/** The unit part of an answered line. */
export function unitOf(unit: UnitRef, uomFactor: string) {
  return { enteredUom: { id: unit.id, code: unit.code, decimals: unit.decimals }, uomFactor };
}

/** The first line of a document; throws when it has none. */
export function first<T>(lines: readonly T[]): T {
  const [line] = lines;
  if (line === undefined) throw new Error('The document has no line');
  return line;
}

// ---------- documents ----------

export interface DocumentApi<T> {
  url: string;
  schema: { parse: (value: unknown) => T };
}

function api<T>(url: string, schema: DocumentApi<T>['schema']): DocumentApi<T> {
  return { url, schema };
}

export const PURCHASE_ORDER = api('/api/purchase/orders', purchaseOrderSchema);
export const GOODS_RECEIPT = api('/api/purchase/receipts', goodsReceiptSchema);
export const PURCHASE_BILL = api('/api/purchase/bills', purchaseBillSchema);
export const PURCHASE_RETURN = api('/api/purchase/returns', purchaseReturnSchema);
export const QUOTATION = api('/api/sales/quotations', quotationSchema);
export const SALES_ORDER = api('/api/sales/orders', salesOrderSchema);
export const DELIVERY_CHALLAN = api('/api/sales/delivery-challans', deliveryChallanSchema);
export const SALES_INVOICE = api('/api/sales/invoices', salesInvoiceSchema);
export const SALES_RETURN = api('/api/sales/returns', salesReturnSchema);

type Actor = Pick<UnitCompany, 'admin'>;

/** `POST /`; the raw response (the test checks its status). */
export const tryCreate = (co: Actor, doc: DocumentApi<unknown>, body: object) =>
  co.admin.browser.post(doc.url, body);

export async function create<T>(co: Actor, doc: DocumentApi<T>, body: object): Promise<T> {
  const response = await tryCreate(co, doc, body);
  expectStatus(response, 201);
  return doc.schema.parse(response.json());
}

/** `PATCH /:id` with the full body; the raw response. */
export const tryEdit = (co: Actor, doc: DocumentApi<unknown>, id: string, body: object) =>
  co.admin.browser.request({ method: 'PATCH', url: `${doc.url}/${id}`, payload: body });

export async function edit<T>(
  co: Actor,
  doc: DocumentApi<T>,
  id: string,
  body: object,
): Promise<T> {
  const response = await tryEdit(co, doc, id, body);
  expectStatus(response, 200);
  return doc.schema.parse(response.json());
}

export async function read<T>(co: Actor, doc: DocumentApi<T>, id: string): Promise<T> {
  const response = await co.admin.browser.get(`${doc.url}/${id}`);
  expectStatus(response, 200);
  return doc.schema.parse(response.json());
}

/** `POST /:id/post` or `/cancel`; the raw response. */
export const tryAct = (
  co: Actor,
  doc: DocumentApi<unknown>,
  id: string,
  action: 'post' | 'cancel',
) => co.admin.browser.post(`${doc.url}/${id}/${action}`);

export async function act<T>(
  co: Actor,
  doc: DocumentApi<T>,
  id: string,
  action: 'post' | 'cancel',
): Promise<T> {
  const response = await tryAct(co, doc, id, action);
  expectStatus(response, 200);
  return doc.schema.parse(response.json());
}

/** Created and posted. */
export async function posted<T extends { id: string }>(
  co: Actor,
  doc: DocumentApi<T>,
  body: object,
): Promise<T> {
  return act(co, doc, (await create(co, doc, body)).id, 'post');
}

/** `GET <url>` parsed with `schema` (pending, returnable and billable answers). */
export async function fetched<T>(
  co: Actor,
  url: string,
  schema: DocumentApi<T>['schema'],
): Promise<T> {
  const response = await co.admin.browser.get(url);
  expectStatus(response, 200);
  return schema.parse(response.json());
}

/** A document's stock ledger rows, oldest first (a cancel adds the reversal after them). */
export function ledgerOf(db: Db, documentId: string) {
  return db
    .select({ itemId: stockLedger.itemId, qtyIn: stockLedger.qtyIn, qtyOut: stockLedger.qtyOut })
    .from(stockLedger)
    .where(eq(stockLedger.documentId, documentId))
    .orderBy(asc(stockLedger.createdAt), asc(stockLedger.qtyOut));
}
