/**
 * Item business rules (copied from the UOM reference service):
 * - every call runs in ONE tenant transaction (`withTenant`) with its audit row;
 * - a duplicate code (any case) is a field error on `code`;
 * - the unit (`uomId`) must be an ACTIVE unit of the same company when it is newly chosen (on
 *   create, and on update only when it changes); a saved unit that was deactivated later may stay;
 * - the reorder level may not have more decimals than the chosen unit allows (`NOS` → none);
 * - codes are auto-suggested (`ITEM-0001` …) and editable;
 * - another company's id is simply "not found" (404).
 *
 * Decimal amounts are compared and audited in one canonical text form (`toScale`), so "100" and
 * the stored "100.00" are the same value and an unchanged price never shows up as a change.
 */
import { ITEM_TYPES, itemTypeSchema, type Item, type OptionsResponse } from '@erp/shared';
import { changedFields, createdFields, writeAudit } from '../../../core/audit/audit.js';
import { AppError, fieldErrors } from '../../../core/http/app-error.js';
import type { ListPage } from '../../../core/list/list-page.js';
import { assertActiveReferences } from '../../../core/masters/active-reference.js';
import { CODE_PREFIXES, nextCode } from '../../../core/masters/next-code.js';
import type { ServiceContext } from '../../../core/tenant/request-scope.js';
import { withTenant, type TenantTx } from '../../../core/tenant/with-tenant.js';
import { isUniqueViolation } from '../../../db/pg-errors.js';
import { findUom } from '../uom/uom.repo.js';
import {
  allItems,
  findItem,
  insertItem,
  ITEM_CODE_COLUMNS,
  ITEM_CODE_UNIQUE,
  itemOptions,
  listItems,
  updateItem,
  type ItemExportQuery,
  type ItemListQuery,
  type ItemRow,
  type ItemValues,
} from './item.repo.js';

const ENTITY = 'item';
const NOT_FOUND = 'This item was not found. It may have been removed.';

/** Database scales of the decimal columns (`numeric(15,2)` prices, `numeric(15,3)` reorder). */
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

function normalise(input: ItemValues): ItemValues {
  return {
    ...input,
    salePrice: toScale(input.salePrice, MONEY_SCALE),
    purchasePrice: toScale(input.purchasePrice, MONEY_SCALE),
    reorderLevel: toScale(input.reorderLevel, QUANTITY_SCALE),
  };
}

/** A stored row in the same shape and form as `normalise(input)`, for change detection. */
function savedValues(row: ItemRow): ItemValues {
  return {
    code: row.code,
    name: row.name,
    itemType: itemTypeSchema.parse(row.itemType),
    uomId: row.uom.id,
    hsnCode: row.hsnCode,
    gstRate: Number(row.gstRate),
    salePrice: toScale(row.salePrice, MONEY_SCALE),
    purchasePrice: toScale(row.purchasePrice, MONEY_SCALE),
    reorderLevel: toScale(row.reorderLevel, QUANTITY_SCALE),
    description: row.description,
  };
}

export function toItem(row: ItemRow): Item {
  return {
    id: row.id,
    code: row.code,
    name: row.name,
    itemType: itemTypeSchema.parse(row.itemType),
    uom: row.uom,
    hsnCode: row.hsnCode,
    gstRate: Number(row.gstRate),
    salePrice: row.salePrice,
    purchasePrice: row.purchasePrice,
    reorderLevel: row.reorderLevel,
    description: row.description,
    isActive: row.isActive,
    createdAt: row.createdAt.toISOString(),
    updatedAt: row.updatedAt.toISOString(),
  };
}

/** Display text of an item type for the CSV ("Raw material"). */
export function itemTypeLabel(itemType: string): string {
  const parsed = itemTypeSchema.safeParse(itemType);
  return parsed.success ? ITEM_TYPES[parsed.data] : itemType;
}

function duplicateCode(code: string): AppError {
  return fieldErrors([
    {
      path: 'code',
      code: 'duplicate',
      message: `Code ${code} is already used by another item. Use a different code.`,
    },
  ]);
}

