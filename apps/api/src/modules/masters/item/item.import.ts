/**
 * Excel import of items (`masters.item.import`). Each row becomes the body the create API takes
 * and is checked with `itemInputSchema`, plus the service's unit rules: the unit is referred to by
 * CODE and must be an active unit of the session's company, and the reorder level may not use more
 * decimals than that unit allows. Item type and GST rate are fixed backend lists (dropdowns in the
 * template). Codes must be new in the company and appear once in the file.
 */
import { GST_RATES, ITEM_TYPES, itemInputSchema } from '@erp/shared';
import { and, eq, inArray, sql } from 'drizzle-orm';
import type { SheetColumn } from '../../../core/excel/sheet-columns.js';
import type { SheetRow } from '../../../core/excel/sheet-reader.js';
import { batches } from '../../../core/import/batches.js';
import { columnMap, resolveRef, type CompanyRef } from '../../../core/import/company-lookups.js';
import type { Importer, RowIssue } from '../../../core/import/importer.js';
import { validateMasterRows } from '../../../core/import/master-rows.js';
import { lowerKey, rowIssuesFromZod } from '../../../core/import/row-checks.js';
import type { TenantTx } from '../../../core/tenant/with-tenant.js';
import { items, uoms } from '../../../db/schema/index.js';
import type { ItemValues } from './item.repo.js';
import { decimalsMessage, usedDecimals } from './item.service.js';

type Key =
  | 'code'
  | 'name'
  | 'itemType'
  | 'uom'
  | 'hsnCode'
  | 'gstRate'
  | 'salePrice'
  | 'purchasePrice'
  | 'reorderLevel'
  | 'description';

const ITEM_TYPE_CODES = Object.keys(ITEM_TYPES);

const COLUMNS: readonly SheetColumn<Key>[] = [
  {
    key: 'code',
    header: 'Code',
    required: true,
    format: 'text',
    hint: 'Up to 20 characters: letters, digits, - / _. Stored in capitals. Must be new.',
    example: 'RM-0001',
  },
  {
    key: 'name',
    header: 'Name',
    required: true,
    format: 'text',
    width: 30,
    hint: 'Up to 150 characters.',
    example: 'MS round bar 12 mm',
  },
  {
    key: 'itemType',
    header: 'Item type',
    required: true,
    format: 'text',
    list: ITEM_TYPE_CODES,
    hint: 'RM (raw material), FG (finished good) or SCRAP. Pick from the list.',
    example: 'RM',
  },
  {
    key: 'uom',
    header: 'Unit',
    required: true,
    format: 'text',
    hint: 'The CODE of an active unit of your company (Masters → Units), e.g. KG or NOS.',
    example: 'KG',
  },
  {
    key: 'hsnCode',
    header: 'HSN code',
    required: false,
    format: 'text',
    hint: 'Optional. 4, 6 or 8 digits.',
    example: '7214',
  },
  {
    key: 'gstRate',
    header: 'GST rate',
    required: true,
    format: 'general',
    list: GST_RATES.map(String),
    hint: `GST percent: one of ${GST_RATES.join(', ')}. Pick from the list.`,
    example: '18',
  },
  {
    key: 'salePrice',
    header: 'Sale price',
    required: false,
    format: 'general',
    hint: 'Optional (blank = 0). Up to 2 decimals.',
    example: '85.50',
  },
  {
    key: 'purchasePrice',
    header: 'Purchase price',
    required: false,
    format: 'general',
    hint: 'Optional (blank = 0). Up to 2 decimals.',
    example: '72',
  },
  {
    key: 'reorderLevel',
    header: 'Reorder level',
    required: false,
    format: 'general',
    hint: 'Optional (blank = 0). Low-stock alert level, in the unit; no more decimals than the unit allows.',
    example: '500',
  },
  {
    key: 'description',
    header: 'Description',
    required: false,
    format: 'text',
    width: 36,
    hint: 'Optional, up to 500 characters.',
    example: 'IS 2062 grade',
  },
];

const columnOf = columnMap({
  code: 'code',
  name: 'name',
  itemType: 'itemType',
  uomId: 'uom',
  hsnCode: 'hsnCode',
  gstRate: 'gstRate',
  salePrice: 'salePrice',
  purchasePrice: 'purchasePrice',
  reorderLevel: 'reorderLevel',
  description: 'description',
});

