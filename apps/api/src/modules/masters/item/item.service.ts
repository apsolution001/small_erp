/**
 * Item business rules (copied from the UOM reference service):
 * - every call runs in ONE tenant transaction (`withTenant`) with its audit row;
 * - a duplicate code (any case) is a field error on `code`, a duplicate barcode one on `barcode`;
 * - the unit, the second unit, the default supplier and the default warehouse must be ACTIVE
 *   records of the same company when newly chosen (on create, and on update only when they change);
 *   a saved one that was deactivated later may stay;
 * - the second unit and its factor go together and it is not the main unit (`itemInputSchema`); the
 *   factor has no more decimals than the main unit allows. Changing them never touches saved
 *   document lines, which keep their own unit and factor (`documents/line-units.ts`);
 * - the main unit is fixed once the item is on a document line, a production template or a stock
 *   row: those quantities are in that unit and would silently change meaning;
 * - an item with stock on hand can't be deactivated (the stock would be stuck). The item row is
 *   locked `FOR UPDATE` and postings share-lock their items, so no stock can arrive in between;
 * - the reorder level, the maximum stock level and the minimum order quantity may not have more
 *   decimals than the chosen unit allows (`NOS` → none);
 * - the maximum stock level may not be lower than the reorder level when both are set (above 0);
 * - a new item, or a changed rate, takes one of `CURRENT_GST_RATES`; an item saved with 12% or 28%
 *   may keep it. Only a TAXABLE item has a rate above 0;
 * - codes are auto-suggested (`ITEM-0001` …) and editable;
 * - another company's id is simply "not found" (404).
 *
 * Decimal amounts are compared and audited in one canonical text form (`toScale`), so "100" and
 * the stored "100.00" are the same value and an unchanged price never shows up as a change.
 */
import {
  CURRENT_GST_RATES,
  ITEM_TAX_TYPES,
  ITEM_TYPES,
  itemTaxTypeSchema,
  itemTypeSchema,
  type Item,
  type OptionsResponse,
} from '@erp/shared';
import { changedFields, createdFields, writeAudit } from '../../../core/audit/audit.js';
import { AppError, fieldErrors, type FieldIssue } from '../../../core/http/app-error.js';
import type { ListPage } from '../../../core/list/list-page.js';
import { assertActiveReferences } from '../../../core/masters/active-reference.js';
import { CODE_PREFIXES, nextCode } from '../../../core/masters/next-code.js';
import { numericToMilli } from '../../../core/stock/quantity.js';
import type { ServiceContext } from '../../../core/tenant/request-scope.js';
import { withTenant, type TenantTx } from '../../../core/tenant/with-tenant.js';
import { isUniqueViolation } from '../../../db/pg-errors.js';
import { findSupplierReference } from '../supplier/supplier.repo.js';
import { findUom } from '../uom/uom.repo.js';
import { findWarehouseReference } from '../warehouse/warehouse.repo.js';
import { itemHasStock, itemIsUsed } from './item-usage.repo.js';
import {
  allItems,
  findItem,
  insertItem,
  ITEM_BARCODE_UNIQUE,
  ITEM_CODE_COLUMNS,
  ITEM_CODE_UNIQUE,
  itemOptions,
  listItems,
  updateItem,
  type ItemExportQuery,
  type ItemListQuery,
  type ItemOptionsQuery,
  type ItemRow,
  type ItemValues,
} from './item.repo.js';

const ENTITY = 'item';
export const ITEM_NOT_FOUND = 'This item was not found. It may have been removed.';

/** Database scales of the decimal columns (`numeric(15,2)` prices, `numeric(15,3)` quantities). */
const MONEY_SCALE = 2;
const QUANTITY_SCALE = 3;

/**
 * Canonical text of a non-negative decimal at `scale` places: "007.5" → "7.50" (scale 2).
 * Inputs are already shape-checked by the shared schemas (digits, optional fraction ≤ scale) or
 * come from a `numeric` column of that scale, so this is pure text work with no float rounding.
 */