/** Runs a write; a clash on the code's unique index becomes a field error. */
async function savingCode<T>(code: string, work: () => Promise<T>): Promise<T> {
  try {
    return await work();
  } catch (error) {
    if (isUniqueViolation(error, ITEM_CODE_UNIQUE)) throw duplicateCode(code);
    throw error;
  }
}

async function existing(t: TenantTx, id: string): Promise<ItemRow> {
  const row = await findItem(t, id, { forUpdate: true });
  if (!row) throw new AppError('not_found', NOT_FOUND);
  return row;
}

async function reload(t: TenantTx, id: string): Promise<ItemRow> {
  const row = await findItem(t, id);
  if (!row) throw new Error(`Item ${id} vanished inside its own transaction`);
  return row;
}

/**
 * The unit rules of a save: the unit must exist in this company and be active unless it is the
 * one already saved (`savedUomId`); the reorder level may not use more decimals than it allows.
 */
async function checkUnit(t: TenantTx, values: ItemValues, savedUomId?: string): Promise<void> {
  const unit = await findUom(t, values.uomId);
  await assertActiveReferences([
    {
      path: 'uomId',
      label: 'Unit',
      id: values.uomId,
      savedId: savedUomId,
      load: () => Promise.resolve(unit ? { isActive: unit.isActive, display: unit.code } : null),
    },
  ]);
  // Unreachable when the unit is the saved one (foreign key + same-company join), kept so the
  // rule below never runs against a missing unit.
  if (!unit) {
    throw fieldErrors([
      {
        path: 'uomId',
        code: 'reference_not_found',
        message: 'Unit not found. Choose one from the list.',
      },
    ]);
  }
  if (usedDecimals(values.reorderLevel) > unit.decimals) {
    throw fieldErrors([
      {
        path: 'reorderLevel',
        code: 'too_many_decimals',
        message: decimalsMessage(unit.code, unit.decimals),
      },
    ]);
  }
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
  query: { q?: string | undefined; include?: string | undefined },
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
  if (!row) throw new AppError('not_found', NOT_FOUND);
  return toItem(row);
}

export function createItem(ctx: ServiceContext, input: ItemValues): Promise<Item> {
  const values = normalise(input);
  return savingCode(values.code, () =>
    withTenant(ctx.db, ctx.scope.companyId, async (t) => {
      await checkUnit(t, values);
      const id = await insertItem(t, values, ctx.scope.userId);
      await writeAudit(t.tx, ctx.scope, {
        action: 'masters.item.create',
        entityType: ENTITY,
        entityId: id,
        changes: createdFields(values),
      });
      return toItem(await reload(t, id));
    }),
  );
}

export function updateItemRecord(
  ctx: ServiceContext,
  id: string,
  input: ItemValues,
): Promise<Item> {
  const values = normalise(input);
  return savingCode(values.code, () =>
    withTenant(ctx.db, ctx.scope.companyId, async (t) => {
      const before = await existing(t, id);
      const changes = changedFields(savedValues(before), values);
      if (!changes) return toItem(before);
      await checkUnit(t, values, before.uom.id);
      await updateItem(t, id, values, ctx.scope.userId);
      await writeAudit(t.tx, ctx.scope, {
        action: 'masters.item.update',
        entityType: ENTITY,
        entityId: id,
        changes,
      });
      return toItem(await reload(t, id));
    }),
  );
}

/** Deactivate / activate. Already in that state: no change, no audit row. */
export function setItemActive(ctx: ServiceContext, id: string, isActive: boolean): Promise<Item> {
  return withTenant(ctx.db, ctx.scope.companyId, async (t) => {
    const before = await existing(t, id);
    if (before.isActive === isActive) return toItem(before);
    await updateItem(t, id, { isActive }, ctx.scope.userId);
    await writeAudit(t.tx, ctx.scope, {
      action: isActive ? 'masters.item.activate' : 'masters.item.deactivate',
      entityType: ENTITY,
      entityId: id,
      changes: { isActive: { from: before.isActive, to: isActive } },
    });
    return toItem(await reload(t, id));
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