const TYPE_BY_TEXT = new Map<string, string>(
  Object.entries(ITEM_TYPES).flatMap(([code, label]) => [
    [code.toLowerCase(), code],
    [label.toLowerCase(), code],
  ]),
);

/** `RM` / `fg` / `Raw material` → the type code; anything else as typed (the schema refuses it). */
export function itemTypeOf(text: string): string {
  return TYPE_BY_TEXT.get(lowerKey(text)) ?? text.trim();
}

/** `18%` → `18`. */
function gstText(text: string): string {
  return text.trim().replace(/\s*%$/, '');
}

/** Blank → undefined, so the shared schema's default (`'0'`) applies, as in the form. */
function orDefault(text: string): string | undefined {
  return text.trim() === '' ? undefined : text;
}

interface UnitRef extends CompanyRef {
  readonly decimals: number;
}

/** The company's units named in the file (any status), by lower-cased code. */
async function loadUnits(
  t: TenantTx,
  rows: readonly SheetRow<Key>[],
): Promise<Map<string, UnitRef>> {
  const codes = [...new Set(rows.map((row) => lowerKey(row.values.uom)).filter((c) => c !== ''))];
  const found = new Map<string, UnitRef>();
  for (const part of batches(codes, 1000)) {
    const rowsFound = await t.tx
      .select({ id: uoms.id, display: uoms.code, isActive: uoms.isActive, decimals: uoms.decimals })
      .from(uoms)
      .where(and(eq(uoms.companyId, t.companyId), inArray(sql`lower(${uoms.code})`, part)));
    for (const unit of rowsFound) found.set(lowerKey(unit.display), unit);
  }
  return found;
}

export const itemImporter: Importer<Key, ItemValues> = {
  target: 'item',
  sheetName: 'Items',
  columns: COLUMNS,
  rules: ['The unit is typed by its code and must already exist (active) in Masters → Units.'],
  entityType: 'item',

  validate: (t, rows) =>
    validateMasterRows(t, rows, {
      lookup: { table: items, companyId: items.companyId, key: items.code },
      keyColumn: 'code',
      what: 'Code',
      label: 'items',
      keyOf: (values) => values.code,
      prepare: async (tx, all) => {
        const units = await loadUnits(tx, all);
        return ({ rowNumber, values: v }, issues) => {
          const rowIssues: RowIssue[] = [];
          const unit = resolveRef(
            units,
            v.uom,
            { row: rowNumber, column: 'uom', label: 'Unit', addFirst: 'add it under Units' },
            rowIssues,
          ) as UnitRef | null;
          const parsed = itemInputSchema.safeParse({
            code: v.code,
            name: v.name,
            itemType: itemTypeOf(v.itemType),
            // A missing or unusable unit is already reported on the Unit column.
            uomId: unit?.id ?? '00000000-0000-0000-0000-000000000000',
            hsnCode: v.hsnCode,
            gstRate: gstText(v.gstRate),
            salePrice: orDefault(v.salePrice),
            purchasePrice: orDefault(v.purchasePrice),
            reorderLevel: orDefault(v.reorderLevel),
            description: v.description,
          });
          if (!parsed.success) {
            issues.push(...rowIssues, ...rowIssuesFromZod(rowNumber, parsed.error, columnOf));
            return null;
          }
          if (unit && usedDecimals(parsed.data.reorderLevel) > unit.decimals) {
            rowIssues.push({
              row: rowNumber,
              column: 'reorderLevel',
              message: decimalsMessage(unit.display, unit.decimals),
            });
          }
          if (rowIssues.length > 0) {
            issues.push(...rowIssues);
            return null;
          }
          return parsed.data;
        };
      },
    }),

  async write(t, prepared, { scope }) {
    for (const batch of batches(prepared)) {
      await t.tx.insert(items).values(
        batch.map((values) => ({
          ...values,
          gstRate: String(values.gstRate),
          companyId: t.companyId,
          createdBy: scope.userId,
          updatedBy: scope.userId,
        })),
      );
    }
    return { imported: prepared.length, records: prepared.map((v) => v.code), documents: [] };
  },
};