export function toScale(value: string, scale: number): string {
  const [whole = '0', fraction = ''] = value.trim().split('.');
  const digits = whole.replace(/^0+(?=\d)/, '');
  return scale === 0 ? digits : `${digits}.${fraction.padEnd(scale, '0').slice(0, scale)}`;
}

/** Decimal places that carry a value: "12.500" → 1, "12.000" → 0. */
export function usedDecimals(value: string): number {
  const fraction = value.split('.')[1] ?? '';
  return fraction.replace(/0+$/, '').length;
}

/** "NOS allows no decimals." / "KG allows at most 3 decimals." */
export function decimalsMessage(unitCode: string, allowed: number): string {
  if (allowed === 0) return `${unitCode} allows no decimals.`;
  return `${unitCode} allows at most ${String(allowed)} decimal${allowed === 1 ? '' : 's'}.`;
}

/** "0, 5, 18 or 40" */
const CURRENT_RATES_TEXT = CURRENT_GST_RATES.join(', ').replace(/, (?=\d+$)/, ' or ');

/**
 * The GST rules of a save. `savedRate` is the rate already on the item (none for a new one): an
 * old rate may stay on it, but cannot be newly chosen.
 */
export function gstIssues(
  values: Pick<ItemValues, 'gstRate' | 'taxType'>,
  savedRate?: number,
): FieldIssue[] {
  const { gstRate, taxType } = values;
  if (taxType !== 'TAXABLE' && gstRate !== 0) {
    const message = `The GST rate must be 0 when the tax type is ${ITEM_TAX_TYPES[taxType]}.`;
    return [{ path: 'gstRate', code: 'tax_type_rate', message }];
  }
  const isCurrent = CURRENT_GST_RATES.some((rate) => rate === gstRate);
  if (isCurrent || gstRate === savedRate) return [];
  const message = `The 12% and 28% GST rates ended on 22 September 2025. Choose ${CURRENT_RATES_TEXT}.`;
  return [{ path: 'gstRate', code: 'gst_rate_ended', message }];
}

/** The quantities of an item that use more decimals than its unit allows (all of them). */
export function quantityIssues(
  values: Pick<ItemValues, 'reorderLevel' | 'maxStockLevel' | 'minOrderQty'>,
  unit: { code: string; decimals: number },
): FieldIssue[] {
  return (['reorderLevel', 'maxStockLevel', 'minOrderQty'] as const)
    .filter((path) => usedDecimals(values[path]) > unit.decimals)
    .map((path) => ({
      path,
      code: 'too_many_decimals',
      message: decimalsMessage(unit.code, unit.decimals),
    }));
}

/** A maximum stock level lower than the reorder level is refused; 0 = not set, for both. */
export function stockLevelIssues(
  values: Pick<ItemValues, 'reorderLevel' | 'maxStockLevel'>,
): FieldIssue[] {
  const maximum = numericToMilli(values.maxStockLevel);
  if (maximum === 0n || maximum >= numericToMilli(values.reorderLevel)) return [];
  const message = 'The maximum stock level may not be lower than the reorder level.';
  return [{ path: 'maxStockLevel', code: 'below_reorder_level', message }];
}

/** The second unit's factor counts main units, so it uses no more decimals than the main unit. */
export function secondUnitIssues(
  values: Pick<ItemValues, 'secondUomFactor'>,
  unit: { code: string; decimals: number },
): FieldIssue[] {
  const { secondUomFactor } = values;
  if (secondUomFactor === null || usedDecimals(secondUomFactor) <= unit.decimals) return [];
  const message = decimalsMessage(unit.code, unit.decimals);
  return [{ path: 'secondUomFactor', code: 'too_many_decimals', message }];
}

