/**
 * Core stock posting service (stock-movement skill). The ONLY way stock changes: every document
 * that moves stock calls it inside the transaction that saves the document, so the document and
 * its ledger rows commit or roll back together.
 *
 *   await withTenant(app.db, scope.companyId, async (t) => {
 *     const grn = await insertGrn(t, input);
 *     await postStock(t, {
 *       documentType: 'goodsReceipt', documentId: grn.id, postingDate: grn.date,
 *       userId: scope.userId,
 *       lines: grn.lines.map((l, i) => ({ itemId: l.itemId, warehouseId: l.warehouseId,
 *         qty: l.qty, direction: 'IN', lineId: l.id, path: `lines.${i}` })),
 *     });
 *   });
 *
 * - Save: `postStock`. Edit: `replaceStock` (old effect reversed + new lines posted, checked as ONE
 *   net change). Cancel / delete: `reverseStock`.
 * - Bins (REMAINING-WORK item 9): stock is kept per item + warehouse + bin. A new line in a
 *   warehouse that uses bins must name an active bin of that warehouse; elsewhere the bin is empty
 *   (`bin-rules.ts`). Reversals put stock back exactly where it came from.
 * - Negative stock is blocked (owner, 2026-12-09), per item + warehouse + bin. Each key is locked
 *   (`FOR UPDATE` on its `stock_balances` row, sorted order) before the check, so two saves at the
 *   same time cannot both pass it. Lines of the same key are netted for the check.
 *   `stock_balances_not_negative_ck` is the database's second safety net.
 * - No future date on new stock work (`posting-date.ts`). A reversal is never refused for its date.
 * - The ledger is append-only: a reversal writes opposite rows (same line, same posting date), so
 *   the history of a document stays traceable and the balance always equals the ledger sum.
 * - Quantity only, no valuation (owner). Quantities are decimal strings; no float math.
 */
import { assertActiveReferences, type ReferenceCheck } from '../masters/active-reference.js';
import { fieldErrors, type FieldIssue } from '../http/app-error.js';
import { parseIsoDate } from '../numbering/document-number.js';
import type { TenantTx } from '../tenant/with-tenant.js';
import { isValidQuantity, milliToNumeric, numericToMilli, quantityToMilli } from './quantity.js';
import { assertBinsWith, loadBinCheckRefs, type BinCheck } from './bin-rules.js';
import { assertPostingDateNotFuture } from './posting-date.js';
import {
  applyBalanceDeltas,
  documentNetRows,
  insertLedgerRows,
  loadItemRefs,
  lockBalances,
  lockDocumentStock,
  lockItemWarehouses,
  stockKeyOf,
  sumBalance,
  type BinRef,
  type DocumentNetRow,
  type ItemRef,
  type NewLedgerRow,
  type StockKey,
  type WarehouseRef,
} from './stock.repo.js';
import { insufficientStockError, translateBalanceError } from './stock-shortage.js';
import {
  STOCK_DOCUMENT_TYPES,
  type StockBalance,
  type StockPosting,
  type StockPostingResult,
  type StockReversal,
  type StockShortage,
} from './stock.types.js';

const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** One signed movement (positive = IN, negative = OUT), in thousandths. */
interface Movement extends StockKey {
  milli: bigint;
  lineId: string | null;
  postingDate: string;
  /** Request path of the new line; null for the reversal of a saved row. */
  path: string | null;
  /** Request path of the new line's bin field; null for a reversal. */
  binPath: string | null;
}

interface Refs {
  items: ReadonlyMap<string, ItemRef>;
  warehouses: ReadonlyMap<string, WarehouseRef>;
  bins: ReadonlyMap<string, BinRef>;
}

interface DocumentRef {
  documentType: string;
  documentId: string;
  userId: string;
}

// ---------------------------------------------------------------------------------------------
// Input checks. Ids, types and dates come from the calling feature (already validated by its
// shared schema), so a bad one is a bug → plain Error (500). A bad quantity gets a field error.

function uuidOf(value: string, what: string): string {
  if (!UUID_PATTERN.test(value)) throw new Error(`Stock service: invalid ${what} "${value}"`);
  return value.toLowerCase();
}

function checkDocument(input: StockReversal): DocumentRef {
  if (!(STOCK_DOCUMENT_TYPES as readonly string[]).includes(input.documentType)) {
    throw new Error(`Stock service: "${input.documentType}" does not move stock`);
  }
  return {
    documentType: input.documentType,
    documentId: uuidOf(input.documentId, 'document id'),
    userId: uuidOf(input.userId, 'user id'),
  };
}

