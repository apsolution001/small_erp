/**
 * Daily Production Entry rules (`daily-production-entry` skill, owner 2026-12-09):
 * - each section takes only items of its type (item type is the fixed backend list): finished goods
 *   = FG, raw material used = RM, scrap generated = SCRAP. The type is read from the item master,
 *   never from the request;
 * - the optional shift, the two warehouses and every line item must be ACTIVE records of the session's company when
 *   newly selected (active-reference rule); a value already saved on a draft may stay while it is
 *   edited. Posting is new stock work, so everything is checked again then;
 * - a quantity may not use more decimals than the item's unit allows (`NOS` → none). "Greater than
 *   0" and "at least one FG and one RM line" are in the shared input schema.
 *
 * Every check reports all bad fields of one pass in ONE `validation_failed`, with request paths
 * (`rmWarehouseId`, `fgLines.0.itemId`, `scrapLines.2.qty`) so the form shows them in place.
 */
import { ITEM_TYPES, PRODUCTION_SECTIONS, type ProductionSection } from '@erp/shared';
import { and, eq, inArray } from 'drizzle-orm';
import { fieldErrors, type FieldIssue } from '../../../core/http/app-error.js';
import { assertActiveReferences } from '../../../core/masters/active-reference.js';
import { assertStockBins, lineBinChecks } from '../../../core/stock/bin-rules.js';
import type { TenantTx } from '../../../core/tenant/with-tenant.js';
import { items, uoms } from '../../../db/schema/index.js';
import { decimalsMessage, usedDecimals } from '../../masters/item/item.service.js';
import { findShiftReference } from '../../masters/shift/shift.repo.js';
import { findWarehouseReference } from '../../masters/warehouse/warehouse.repo.js';
import type { ProductionLineKind, ProductionLineValues } from './daily-production.repo.js';

/** The sections in screen order (FG, RM, SCRAP), each with the item type it takes. */
export const SECTION_ORDER = Object.keys(PRODUCTION_SECTIONS) as ProductionSection[];

export function kindOf(section: ProductionSection): ProductionLineKind {
  return PRODUCTION_SECTIONS[section].itemType;
}

export function sectionOf(kind: ProductionLineKind): ProductionSection {
  const section = SECTION_ORDER.find((key) => kindOf(key) === kind);
  if (section === undefined) throw new Error(`No production section for line kind ${kind}`);
  return section;
}

/** A line as typed in one section: the item and the quantity text (`"12.5"`). */
export interface SectionLine {
  itemId: string;
  /** A bin of the section's warehouse (RM → RM warehouse, FG / scrap → FG warehouse). */
  binId: string | null;
  qty: string;
}

export type ProductionLinesInput = Readonly<Record<ProductionSection, readonly SectionLine[]>>;

export interface ProductionWarehouses {
  rmWarehouseId: string;
  fgWarehouseId: string;
}

export interface ProductionReferences extends ProductionWarehouses {
  shiftId: string | null;
}

/** Every line of the three sections, in screen order, tagged with its kind. */
export function flattenLines(input: ProductionLinesInput): ProductionLineValues[] {
  return SECTION_ORDER.flatMap((section) =>
    input[section].map((line) => ({
      kind: kindOf(section),
      itemId: line.itemId,
      binId: line.binId,
      qty: line.qty,
    })),
  );
}

interface LineItem {
  code: string;
  isActive: boolean;
  itemType: string;
  uomCode: string;
  uomDecimals: number;
}

/** Items of the company by id (whatever their status), with type and unit. */
async function loadLineItems(t: TenantTx, ids: readonly string[]): Promise<Map<string, LineItem>> {
  if (ids.length === 0) return new Map();
  const rows = await t.tx
    .select({
      id: items.id,
      code: items.code,
      isActive: items.isActive,
      itemType: items.itemType,
      uomCode: uoms.code,
      uomDecimals: uoms.decimals,
    })
    .from(items)
    .innerJoin(uoms, and(eq(uoms.id, items.uomId), eq(uoms.companyId, items.companyId)))
    .where(and(eq(items.companyId, t.companyId), inArray(items.id, [...ids])));
  return new Map(rows.map(({ id, ...item }) => [id, item]));
}

