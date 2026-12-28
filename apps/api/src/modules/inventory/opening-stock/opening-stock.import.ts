/**
 * Excel import of opening stock (`inventory.openingStock.import`, plus `.create` and `.post`), one
 * row per item + warehouse:
 *
 * - each row is checked with `openingStockInputSchema` (the create API's schema), with the
 *   warehouse and item referred to by CODE and resolved in the session's company only (active);
 * - the quantity may not use more decimals than the item's unit allows, and the date may not be in
 *   the future (the import posts what it creates);
 * - one row per item + warehouse in the file (opening stock is ONE start balance per item and
 *   warehouse), and none for an item that already has a posted opening stock, or any other stock
 *   movement, in that warehouse (the same rules as posting by hand);
 * - writing goes through the Opening Stock service itself: the rows are grouped by warehouse +
 *   date into documents (at most `MAX_DOCUMENT_LINES` lines each), and every document is created
 *   and POSTED (number + stock ledger IN through the core stock service), all in the import's one
 *   transaction. If anything fails, nothing is posted.
 */
import { MAX_DOCUMENT_LINES, openingStockInputSchema } from '@erp/shared';
import { and, eq, inArray, sql } from 'drizzle-orm';
import type { SheetColumn } from '../../../core/excel/sheet-columns.js';
import type { SheetRow } from '../../../core/excel/sheet-reader.js';
import { isAppError } from '../../../core/http/app-error.js';
import { batches } from '../../../core/import/batches.js';
import {
  columnMap,
  companyRefs,
  resolveRef,
  type CompanyRef,
} from '../../../core/import/company-lookups.js';
import { ImportRowsError, type Importer, type RowIssue } from '../../../core/import/importer.js';
import { lowerKey, rowIssuesFromZod } from '../../../core/import/row-checks.js';
import {
  FUTURE_POSTING_DATE_MESSAGE,
  isFuturePostingDate,
} from '../../../core/stock/posting-date.js';
import type { TenantTx } from '../../../core/tenant/with-tenant.js';
import { items, uoms, warehouses } from '../../../db/schema/index.js';
import { decimalsMessage, usedDecimals } from '../../masters/item/item.service.js';
import { itemsWithOtherMovements, postedOpeningNumbers } from './opening-stock.repo.js';
import { createOpeningStockIn, postOpeningStockIn } from './opening-stock.service.js';

type Key = 'warehouse' | 'item' | 'qty' | 'date';

/** Stands in for a reference that did not resolve (already reported on its column). */
const UNRESOLVED_ID = '00000000-0000-0000-0000-000000000000';

const COLUMNS: readonly SheetColumn<Key>[] = [
  {
    key: 'warehouse',
    header: 'Warehouse code',
    required: true,
    format: 'text',
    hint: 'The CODE of an active warehouse of your company (Masters → Warehouses).',
    example: 'WH-MAIN',
  },
  {
    key: 'item',
    header: 'Item code',
    required: true,
    format: 'text',
    hint: 'The CODE of an active item of your company (Masters → Items).',
    example: 'RM-0001',
  },
  {
    key: 'qty',
    header: 'Quantity',
    required: true,
    format: 'general',
    hint: "Stock on hand at the start, in the item's unit: above 0, no more decimals than the unit allows.",
    example: '1250.5',
  },
  {
    key: 'date',
    header: 'Opening date',
    required: true,
    format: 'date',
    hint: 'The date of the opening balance: a date cell, or text as YYYY-MM-DD or DD-MM-YYYY.',
    example: '2026-04-01',
  },
];

const columnOf = columnMap({
  documentDate: 'date',
  warehouseId: 'warehouse',
  lines: 'item',
  'lines.0.itemId': 'item',
  'lines.0.qty': 'qty',
});

/**
 * `YYYY-MM-DD` of a date cell's text: ISO as is; `DD-MM-YYYY`, `DD/MM/YYYY` or `DD.MM.YYYY`
 * (Indian order) rewritten. Anything else as typed, so the schema refuses it.
 */
export function openingDateOf(text: string): string {
  const value = text.trim();
  const indian = /^(\d{1,2})[-/.](\d{1,2})[-/.](\d{4})$/.exec(value);
  if (!indian) return value;
  const [, day = '', month = '', year = ''] = indian;
  return `${year}-${month.padStart(2, '0')}-${day.padStart(2, '0')}`;
}

interface ItemRef extends CompanyRef {
  readonly uomCode: string;
  readonly uomDecimals: number;
}

export interface OpeningStockImportRow {
  readonly row: number;
  readonly documentDate: string;
  readonly warehouseId: string;
  readonly warehouseCode: string;
  readonly itemId: string;
  readonly itemCode: string;
  readonly qty: string;
}