function normalise(input: ItemValues): ItemValues {
  return {
    ...input,
    salePrice: toScale(input.salePrice, MONEY_SCALE),
    purchasePrice: toScale(input.purchasePrice, MONEY_SCALE),
    reorderLevel: toScale(input.reorderLevel, QUANTITY_SCALE),
    maxStockLevel: toScale(input.maxStockLevel, QUANTITY_SCALE),
    minOrderQty: toScale(input.minOrderQty, QUANTITY_SCALE),
    weightPerUnit: toScale(input.weightPerUnit, QUANTITY_SCALE),
    secondUomFactor:
      input.secondUomFactor === null ? null : toScale(input.secondUomFactor, QUANTITY_SCALE),
  };
}

/** A stored row in the same shape and form as `normalise(input)`, for change detection. */
function savedValues(row: ItemRow): ItemValues {
  return {
    code: row.code,
    name: row.name,
    itemType: itemTypeSchema.parse(row.itemType),
    isSales: row.isSales,
    isPurchase: row.isPurchase,
    uomId: row.uom.id,
    hsnCode: row.hsnCode,
    gstRate: Number(row.gstRate),
    salePrice: toScale(row.salePrice, MONEY_SCALE),
    purchasePrice: toScale(row.purchasePrice, MONEY_SCALE),
    reorderLevel: toScale(row.reorderLevel, QUANTITY_SCALE),
    maxStockLevel: toScale(row.maxStockLevel, QUANTITY_SCALE),
    description: row.description,
    taxType: itemTaxTypeSchema.parse(row.taxType),
    defaultSupplierId: row.defaultSupplier?.id ?? null,
    minOrderQty: toScale(row.minOrderQty, QUANTITY_SCALE),
    leadTimeDays: row.leadTimeDays,
    defaultWarehouseId: row.defaultWarehouse?.id ?? null,
    brand: row.brand,
    partNumber: row.partNumber,
    size: row.size,
    materialGrade: row.materialGrade,
    weightPerUnit: toScale(row.weightPerUnit, QUANTITY_SCALE),
    barcode: row.barcode,
    secondUomId: row.secondUom?.id ?? null,
    secondUomFactor: row.secondUomFactor,
  };
}

export function toItem(row: ItemRow): Item {
  return {
    id: row.id,
    code: row.code,
    name: row.name,
    itemType: itemTypeSchema.parse(row.itemType),
    isSales: row.isSales,
    isPurchase: row.isPurchase,
    uom: row.uom,
    hsnCode: row.hsnCode,
    gstRate: Number(row.gstRate),
    salePrice: row.salePrice,
    purchasePrice: row.purchasePrice,
    reorderLevel: row.reorderLevel,
    maxStockLevel: row.maxStockLevel,
    description: row.description,
    taxType: itemTaxTypeSchema.parse(row.taxType),
    defaultSupplier: row.defaultSupplier,
    minOrderQty: row.minOrderQty,
    leadTimeDays: row.leadTimeDays,
    defaultWarehouse: row.defaultWarehouse,
    brand: row.brand,
    partNumber: row.partNumber,
    size: row.size,
    materialGrade: row.materialGrade,
    weightPerUnit: row.weightPerUnit,
    barcode: row.barcode,
    secondUom: row.secondUom,
    secondUomFactor: row.secondUomFactor,
    photoUpdatedAt: row.photoUpdatedAt?.toISOString() ?? null,
    isActive: row.isActive,
    createdAt: row.createdAt.toISOString(),
    updatedAt: row.updatedAt.toISOString(),
  };
}

/** Display text of an item type for the export ("Raw material"). */
export function itemTypeLabel(itemType: string): string {
  const parsed = itemTypeSchema.safeParse(itemType);
  return parsed.success ? ITEM_TYPES[parsed.data] : itemType;
}

/** Display text of a tax type for the export ("Nil-rated"). */
export function taxTypeLabel(taxType: string): string {
  const parsed = itemTaxTypeSchema.safeParse(taxType);
  return parsed.success ? ITEM_TAX_TYPES[parsed.data] : taxType;
}

function duplicate(path: 'code' | 'barcode', what: string, value: string): AppError {
  return fieldErrors([
    {
      path,
      code: 'duplicate',
      message: `${what} ${value} is already used by another item. Use a different ${path}.`,
    },
  ]);
}

