/**
 * The bin rule of every stock line (Bins, REMAINING-WORK item 9, ERP standard):
 * - the line's warehouse uses bins → a bin is REQUIRED, and it must be a bin of THAT warehouse in
 *   the session's company ("not found" otherwise, never revealing another company's bin) and
 *   active when newly chosen (a bin already saved on a draft may stay while it is edited);
 * - the warehouse does not use bins → the bin must be empty.
 *
 * Used by the stock service on every new posting (the last word) and by the documents on draft
 * save (so the user sees the error on the line before posting). An unknown warehouse is left to
 * the warehouse's own reference check.
 */
import { assertActiveReferences, type ReferenceCheck } from '../masters/active-reference.js';
import { fieldErrors, type FieldIssue } from '../http/app-error.js';
import type { TenantTx } from '../tenant/with-tenant.js';
import { loadBinRefs, loadWarehouseRefs, type BinRef, type WarehouseRef } from './stock.repo.js';

export interface BinCheck {
  /** Request path of the bin field (`lines.2.binId`). */
  path: string;
  warehouseId: string;
  binId: string | null | undefined;
  /** The bin already saved on this line of the record being edited (allowed when inactive). */
  savedBinId?: string | null | undefined;
}

export interface BinRefs {
  warehouses: ReadonlyMap<string, WarehouseRef>;
  bins: ReadonlyMap<string, BinRef>;
}

/** Loads the warehouses and bins of the checks (`share` = lock them for a posting). */
export async function loadBinCheckRefs(
  t: TenantTx,
  checks: readonly BinCheck[],
  options: { share?: boolean } = {},
): Promise<BinRefs> {
  const warehouseIds = [...new Set(checks.map((c) => c.warehouseId))];
  const binIds = [...new Set(checks.flatMap((c) => (c.binId ? [c.binId] : [])))];
  // One connection per transaction: one lookup after the other. Warehouses before bins, always.
  const warehouses = await loadWarehouseRefs(t, warehouseIds, options);
  const bins = await loadBinRefs(t, binIds, options);
  return { warehouses, bins };
}

/** Checks the bin rule against loaded refs; throws ONE `validation_failed` with every bad field. */
export async function assertBinsWith(refs: BinRefs, checks: readonly BinCheck[]): Promise<void> {
  const issues: FieldIssue[] = [];
  const references: ReferenceCheck[] = [];
  for (const check of checks) {
    const warehouse = refs.warehouses.get(check.warehouseId);
    if (!warehouse) continue;
    const binId = check.binId ?? null;
    if (warehouse.usesBins && binId === null) {
      issues.push({
        path: check.path,
        code: 'bin_required',
        message: `Warehouse ${warehouse.code} keeps stock in bins. Choose a bin.`,
      });
    } else if (!warehouse.usesBins && binId !== null) {
      issues.push({
        path: check.path,
        code: 'bin_not_allowed',
        message: `Warehouse ${warehouse.code} doesn't use bins. Leave the bin empty.`,
      });
    } else if (binId !== null) {
      const found = refs.bins.get(binId);
      const bin = found && found.warehouseId === check.warehouseId ? found : null;
      references.push({
        path: check.path,
        label: 'Bin',
        id: binId,
        // A saved bin is kept only while it still belongs to the line's warehouse.
        savedId: bin ? check.savedBinId : undefined,
        load: () => Promise.resolve(bin ? { isActive: bin.isActive, display: bin.code } : null),
      });
    }
  }
  if (issues.length > 0) throw fieldErrors(issues);
  await assertActiveReferences(references);
}

/** A saved line's bin for an answer (`binRefSchema`): null when the line has none. */
export function toBinRef(row: {
  binId: string | null;
  binCode: string | null;
  binName: string | null;
}): { id: string; code: string; name: string } | null {
  if (row.binId === null) return null;
  return { id: row.binId, code: row.binCode ?? '', name: row.binName ?? '' };
}

/**
 * The checks of a document's lines that all sit in one warehouse (path `<prefix>.<i>.binId`). On
 * an edit, the bins already saved on the draft (`savedBinIds`) stay allowed even if inactive (same
 * rule as saved items).
 */
export function lineBinChecks(
  warehouseId: string,
  lines: readonly { binId?: string | null | undefined }[],
  savedBinIds: Iterable<string | null> = [],
  prefix = 'lines',
): BinCheck[] {
  const saved = new Set(savedBinIds);
  return lines.map((line, index) => {
    const binId = line.binId ?? null;
    return {
      path: `${prefix}.${String(index)}.binId`,
      warehouseId,
      binId,
      savedBinId: binId !== null && saved.has(binId) ? binId : undefined,
    };
  });
}

/** Loads and checks (draft save). */
export async function assertStockBins(t: TenantTx, checks: readonly BinCheck[]): Promise<void> {
  if (checks.length === 0) return;
  await assertBinsWith(await loadBinCheckRefs(t, checks), checks);
}