function loadWarehouses(t: TenantTx, rows: readonly SheetRow<Key>[]) {
  return companyRefs(
    t,
    {
      table: warehouses,
      companyId: warehouses.companyId,
      key: warehouses.code,
      id: warehouses.id,
      isActive: warehouses.isActive,
    },
    rows.map((row) => row.values.warehouse),
  );
}

/** The company's items named in the file (any status) with their unit, by lower-cased code. */
async function loadItems(
  t: TenantTx,
  rows: readonly SheetRow<Key>[],
): Promise<Map<string, ItemRef>> {
  const codes = [...new Set(rows.map((r) => lowerKey(r.values.item)).filter((c) => c !== ''))];
  const found = new Map<string, ItemRef>();
  for (const part of batches(codes, 1000)) {
    const rowsFound = await t.tx
      .select({
        id: items.id,
        display: items.code,
        isActive: items.isActive,
        uomCode: uoms.code,
        uomDecimals: uoms.decimals,
      })
      .from(items)
      .innerJoin(uoms, and(eq(uoms.id, items.uomId), eq(uoms.companyId, items.companyId)))
      .where(and(eq(items.companyId, t.companyId), inArray(sql`lower(${items.code})`, part)));
    for (const item of rowsFound) found.set(lowerKey(item.display), item);
  }
  return found;
}

/** Rows by key, keys in first-appearance order. */
function groupBy<T>(rows: readonly T[], keyOf: (row: T) => string): Map<string, T[]> {
  const groups = new Map<string, T[]>();
  for (const row of rows) {
    const key = keyOf(row);
    const group = groups.get(key);
    if (group) group.push(row);
    else groups.set(key, [row]);
  }
  return groups;
}

/** One row: references, the shared schema, the unit's decimals. Null when invalid. */
function parseRow(
  { rowNumber, values: v }: SheetRow<Key>,
  refs: { warehouses: Map<string, CompanyRef>; items: Map<string, ItemRef> },
  issues: RowIssue[],
): OpeningStockImportRow | null {
  const rowIssues: RowIssue[] = [];
  const warehouse = resolveRef(
    refs.warehouses,
    v.warehouse,
    {
      row: rowNumber,
      column: 'warehouse',
      label: 'Warehouse',
      addFirst: 'add it under Warehouses',
    },
    rowIssues,
  );
  const item = resolveRef(
    refs.items,
    v.item,
    { row: rowNumber, column: 'item', label: 'Item', addFirst: 'add it under Items' },
    rowIssues,
  ) as ItemRef | null;
  const parsed = openingStockInputSchema.safeParse({
    documentDate: openingDateOf(v.date),
    warehouseId: warehouse?.id ?? UNRESOLVED_ID,
    lines: [{ itemId: item?.id ?? UNRESOLVED_ID, qty: v.qty }],
  });
  if (!parsed.success) {
    issues.push(...rowIssues, ...rowIssuesFromZod(rowNumber, parsed.error, columnOf));
    return null;
  }
  const line = parsed.data.lines[0];
  if (item && line && usedDecimals(line.qty) > item.uomDecimals) {
    rowIssues.push({
      row: rowNumber,
      column: 'qty',
      message: decimalsMessage(item.uomCode, item.uomDecimals),
    });
  }
  if (isFuturePostingDate(parsed.data.documentDate)) {
    rowIssues.push({ row: rowNumber, column: 'date', message: FUTURE_POSTING_DATE_MESSAGE });
  }
  if (rowIssues.length > 0 || !warehouse || !item || !line) {
    issues.push(...rowIssues);
    return null;
  }
  return {
    row: rowNumber,
    documentDate: parsed.data.documentDate,
    warehouseId: warehouse.id,
    warehouseCode: warehouse.display,
    itemId: item.id,
    itemCode: item.display,
    qty: line.qty,
  };
}

/** A second row for the same item + warehouse is an error on its Item code. */
function duplicateLines(rows: readonly OpeningStockImportRow[]): RowIssue[] {
  const first = new Map<string, number>();
  const issues: RowIssue[] = [];
  for (const row of rows) {
    const key = `${row.warehouseId}|${row.itemId}`;
    const earlier = first.get(key);
    if (earlier === undefined) {
      first.set(key, row.row);
    } else {
      issues.push({
        row: row.row,
        column: 'item',
        message: `${row.itemCode} in ${row.warehouseCode} is also on row ${String(earlier)}. Use one row per item and warehouse.`,
      });
    }
  }
  return issues;
}