/** Runs a write; a clash on the code's or the barcode's unique index becomes its field error. */
async function savingUnique<T>(
  values: Pick<ItemValues, 'code' | 'barcode'>,
  work: () => Promise<T>,
): Promise<T> {
  try {
    return await work();
  } catch (error) {
    if (isUniqueViolation(error, ITEM_CODE_UNIQUE)) throw duplicate('code', 'Code', values.code);
    if (isUniqueViolation(error, ITEM_BARCODE_UNIQUE)) {
      throw duplicate('barcode', 'Barcode', values.barcode ?? '');
    }
    throw error;
  }
}

async function existing(t: TenantTx, id: string): Promise<ItemRow> {
  const row = await findItem(t, id, { forUpdate: true });
  if (!row) throw new AppError('not_found', ITEM_NOT_FOUND);
  return row;
}

export async function reloadItem(t: TenantTx, id: string): Promise<ItemRow> {
  const row = await findItem(t, id);
  if (!row) throw new Error(`Item ${id} vanished inside its own transaction`);
  return row;
}

/**
 * The rules of a save that need the database or the saved item (`before`; none on create): the
 * linked masters exist in this company and are active unless already saved, the GST rate and tax
 * type fit together, the quantities and the second unit's factor fit the unit, and the maximum stock
 * level is not below the reorder level.
 */
async function checkItem(t: TenantTx, values: ItemValues, before?: ItemRow): Promise<void> {
  const unit = await findUom(t, values.uomId);
  await assertActiveReferences([
    {
      path: 'uomId',
      label: 'Unit',
      id: values.uomId,
      savedId: before?.uom.id,
      load: () => Promise.resolve(unit ? { isActive: unit.isActive, display: unit.code } : null),
    },
    {
      path: 'secondUomId',
      label: 'Unit',
      id: values.secondUomId,
      savedId: before?.secondUom?.id,
      load: async (id) => {
        const second = await findUom(t, id);
        return second && { isActive: second.isActive, display: second.code };
      },
    },
    {
      path: 'defaultSupplierId',
      label: 'Supplier',
      id: values.defaultSupplierId,
      savedId: before?.defaultSupplier?.id,
      load: (id) => findSupplierReference(t, id),
    },
    {
      path: 'defaultWarehouseId',
      label: 'Warehouse',
      id: values.defaultWarehouseId,
      savedId: before?.defaultWarehouse?.id,
      load: (id) => findWarehouseReference(t, id),
    },
  ]);
  // Unreachable when the unit is the saved one (foreign key + same-company join), kept so the
  // rules below never runs against a missing unit.
  if (!unit) {
    throw fieldErrors([
      {
        path: 'uomId',
        code: 'reference_not_found',
        message: 'Unit not found. Choose one from the list.',
      },
    ]);
  }
  const savedRate = before === undefined ? undefined : Number(before.gstRate);
  const issues = [
    ...gstIssues(values, savedRate),
    ...quantityIssues(values, unit),
    ...stockLevelIssues(values),
    ...secondUnitIssues(values, unit),
  ];
  if (issues.length > 0) throw fieldErrors(issues);
}

/** The main unit may change only while nothing uses the item. Called with the item row locked. */
async function assertMainUnitChange(t: TenantTx, before: ItemRow, uomId: string): Promise<void> {
  if (uomId === before.uom.id || !(await itemIsUsed(t, before.id))) return;
  throw fieldErrors([
    {
      path: 'uomId',
      code: 'unit_in_use',
      message: `The unit can't be changed: ${before.code} is already used on a document, a production template or in stock, and those quantities are in ${before.uom.code}. Create a new item with the other unit.`,
    },
  ]);
}

export async function listItemPage(
  ctx: ServiceContext,
  query: ItemListQuery,
): Promise<ListPage<Item>> {
  const page = await withTenant(ctx.db, ctx.scope.companyId, (t) => listItems(t, query));
  return { ...page, items: page.items.map(toItem) };
}

