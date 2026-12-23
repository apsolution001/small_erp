/**
 * Database side of the unit a purchase or sales line is entered in (rules: `line-units.ts`): the
 * columns and join every `find…Lines` query adds, and the snapshot of source lines. Every query
 * takes a `TenantTx` and filters by `t.companyId` (RLS is the second net).
 */
import { and, eq, inArray } from 'drizzle-orm';
import { alias, type AnyPgColumn, type PgTable } from 'drizzle-orm/pg-core';
import { uoms } from '../../db/schema/index.js';
import type { TenantTx } from '../../core/tenant/with-tenant.js';
import type { UnitSnapshot } from './line-units.js';

/** The units table once more, for the unit a line was entered in (`uoms` is the main unit). */
export const enteredUoms = alias(uoms, 'entered_uoms');

/** `LineUnitRow` columns of a line table; the query also joins `enteredUomJoin`. */
export function lineUnitColumns<
  Qty extends AnyPgColumn,
  EnteredQty extends AnyPgColumn,
  UomId extends AnyPgColumn,
  Factor extends AnyPgColumn,
>(table: { qty: Qty; enteredQty: EnteredQty; enteredUomId: UomId; uomFactor: Factor }) {
  return {
    qty: table.qty,
    enteredQty: table.enteredQty,
    enteredUomId: table.enteredUomId,
    enteredUomCode: enteredUoms.code,
    enteredUomDecimals: enteredUoms.decimals,
    uomFactor: table.uomFactor,
  };
}

/** Join condition of `enteredUoms`: the line's unit, in the same company. */
export const enteredUomJoin = (t: TenantTx, table: { enteredUomId: AnyPgColumn }) =>
  and(eq(enteredUoms.id, table.enteredUomId), eq(enteredUoms.companyId, t.companyId));

/** A purchase or sales line table (its columns, whatever the document). */
type SourceLineTable = PgTable & {
  id: AnyPgColumn;
  companyId: AnyPgColumn;
  itemId: AnyPgColumn;
  enteredUomId: AnyPgColumn;
  uomFactor: AnyPgColumn;
};

/**
 * The item, unit and factor of the source lines a save refers to (PO lines of a GRN, challan lines
 * of an invoice …), by line id. Unknown ids are absent (the document's own link rule reports them).
 * Not locked: a line's unit never changes, because an edit replaces lines under new ids.
 */
export async function loadSourceUnits(
  t: TenantTx,
  table: SourceLineTable,
  ids: readonly (string | null)[],
): Promise<Map<string, UnitSnapshot>> {
  const unique = [...new Set(ids.filter((id) => id !== null))];
  if (unique.length === 0) return new Map();
  const rows = await t.tx
    .select({
      id: table.id,
      itemId: table.itemId,
      enteredUomId: table.enteredUomId,
      enteredUomCode: enteredUoms.code,
      enteredUomDecimals: enteredUoms.decimals,
      uomFactor: table.uomFactor,
    })
    .from(table as PgTable)
    .innerJoin(enteredUoms, enteredUomJoin(t, table))
    .where(and(eq(table.companyId, t.companyId), inArray(table.id, unique)));
  return new Map((rows as (UnitSnapshot & { id: string })[]).map((row) => [row.id, row]));
}
