/**
 * Test helpers for the inventory tests (opening stock, adjustments and the stock reports); no test
 * framework imports. Masters are created through the real master APIs, stock through the real
 * inventory documents, so every report test reads data written exactly as users write it.
 *
 *   const kit = await inventoryKit(admin);
 *   const rod = await kit.item('Steel Rod', { uom: 'KG', reorderLevel: '10' });
 *   await kit.openingStock(kit.main, [{ itemId: rod, qty: '25' }], '2026-11-02');
 */
import {
  apiErrorBodySchema,
  itemSchema,
  openingStockSchema,
  stockAdjustmentSchema,
  uomSchema,
  warehouseSchema,
  type ItemType,
  type OpeningStock,
  type StockAdjustment,
} from '@erp/shared';
import type { LightMyRequestResponse } from 'fastify';
import type { SignedInUser } from '../settings/users/test-support.js';

export const OPENING_STOCK_URL = '/api/inventory/opening-stock';
export const ADJUSTMENT_URL = '/api/inventory/adjustments';

export function errorOf(response: LightMyRequestResponse) {
  return apiErrorBodySchema.parse(response.json()).error;
}

export function fieldsOf(response: LightMyRequestResponse) {
  return errorOf(response).details?.fields as { path: string; code?: string; message: string }[];
}

export function expectStatus(response: LightMyRequestResponse, status: number): void {
  if (response.statusCode !== status) {
    throw new Error(
      `Expected ${String(status)}, got ${String(response.statusCode)} ${response.body}`,
    );
  }
}

/** A custom role with exactly these permissions. */
export async function addRole(
  admin: SignedInUser,
  name: string,
  permissions: string[],
): Promise<void> {
  expectStatus(await admin.browser.post('/api/settings/roles', { name, permissions }), 201);
}

let codeNo = 0;
function nextCode(prefix: string): string {
  codeNo += 1;
  return `${prefix}-${String(codeNo).padStart(4, '0')}`;
}

export interface LineBody {
  itemId: string;
  qty: string;
}

export interface AdjustmentLineBody extends LineBody {
  direction: 'IN' | 'OUT';
}

export type AdjustmentReasonKey = 'DAMAGE' | 'COUNT_DIFFERENCE' | 'EXPIRED' | 'OTHER';

/** One company's masters plus shortcuts that create (and optionally post) documents. */
export async function inventoryKit(admin: SignedInUser) {
  const browser = admin.browser;

  async function created<T>(url: string, body: object, parse: (json: unknown) => T): Promise<T> {
    const response = await browser.post(url, body);
    expectStatus(response, 201);
    return parse(response.json());
  }

  const kg = await created(
    '/api/masters/uoms',
    { code: nextCode('K').replace('-', ''), name: 'Kilogram', decimals: 3 },
    (json) => uomSchema.parse(json),
  );
  const nos = await created(
    '/api/masters/uoms',
    { code: nextCode('N').replace('-', ''), name: 'Numbers', decimals: 0 },
    (json) => uomSchema.parse(json),
  );

  async function warehouse(name: string, active = true): Promise<string> {
    const row = await created('/api/masters/warehouses', { code: nextCode('WH'), name }, (json) =>
      warehouseSchema.parse(json),
    );
    if (!active) {
      expectStatus(await browser.post(`/api/masters/warehouses/${row.id}/deactivate`), 200);
    }
    return row.id;
  }

  async function item(
    name: string,
    options: {
      uom?: 'KG' | 'NOS';
      reorderLevel?: string;
      minOrderQty?: string;
      defaultSupplierId?: string;
      brand?: string;
      itemType?: ItemType;
      active?: boolean;
    } = {},
  ): Promise<string> {
    const row = await created(
      '/api/masters/items',
      {
        code: nextCode('ITEM'),
        name,
        itemType: options.itemType ?? 'RM',
        uomId: options.uom === 'NOS' ? nos.id : kg.id,
        gstRate: 18,
        reorderLevel: options.reorderLevel ?? '0',
        minOrderQty: options.minOrderQty ?? '0',
        defaultSupplierId: options.defaultSupplierId ?? null,
        brand: options.brand ?? '',
      },
      (json) => itemSchema.parse(json),
    );
    if (options.active === false) {
      expectStatus(await browser.post(`/api/masters/items/${row.id}/deactivate`), 200);
    }
    return row.id;
  }

  const main = await warehouse('Main Store');
  const yard = await warehouse('Yard');

  async function postDocument<T>(url: string, parse: (json: unknown) => T): Promise<T> {
    const response = await browser.post(`${url}/post`);
    expectStatus(response, 200);
    return parse(response.json());
  }

  /** A POSTED opening stock. */
  async function openingStock(
    warehouseId: string,
    lines: LineBody[],
    documentDate = '2026-11-02',
  ): Promise<OpeningStock> {
    const draft = await created(OPENING_STOCK_URL, { documentDate, warehouseId, lines }, (json) =>
      openingStockSchema.parse(json),
    );
    return postDocument(`${OPENING_STOCK_URL}/${draft.id}`, (json) =>
      openingStockSchema.parse(json),
    );
  }

  /** A POSTED stock adjustment. */
  async function adjustment(
    warehouseId: string,
    lines: AdjustmentLineBody[],
    documentDate = '2026-11-20',
    reason: AdjustmentReasonKey = 'COUNT_DIFFERENCE',
  ): Promise<StockAdjustment> {
    const draft = await created(
      ADJUSTMENT_URL,
      { documentDate, warehouseId, reason, lines },
      (json) => stockAdjustmentSchema.parse(json),
    );
    return postDocument(`${ADJUSTMENT_URL}/${draft.id}`, (json) =>
      stockAdjustmentSchema.parse(json),
    );
  }

  return { kg, nos, main, yard, warehouse, item, openingStock, adjustment };
}

export type InventoryKit = Awaited<ReturnType<typeof inventoryKit>>;
