/**
 * Test helpers for the Daily Production Entry tests; no test framework imports. Masters and stock
 * are created through the real APIs (`inventoryKit`), entries through the production API.
 *
 *   const kit = await productionKit(admin);
 *   const body = kit.body({ fgLines: [{ itemId: kit.bracket, qty: '10' }],
 *     rmLines: [{ itemId: kit.steel, qty: '4' }] });
 */
import { dailyProductionSchema, shiftSchema, type DailyProduction } from '@erp/shared';
import { expectStatus, inventoryKit, type LineBody } from '../../inventory/test-support.js';
import type { SignedInUser } from '../../settings/users/test-support.js';

export const PRODUCTION_URL = '/api/production/daily-production';

/** A line; without `warehouseId` it takes the entry's default (see `ProductionBodyParts`). */
export interface ProductionLineBody extends LineBody {
  warehouseId?: string;
}

export interface ProductionBodyParts {
  documentDate?: string;
  shiftId?: string;
  /** Default warehouse of the RM lines (Main Store). */
  rmWarehouseId?: string;
  /** Default warehouse of the FG and scrap lines (the Yard). */
  fgWarehouseId?: string;
  notes?: string;
  fgLines?: ProductionLineBody[];
  rmLines?: ProductionLineBody[];
  scrapLines?: ProductionLineBody[];
}

/** One company's masters (FG / RM / SCRAP items, two warehouses) plus entry shortcuts. */
export async function productionKit(admin: SignedInUser) {
  const stock = await inventoryKit(admin);
  const browser = admin.browser;

  /** A request body: RM from Main Store, FG and scrap into the Yard unless overridden. */
  function body(parts: ProductionBodyParts) {
    const inWarehouse = (lines: ProductionLineBody[] | undefined, warehouseId: string) =>
      (lines ?? []).map((line) => ({ warehouseId, ...line }));
    const rmWarehouseId = parts.rmWarehouseId ?? stock.main;
    const fgWarehouseId = parts.fgWarehouseId ?? stock.yard;
    return {
      documentDate: parts.documentDate ?? '2026-12-10',
      shiftId: parts.shiftId ?? null,
      notes: parts.notes ?? '',
      fgLines: inWarehouse(parts.fgLines, fgWarehouseId),
      rmLines: inWarehouse(parts.rmLines, rmWarehouseId),
      scrapLines: inWarehouse(parts.scrapLines, fgWarehouseId),
    };
  }

  /** A new shift's id. */
  async function shift(name: string): Promise<string> {
    const response = await browser.post('/api/masters/shifts', { name });
    expectStatus(response, 201);
    return shiftSchema.parse(response.json()).id;
  }

  /** A DRAFT entry. */
  async function draft(parts: ProductionBodyParts, as: SignedInUser = admin) {
    const response = await as.browser.post(PRODUCTION_URL, body(parts));
    expectStatus(response, 201);
    return dailyProductionSchema.parse(response.json());
  }

  /** A POSTED entry. */
  async function posted(parts: ProductionBodyParts): Promise<DailyProduction> {
    const created = await draft(parts);
    const response = await browser.post(`${PRODUCTION_URL}/${created.id}/post`);
    expectStatus(response, 200);
    return dailyProductionSchema.parse(response.json());
  }

  return { ...stock, body, shift, draft, posted };
}

export type ProductionKit = Awaited<ReturnType<typeof productionKit>>;