function movementsOf(posting: StockPosting): Movement[] {
  if (parseIsoDate(posting.postingDate) === null) {
    throw new Error(`Stock service: invalid posting date "${posting.postingDate}"`);
  }
  // Only new lines are new stock work: an edit that leaves no lines just reverses the old ones.
  if (posting.lines.length > 0) assertPostingDateNotFuture(posting.postingDate);
  const issues: FieldIssue[] = [];
  const movements = posting.lines.map((line, index): Movement => {
    const path = line.path ?? `lines.${String(index)}`;
    // Typed, but a caller can still pass a value built at runtime: check it.
    const direction: string = line.direction;
    if (direction !== 'IN' && direction !== 'OUT') {
      throw new Error(`Stock service: invalid direction at ${path}`);
    }
    let milli = 0n;
    if (isValidQuantity(line.qty)) {
      milli = quantityToMilli(line.qty);
    } else {
      issues.push({
        path: `${path}.qty`,
        code: 'invalid_quantity',
        message: 'Enter a quantity above 0 with up to 3 decimals.',
      });
    }
    return {
      itemId: uuidOf(line.itemId, `item id at ${path}`),
      warehouseId: uuidOf(line.warehouseId, `warehouse id at ${path}`),
      binId: line.binId == null ? null : uuidOf(line.binId, `bin id at ${path}`),
      milli: line.direction === 'IN' ? milli : -milli,
      lineId: line.lineId == null ? null : uuidOf(line.lineId, `line id at ${path}`),
      postingDate: posting.postingDate,
      path,
      binPath: line.binPath ?? `${path}.binId`,
    };
  });
  if (issues.length > 0) throw fieldErrors(issues);
  return movements;
}

/** Opposite movements that cancel what is left of a document's effect. */
function reversalOf(rows: readonly DocumentNetRow[]): Movement[] {
  return rows.map((row) => ({
    itemId: row.itemId,
    warehouseId: row.warehouseId,
    binId: row.binId,
    milli: -numericToMilli(row.net),
    lineId: row.documentLineId,
    postingDate: row.postingDate,
    path: null,
    binPath: null,
  }));
}

// ---------------------------------------------------------------------------------------------
// References

function binChecksOf(movements: readonly Movement[]): BinCheck[] {
  return movements.map((m) => ({
    path: m.binPath ?? 'lines',
    warehouseId: m.warehouseId,
    binId: m.binId,
  }));
}

/**
 * Items, warehouses and bins of the movements. With `share` (new stock work) they are locked
 * `FOR SHARE`, so none of them can be deactivated, and "Uses bins" can't be switched, while this
 * posting is checking and writing them.
 *
 * Lock order: document → items → warehouses → bins (each sorted by id) → item + warehouse advisory
 * locks → balances. A save that posts already holds its items and units `FOR KEY SHARE`
 * (`core/masters/item-unit-lock.ts`); taking the items again here never waits, since nobody else can
 * hold them `FOR UPDATE` meanwhile. Postings and saves never block each other on these locks. Only a
 * master's service takes one of these rows `FOR UPDATE`, and it waits for other masters at most,
 * never for a document or a balance, so it cannot deadlock with a posting.
 */
async function loadRefs(
  t: TenantTx,
  movements: readonly Movement[],
  options: { share?: boolean } = {},
): Promise<Refs> {
  const itemIds = [...new Set(movements.map((m) => m.itemId))];
  // A transaction is one connection: run the lookups one after the other.
  const items = await loadItemRefs(t, itemIds, options);
  const { warehouses, bins } = await loadBinCheckRefs(t, binChecksOf(movements), options);
  return { items, warehouses, bins };
}

/**
 * New lines must use items and warehouses of the company that are active, and follow the bin rule
 * (`bin-rules.ts`). On an edit, the items, warehouses and bins already on the document stay allowed
 * even if deactivated since (active-reference rule).
 */
async function assertNewLineReferences(
  movements: readonly Movement[],
  refs: Refs,
  saved: readonly DocumentNetRow[] = [],
): Promise<void> {
  await assertItemWarehouseReferences(movements, refs, saved);
  const savedBins = new Set(saved.flatMap((row) => (row.binId === null ? [] : [row.binId])));
  await assertBinsWith(
    refs,
    binChecksOf(movements).map((check) => ({
      ...check,
      savedBinId: check.binId != null && savedBins.has(check.binId) ? check.binId : undefined,
    })),
  );
}