export function listItemOptions(
  ctx: ServiceContext,
  query: ItemOptionsQuery,
): Promise<OptionsResponse> {
  return withTenant(ctx.db, ctx.scope.companyId, (t) => itemOptions(t, query));
}

/** The suggested next code (`ITEM-0001` …). Editable; uniqueness is enforced on save. */
export function suggestItemCode(ctx: ServiceContext): Promise<{ code: string }> {
  return withTenant(ctx.db, ctx.scope.companyId, async (t) => ({
    code: await nextCode(t, ITEM_CODE_COLUMNS, CODE_PREFIXES.item),
  }));
}

export async function getItem(ctx: ServiceContext, id: string): Promise<Item> {
  const row = await withTenant(ctx.db, ctx.scope.companyId, (t) => findItem(t, id));
  if (!row) throw new AppError('not_found', ITEM_NOT_FOUND);
  return toItem(row);
}

export function createItem(ctx: ServiceContext, input: ItemValues): Promise<Item> {
  const values = normalise(input);
  return savingUnique(values, () =>
    withTenant(ctx.db, ctx.scope.companyId, async (t) => {
      await checkItem(t, values);
      const id = await insertItem(t, values, ctx.scope.userId);
      await writeAudit(t.tx, ctx.scope, {
        action: 'masters.item.create',
        entityType: ENTITY,
        entityId: id,
        changes: createdFields(values),
      });
      return toItem(await reloadItem(t, id));
    }),
  );
}

export function updateItemRecord(
  ctx: ServiceContext,
  id: string,
  input: ItemValues,
): Promise<Item> {
  const values = normalise(input);
  return savingUnique(values, () =>
    withTenant(ctx.db, ctx.scope.companyId, async (t) => {
      const before = await existing(t, id);
      const changes = changedFields(savedValues(before), values);
      if (!changes) return toItem(before);
      await assertMainUnitChange(t, before, values.uomId);
      await checkItem(t, values, before);
      await updateItem(t, id, values, ctx.scope.userId);
      await writeAudit(t.tx, ctx.scope, {
        action: 'masters.item.update',
        entityType: ENTITY,
        entityId: id,
        changes,
      });
      return toItem(await reloadItem(t, id));
    }),
  );
}

/** Deactivate / activate. An item in stock can't be deactivated. Same state: no change. */
export function setItemActive(ctx: ServiceContext, id: string, isActive: boolean): Promise<Item> {
  return withTenant(ctx.db, ctx.scope.companyId, async (t) => {
    const before = await existing(t, id);
    if (before.isActive === isActive) return toItem(before);
    if (!isActive && (await itemHasStock(t, id))) {
      throw new AppError(
        'not_allowed',
        `Item ${before.code} has stock on hand, so it can't be deactivated. Use up the stock, or remove it with a stock adjustment, first.`,
      );
    }
    await updateItem(t, id, { isActive }, ctx.scope.userId);
    await writeAudit(t.tx, ctx.scope, {
      action: isActive ? 'masters.item.activate' : 'masters.item.deactivate',
      entityType: ENTITY,
      entityId: id,
      changes: { isActive: { from: before.isActive, to: isActive } },
    });
    return toItem(await reloadItem(t, id));
  });
}

/** Every row of the current filters (all pages), audited as one export. */
export function exportItems(ctx: ServiceContext, query: ItemExportQuery): Promise<ItemRow[]> {
  return withTenant(ctx.db, ctx.scope.companyId, async (t) => {
    const rows = await allItems(t, query);
    await writeAudit(t.tx, ctx.scope, {
      action: 'masters.item.export',
      entityType: ENTITY,
      changes: {
        filters: {
          q: query.q ?? null,
          status: query.status,
          itemType: query.itemType ?? null,
          sort: query.sort ?? null,
          dir: query.dir,
        },
        rows: rows.length,
      },
    });
    return rows;
  });
}
