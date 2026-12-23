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

export interface ProductionBodyParts {
  documentDate?: string;
  shiftId?: string;
  rmWarehouseId?: string;
  fgWarehouseId?: string;
  notes?: string;
  fgLines?: LineBody[];
  rmLines?: LineBody[];
  scrapLines?: LineBody[];
}

/** One company's masters (FG / RM / SCRAP items, two warehouses) plus entry shortcuts. */
export async function productionKit(admin: SignedInUser) {
  const stock = await inventoryKit(admin);
  const browser = admin.browser;

  /** A request body: RM from Main Store, FG and scrap into the Yard unless overridden. */
  function body(parts: ProductionBodyParts) {
    return {
      documentDate: parts.documentDate ?? '2026-12-10',
      shiftId: parts.shiftId ?? null,
      rmWarehouseId: parts.rmWarehouseId ?? stock.main,
      fgWarehouseId: parts.fgWarehouseId ?? stock.yard,
      notes: parts.notes ?? '',
      fgLines: parts.fgLines ?? [],
      rmLines: parts.rmLines ?? [],
      scrapLines: parts.scrapLines ?? [],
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