async function assertItemWarehouseReferences(
  movements: readonly Movement[],
  refs: Refs,
  saved: readonly DocumentNetRow[],
): Promise<void> {
  const savedItems = new Set(saved.map((row) => row.itemId));
  const savedWarehouses = new Set(saved.map((row) => row.warehouseId));
  const checks: ReferenceCheck[] = [];
  for (const m of movements) {
    const path = m.path ?? 'lines';
    const item = refs.items.get(m.itemId);
    const warehouse = refs.warehouses.get(m.warehouseId);
    checks.push(
      {
        path: `${path}.itemId`,
        label: 'Item',
        id: m.itemId,
        savedId: savedItems.has(m.itemId) ? m.itemId : undefined,
        load: () => Promise.resolve(item ? { isActive: item.isActive, display: item.code } : null),
      },
      {
        path: `${path}.warehouseId`,
        label: 'Warehouse',
        id: m.warehouseId,
        savedId: savedWarehouses.has(m.warehouseId) ? m.warehouseId : undefined,
        load: () =>
          Promise.resolve(
            warehouse ? { isActive: warehouse.isActive, display: warehouse.code } : null,
          ),
      },
    );
  }
  await assertActiveReferences(checks);
}

// ---------------------------------------------------------------------------------------------
// Posting

interface NetChange extends StockKey {
  milli: bigint;
  paths: Set<string>;
}

function netChanges(movements: readonly Movement[]): NetChange[] {
  const byKey = new Map<string, NetChange>();
  for (const m of movements) {
    const key = stockKeyOf(m.itemId, m.warehouseId, m.binId);
    const change = byKey.get(key) ?? {
      itemId: m.itemId,
      warehouseId: m.warehouseId,
      binId: m.binId,
      milli: 0n,
      paths: new Set<string>(),
    };
    change.milli += m.milli;
    if (m.path !== null) change.paths.add(m.path);
    byKey.set(key, change);
  }
  // Stable order: by item id, then warehouse id, then bin (no bin first), like the lock query.
  return [...byKey.entries()]
    .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))
    .map(([, change]) => change);
}

function shortageOf(change: NetChange, available: bigint, refs: Refs): StockShortage {
  const item = refs.items.get(change.itemId);
  const warehouse = refs.warehouses.get(change.warehouseId);
  const bin = change.binId === null ? undefined : refs.bins.get(change.binId);
  return {
    itemId: change.itemId,
    itemCode: item?.code ?? change.itemId,
    itemName: item?.name ?? change.itemId,
    uom: item?.uom ?? '',
    warehouseId: change.warehouseId,
    warehouseCode: warehouse?.code ?? change.warehouseId,
    warehouseName: warehouse?.name ?? change.warehouseId,
    binId: change.binId,
    binCode: change.binId === null ? null : (bin?.code ?? change.binId),
    available: milliToNumeric(available),
    requested: milliToNumeric(-change.milli),
    paths: [...change.paths],
  };
}

function ledgerRowOf(m: Movement): NewLedgerRow {
  const qty = milliToNumeric(m.milli < 0n ? -m.milli : m.milli);
  return {
    itemId: m.itemId,
    warehouseId: m.warehouseId,
    binId: m.binId,
    qtyIn: m.milli > 0n ? qty : '0',
    qtyOut: m.milli < 0n ? qty : '0',
    documentLineId: m.lineId,
    postingDate: m.postingDate,
  };
}

/**
 * Locks the affected balances, blocks negative stock (net per item + warehouse), then writes the
 * ledger rows and the new balances. Caller holds the document lock.
 */
async function applyMovements(
  t: TenantTx,
  document: DocumentRef,
  movements: readonly Movement[],
  refs: Refs,
): Promise<StockPostingResult> {
  const changes = netChanges(movements);
  await lockItemWarehouses(t, changes);
  const locked = await lockBalances(t, changes);

  const shortages: StockShortage[] = [];
  for (const change of changes) {
    const current = locked.get(stockKeyOf(change.itemId, change.warehouseId, change.binId));
    if (current === undefined) throw new Error('Stock service: balance row was not locked');
    const available = numericToMilli(current);
    if (available + change.milli < 0n) shortages.push(shortageOf(change, available, refs));
  }
  if (shortages.length > 0) throw insufficientStockError(shortages);

  await insertLedgerRows(t, document, movements.map(ledgerRowOf));

  const deltas = changes
    .filter((change) => change.milli !== 0n)
    .map((change) => ({
      itemId: change.itemId,
      warehouseId: change.warehouseId,
      binId: change.binId,
      delta: milliToNumeric(change.milli),
    }));
  let updated: Map<string, string>;
  try {
    updated = await applyBalanceDeltas(t, deltas);
  } catch (error) {
    throw translateBalanceError(error);
  }

  const balances: StockBalance[] = changes.map((change) => {
    const key = stockKeyOf(change.itemId, change.warehouseId, change.binId);
    return {
      itemId: change.itemId,
      warehouseId: change.warehouseId,
      binId: change.binId,
      qty: updated.get(key) ?? locked.get(key) ?? '0.000',
    };
  });
  return { ledgerRows: movements.length, balances };
}