/** Items that already have opening stock, or other stock movements, in the row's warehouse. */
async function alreadyStocked(
  t: TenantTx,
  rows: readonly OpeningStockImportRow[],
): Promise<RowIssue[]> {
  const byWarehouse = groupBy(rows, (row) => row.warehouseId);
  const issues: RowIssue[] = [];
  for (const [warehouseId, inWarehouse] of byWarehouse) {
    const itemIds = [...new Set(inWarehouse.map((row) => row.itemId))];
    const posted = await postedOpeningNumbers(t, warehouseId, itemIds, UNRESOLVED_ID);
    const moved = await itemsWithOtherMovements(t, warehouseId, itemIds);
    for (const row of inWarehouse) {
      const number = posted.get(row.itemId);
      if (number !== undefined) {
        issues.push({
          row: row.row,
          column: 'item',
          message: `${row.itemCode} already has opening stock in ${row.warehouseCode} (${number}). Cancel that one first, or use a stock adjustment.`,
        });
      } else if (moved.has(row.itemId)) {
        issues.push({
          row: row.row,
          column: 'item',
          message: `${row.itemCode} already has stock movements in ${row.warehouseCode}. Opening stock must come first; use a stock adjustment instead.`,
        });
      }
    }
  }
  return issues;
}

/** Rows grouped into documents: one per warehouse + date, at most `MAX_DOCUMENT_LINES` lines. */
export function toDocuments(rows: readonly OpeningStockImportRow[]): OpeningStockImportRow[][] {
  const groups = groupBy(rows, (row) => `${row.warehouseId}|${row.documentDate}`);
  return [...groups.values()].flatMap((group) => batches(group, MAX_DOCUMENT_LINES));
}

/**
 * A rule the posting itself enforces (a race with another user: an item deactivated or stocked
 * meanwhile) names `lines.<n>…`; it becomes an issue on that document's row.
 */
function postingIssues(error: unknown, document: readonly OpeningStockImportRow[]): RowIssue[] {
  if (!isAppError(error)) return [];
  const fields = Array.isArray(error.details?.fields)
    ? (error.details.fields as { path?: unknown; message?: unknown }[])
    : [];
  const issues = fields.map((field) => {
    const index = /^lines\.(\d+)/.exec(typeof field.path === 'string' ? field.path : '')?.[1];
    const row = index === undefined ? undefined : document[Number(index)];
    return {
      row: row?.row ?? document[0]?.row ?? null,
      column: 'item',
      message: typeof field.message === 'string' ? field.message : error.message,
    };
  });
  return issues.length > 0
    ? issues
    : [{ row: document[0]?.row ?? null, column: null, message: error.message }];
}

export const openingStockImporter: Importer<Key, OpeningStockImportRow> = {
  target: 'openingStock',
  sheetName: 'Opening stock',
  columns: COLUMNS,
  rules: [
    'One row per item and warehouse. Rows with the same warehouse and date become one Opening Stock document, posted at once (stock is added).',
    'An item that already has opening stock or any stock movement in that warehouse cannot be imported there; use a stock adjustment.',
  ],
  entityType: 'openingStock',
  // Every imported document is created AND posted, so both rights are needed too.
  alsoRequires: ['inventory.openingStock.create', 'inventory.openingStock.post'],

  async validate(t, rows) {
    const refs = { warehouses: await loadWarehouses(t, rows), items: await loadItems(t, rows) };
    const issues: RowIssue[] = [];
    const prepared: OpeningStockImportRow[] = [];
    for (const row of rows) {
      const parsed = parseRow(row, refs, issues);
      if (parsed) prepared.push(parsed);
    }
    const duplicates = duplicateLines(prepared);
    const flagged = new Set(duplicates.map((issue) => issue.row));
    issues.push(
      ...duplicates,
      ...(await alreadyStocked(
        t,
        prepared.filter((row) => !flagged.has(row.row)),
      )),
    );
    return { issues, prepared };
  },

  async write(t, prepared, { scope, fileName }) {
    const numbers: string[] = [];
    for (const document of toDocuments(prepared)) {
      const [head] = document;
      if (!head) continue;
      try {
        const id = await createOpeningStockIn(t, scope, {
          documentDate: head.documentDate,
          warehouseId: head.warehouseId,
          notes: `Imported from Excel: ${fileName}`,
          // No bin column yet: a warehouse that uses bins is refused (bin required) per row.
          lines: document.map((row) => ({ itemId: row.itemId, binId: null, qty: row.qty })),
        });
        numbers.push(await postOpeningStockIn(t, scope, id));
      } catch (error) {
        const issues = postingIssues(error, document);
        if (issues.length > 0 && isAppError(error)) throw new ImportRowsError(issues);
        throw error;
      }
    }
    return { imported: prepared.length, records: [], documents: numbers };
  },
};
