/**
 * Rules shared by the two inventory documents, Opening Stock and Stock Adjustment (both
 * DRAFT → POSTED → CANCELLED, `core/documents.ts`):
 * - the warehouse and every line item must be ACTIVE records of the session's company when they
 *   are newly selected (active-reference rule); a value already saved on a draft may stay while
 *   it is edited. Posting is new stock work, so every line is checked again then (the stock engine
 *   refuses an inactive item or warehouse as well);
 * - a quantity may not use more decimals than the item's unit allows (`NOS` → none);
 * - one line per item (owner, 2026-12-09): opening stock is one start balance per item, and an
 *   adjustment may not net a remove against an add of the same item. With bins, one line per item
 *   AND bin (an item may sit in several bins);
 * - the life-cycle guards and their messages.
 *
 * Used by `opening-stock/`, `adjustment/` and `stock-ledger/` (the nearest common parent).
 */
import type { DOCUMENT_STATUSES } from '@erp/shared';
import { and, eq, inArray } from 'drizzle-orm';
import { assertActiveReferences } from '../../core/masters/active-reference.js';
import { lockItemsAndUnits } from '../../core/masters/item-unit-lock.js';
import { AppError, fieldErrors, type FieldIssue } from '../../core/http/app-error.js';
import type { TenantTx } from '../../core/tenant/with-tenant.js';
import { items, uoms } from '../../db/schema/index.js';
import { decimalsMessage, toScale, usedDecimals } from '../masters/item/item.service.js';
import { findWarehouseReference } from '../masters/warehouse/warehouse.repo.js';

export type DocumentStatus = keyof typeof DOCUMENT_STATUSES;

/** Scale of every stock quantity column (`numeric(15,3)`). */
export const QUANTITY_SCALE = 3;

/** A line as the rules need it: the item and the quantity text (`"12.5"`). */
export interface QtyLine {
  itemId: string;
  qty: string;
  /**
   * The line's place inside the warehouse (its bin, or both bins of a transfer line). One line per
   * item AND place: in a warehouse with bins the same item may sit on one line per bin.
   */
  binKey?: string | null;
}

/** The bins of a line as the `binKey` of `assertLines`. */
export function binKeyOf(...binIds: (string | null | undefined)[]): string | null {
  return binIds.some((id) => id != null) ? binIds.map((id) => id ?? '-').join('>') : null;
}

interface LineItem {
  code: string;
  isActive: boolean;
  uomCode: string;
  uomDecimals: number;
}

/**
 * Items of the company by id (whatever their status), with their unit's code and decimals, locked
 * with their units until the save or post ends (`item-unit-lock.ts`).
 */
async function loadLineItems(t: TenantTx, ids: readonly string[]): Promise<Map<string, LineItem>> {
  if (ids.length === 0) return new Map();
  await lockItemsAndUnits(t, ids);
  const rows = await t.tx
    .select({
      id: items.id,
      code: items.code,
      isActive: items.isActive,
      uomCode: uoms.code,
      uomDecimals: uoms.decimals,
    })
    .from(items)
    .innerJoin(uoms, and(eq(uoms.id, items.uomId), eq(uoms.companyId, items.companyId)))
    .where(and(eq(items.companyId, t.companyId), inArray(items.id, [...ids])));
  return new Map(rows.map(({ id, ...item }) => [id, item]));
}

/** The warehouse must be an active warehouse of the company unless it is the saved one. */
export async function assertWarehouse(
  t: TenantTx,
  warehouseId: string,
  savedId?: string,
): Promise<void> {
  await assertActiveReferences([
    {
      path: 'warehouseId',
      label: 'Warehouse',
      id: warehouseId,
      savedId,
      load: (id) => findWarehouseReference(t, id),
    },
  ]);
}

/**
 * Checks the lines: item of the company and active (unless in `savedItemIds`), then one line per
 * item and the unit's decimals. Throws one `validation_failed` per pass with every bad field.
 */