// ---------------------------------------------------------------------------------------------
// Public API

/**
 * Posts a NEW document's stock (save). Must run in the transaction that saves the document.
 *
 * @throws AppError `insufficient_stock` (422) when an item + warehouse would go below zero.
 * @throws AppError `validation_failed` (400) for an invalid quantity, or an item / warehouse that
 *   is not in the company or is inactive, or a posting date after today in India.
 * @throws Error when the document already has stock posted (use `replaceStock`).
 */
export async function postStock(t: TenantTx, posting: StockPosting): Promise<StockPostingResult> {
  const document = checkDocument(posting);
  const movements = movementsOf(posting);
  await lockDocumentStock(t, document.documentType, document.documentId);
  const existing = await documentNetRows(t, document.documentType, document.documentId);
  if (existing.length > 0) {
    throw new Error(
      `Stock service: ${document.documentType} ${document.documentId} already has stock posted; use replaceStock`,
    );
  }
  if (movements.length === 0) return { ledgerRows: 0, balances: [] };
  const refs = await loadRefs(t, movements, { share: true });
  await assertNewLineReferences(movements, refs);
  return applyMovements(t, document, movements, refs);
}

/**
 * Edit: reverses the document's current stock effect and posts `posting.lines`, checked as ONE net
 * change per item + warehouse (editing a GRN's rate does not fail because part of its stock was
 * already issued). Items / warehouses already on the document stay allowed if now inactive.
 * Works for a document with nothing posted yet too.
 */
export async function replaceStock(
  t: TenantTx,
  posting: StockPosting,
): Promise<StockPostingResult> {
  const document = checkDocument(posting);
  const newMovements = movementsOf(posting);
  await lockDocumentStock(t, document.documentType, document.documentId);
  const existing = await documentNetRows(t, document.documentType, document.documentId);
  const movements = [...reversalOf(existing), ...newMovements];
  if (movements.length === 0) return { ledgerRows: 0, balances: [] };
  const refs = await loadRefs(t, movements, { share: newMovements.length > 0 });
  await assertNewLineReferences(newMovements, refs, existing);
  return applyMovements(t, document, movements, refs);
}

/**
 * Cancel / delete: reverses whatever stock effect the document still has (nothing → no rows).
 * Inactive items and warehouses are fine here, so a cancel (of a challan, for example) can put stock
 * back on one that was deactivated since. Reactivate it to use or move that stock.
 *
 * @throws AppError `insufficient_stock` (422) when the stock it brought in was already used
 *   (cancelling a GRN whose goods were already delivered).
 */
export async function reverseStock(
  t: TenantTx,
  reversal: StockReversal,
): Promise<StockPostingResult> {
  const document = checkDocument(reversal);
  await lockDocumentStock(t, document.documentType, document.documentId);
  const existing = await documentNetRows(t, document.documentType, document.documentId);
  if (existing.length === 0) return { ledgerRows: 0, balances: [] };
  const movements = reversalOf(existing);
  const refs = await loadRefs(t, movements);
  return applyMovements(t, document, movements, refs);
}

/**
 * Stock on hand (`numeric` text, 3 decimals) of an item in one warehouse (all its bins), in one
 * bin (`binId`; null = the "no bin" stock), or across all the company's warehouses when
 * `warehouseId` is left out. Not locked: for display and reports.
 */
export async function stockOnHand(
  t: TenantTx,
  filter: { itemId: string; warehouseId?: string; binId?: string | null },
): Promise<string> {
  const itemId = uuidOf(filter.itemId, 'item id');
  const warehouseId =
    filter.warehouseId === undefined ? undefined : uuidOf(filter.warehouseId, 'warehouse id');
  const binId =
    filter.binId === undefined || filter.binId === null
      ? filter.binId
      : uuidOf(filter.binId, 'bin id');
  return await sumBalance(t, { itemId, warehouseId, binId });
}
