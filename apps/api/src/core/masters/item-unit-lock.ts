/**
 * Locks for a document SAVE that works out quantities from its items' main unit.
 *
 * A save reads each item's unit and decimals, checks the quantities against them and only then
 * inserts its lines. Without these locks another user could change an item's main unit, or lower
 * the unit's decimals, in between: that edit finds no line yet, so it is allowed, and the save then
 * stores a quantity worked out in the old unit.
 *
 * `FOR KEY SHARE` conflicts only with the `FOR UPDATE` that the item and unit services take before
 * they check what is used, so saves never block each other:
 * - save first: the edit waits, then sees the saved lines and is refused;
 * - edit first: the save waits, then reads the new unit and decimals.
 *
 * No deadlock, whatever documents the save has locked before: only an item, unit, supplier or
 * warehouse edit can make a save wait here, and none of those ever waits for a document. A unit
 * edit holds its unit and waits for no item; an item edit holds one item and waits at most for the
 * other masters it links to (item → unit, the same order as here).
 */
import { and, asc, eq, inArray } from 'drizzle-orm';
import { items, uoms } from '../../db/schema/index.js';
import type { TenantTx } from '../tenant/with-tenant.js';

/**
 * Locks the company's items, then their main units (each in id order), until the transaction ends.
 * Call it BEFORE reading the items with their units, as a statement of its own: a locking join that
 * had to wait would check the old unit again and lose the row. Only for saves, never for a plain
 * read or a report.
 */
export async function lockItemsAndUnits(t: TenantTx, itemIds: readonly string[]): Promise<void> {
  const ids = [...new Set(itemIds)];
  if (ids.length === 0) return;
  // After a wait PostgreSQL returns the row as it is now, so `uomId` is the current unit.
  const locked = await t.tx
    .select({ uomId: items.uomId })
    .from(items)
    .where(and(eq(items.companyId, t.companyId), inArray(items.id, ids)))
    .orderBy(asc(items.id))
    .for('key share');
  const uomIds = [...new Set(locked.map((item) => item.uomId))];
  if (uomIds.length === 0) return;
  await t.tx
    .select({ id: uoms.id })
    .from(uoms)
    .where(and(eq(uoms.companyId, t.companyId), inArray(uoms.id, uomIds)))
    .orderBy(asc(uoms.id))
    .for('key share');
}