/** The optional shift and both warehouses: active records of the company unless already saved. */
export async function assertProductionReferences(
  t: TenantTx,
  input: ProductionReferences,
  saved?: ProductionReferences,
): Promise<void> {
  await assertActiveReferences([
    {
      path: 'shiftId',
      label: 'Shift',
      id: input.shiftId,
      savedId: saved?.shiftId,
      load: (id) => findShiftReference(t, id),
    },
    {
      path: 'rmWarehouseId',
      label: 'Raw material warehouse',
      id: input.rmWarehouseId,
      savedId: saved?.rmWarehouseId,
      load: (id) => findWarehouseReference(t, id),
    },
    {
      path: 'fgWarehouseId',
      label: 'Finished goods warehouse',
      id: input.fgWarehouseId,
      savedId: saved?.fgWarehouseId,
      load: (id) => findWarehouseReference(t, id),
    },
  ]);
}

/**
 * The bin rule per line (Bins): RM lines use bins of the RM warehouse, FG and scrap lines bins of
 * the FG warehouse; required when that warehouse uses bins, empty otherwise. Bins already saved on
 * the draft (`savedBinIds`) stay allowed even if inactive.
 */
export async function assertProductionBins(
  t: TenantTx,
  input: ProductionLinesInput & ProductionWarehouses,
  savedBinIds: Iterable<string | null> = [],
): Promise<void> {
  const saved = [...savedBinIds];
  await assertStockBins(
    t,
    SECTION_ORDER.flatMap((section) =>
      lineBinChecks(
        kindOf(section) === 'RM' ? input.rmWarehouseId : input.fgWarehouseId,
        input[section],
        saved,
        section,
      ),
    ),
  );
}

function typeLabel(itemType: string): string {
  return (ITEM_TYPES as Record<string, string>)[itemType]?.toLowerCase() ?? itemType;
}

/**
 * Checks every line of every section: item of the company and active (unless in `savedItemIds`),
 * then the item's type matches its section and the quantity fits the unit's decimals.
 */
export async function assertProductionLines(
  t: TenantTx,
  input: ProductionLinesInput,
  savedItemIds: ReadonlySet<string> = new Set(),
): Promise<void> {
  const ids = SECTION_ORDER.flatMap((section) => input[section].map((line) => line.itemId));
  const found = await loadLineItems(t, [...new Set(ids)]);

  await assertActiveReferences(
    SECTION_ORDER.flatMap((section) =>
      input[section].map((line, index) => {
        const item = found.get(line.itemId);
        return {
          path: `${section}.${String(index)}.itemId`,
          label: 'Item',
          id: line.itemId,
          savedId: savedItemIds.has(line.itemId) ? line.itemId : undefined,
          load: () =>
            Promise.resolve(item ? { isActive: item.isActive, display: item.code } : null),
        };
      }),
    ),
  );

  const issues: FieldIssue[] = [];
  for (const section of SECTION_ORDER) {
    const expected = kindOf(section);
    input[section].forEach((line, index) => {
      const item = found.get(line.itemId);
      if (!item) throw new Error(`Line item ${line.itemId} vanished after its reference check`);
      const path = `${section}.${String(index)}`;
      if (item.itemType !== expected) {
        issues.push({
          path: `${path}.itemId`,
          code: 'wrong_item_type',
          message: `Choose a ${typeLabel(expected)} item. ${item.code} is ${typeLabel(item.itemType)}.`,
        });
      }
      if (usedDecimals(line.qty) > item.uomDecimals) {
        issues.push({
          path: `${path}.qty`,
          code: 'too_many_decimals',
          message: decimalsMessage(item.uomCode, item.uomDecimals),
        });
      }
    });
  }
  if (issues.length > 0) throw fieldErrors(issues);
}