export async function assertLines(
  t: TenantTx,
  lines: readonly QtyLine[],
  savedItemIds: ReadonlySet<string> = new Set(),
): Promise<void> {
  const found = await loadLineItems(t, [...new Set(lines.map((line) => line.itemId))]);
  await assertActiveReferences(
    lines.map((line, index) => {
      const item = found.get(line.itemId);
      return {
        path: `lines.${String(index)}.itemId`,
        label: 'Item',
        id: line.itemId,
        savedId: savedItemIds.has(line.itemId) ? line.itemId : undefined,
        load: () => Promise.resolve(item ? { isActive: item.isActive, display: item.code } : null),
      };
    }),
  );

  const issues: FieldIssue[] = [];
  const firstLine = new Map<string, number>();
  lines.forEach((line, index) => {
    const item = found.get(line.itemId);
    if (!item) throw new Error(`Line item ${line.itemId} vanished after its reference check`);
    const path = `lines.${String(index)}`;
    const binKey = line.binKey ?? null;
    const key = binKey === null ? line.itemId : `${line.itemId}@${binKey}`;
    const first = firstLine.get(key);
    if (first === undefined) {
      firstLine.set(key, index);
    } else {
      issues.push({
        path: `${path}.itemId`,
        code: 'duplicate_item',
        message:
          binKey === null
            ? `${item.code} is already on line ${String(first + 1)}. Use one line per item.`
            : `${item.code} is already on line ${String(first + 1)} with the same bin. Use one line per item and bin.`,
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
  if (issues.length > 0) throw fieldErrors(issues);
}

/** Lines with their one-bin `binKey` (opening stock, adjustment, production). */
export function withBinKeys<L extends { binId: string | null }>(
  lines: readonly L[],
): (L & { binKey: string | null })[] {
  return lines.map((line) => ({ ...line, binKey: binKeyOf(line.binId) }));
}

/** A line in the audit trail: `<item id> <qty>`, plus ` @<bin id>` when it has a bin. */
export function lineSnapshot(line: { itemId: string; binId: string | null; qty: string }): string {
  const text = `${line.itemId} ${storedQty(line.qty)}`;
  return line.binId === null ? text : `${text} @${line.binId}`;
}

/** A quantity in the stored form (`"5"` → `"5.000"`), so saved and typed values compare equal. */
export function storedQty(qty: string): string {
  return toScale(qty, QUANTITY_SCALE);
}

/** `dateFrom` after `dateTo` is a field error on `dateTo` (lists and reports). */
export function assertDateRange(range: {
  dateFrom?: string | undefined;
  dateTo?: string | undefined;
}): void {
  if (range.dateFrom === undefined || range.dateTo === undefined) return;
  if (range.dateFrom <= range.dateTo) return;
  throw fieldErrors([
    {
      path: 'dateTo',
      code: 'date_range',
      message: 'Use a "To" date on or after the "From" date.',
    },
  ]);
}

const STATE_TEXT: Record<DocumentStatus, string> = {
  DRAFT: 'a draft',
  POSTED: 'posted',
  CANCELLED: 'cancelled',
};

/**
 * Only a draft may be edited, deleted or posted. `label` names the document in messages
 * (`opening stock`, `stock adjustment`).
 */
export function assertDraft(
  status: DocumentStatus,
  doing: 'edit' | 'delete' | 'post',
  label: string,
): void {
  if (status === 'DRAFT') return;
  const state = STATE_TEXT[status];
  const messages = {
    edit: `This ${label} is ${state}, so it can't be changed. Cancel it and create a new one.`,
    delete: `This ${label} is ${state}, so it can't be deleted. Only a draft can be deleted.`,
    post: `This ${label} is already ${state}.`,
  };
  throw new AppError('not_allowed', messages[doing]);
}

/** Only a posted document may be cancelled. */
export function assertCancellable(status: DocumentStatus, label: string): void {
  if (status === 'POSTED') return;
  throw new AppError(
    'not_allowed',
    status === 'DRAFT'
      ? `This ${label} is a draft and has moved no stock. Delete it instead.`
      : `This ${label} is already cancelled.`,
  );
}
