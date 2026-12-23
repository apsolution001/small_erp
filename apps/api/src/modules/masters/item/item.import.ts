/**
 * Excel import of items (`masters.item.import`). Each row becomes the body the create API takes
 * and is checked with `itemInputSchema`, plus the item service's own rules (`gstIssues`,
 * `quantityIssues`, `stockLevelIssues`, `secondUnitIssues`). The units, default supplier and default
 * warehouse are referred to by CODE and must be active records of the session's company. Item type, GST rate and tax type are fixed
 * backend lists (dropdowns in the template). Codes and barcodes must be new in the company and
 * appear once in the file.
 *
 * Every column added after the first template is optional, so files made from an older template
 * (without those columns) still import: a missing column reads as blank.
 */
import { CURRENT_GST_RATES, ITEM_TAX_TYPES, ITEM_TYPES, itemInputSchema } from '@erp/shared';
import { and, eq, inArray, sql } from 'drizzle-orm';
import type { SheetColumn } from '../../../core/excel/sheet-columns.js';
import type { SheetRow } from '../../../core/excel/sheet-reader.js';
import { batches } from '../../../core/import/batches.js';
import {
  columnMap,
  companyRefs,
  existingKeys,
  resolveRef,
  type CompanyRef,
} from '../../../core/import/company-lookups.js';
import type { Importer, RowIssue } from '../../../core/import/importer.js';
import { validateMasterRows } from '../../../core/import/master-rows.js';
import {
  duplicateIssues,
  lowerKey,
  parseYesNo,
  rowIssuesFromFields,
  rowIssuesFromZod,
} from '../../../core/import/row-checks.js';
import type { TenantTx } from '../../../core/tenant/with-tenant.js';
import { items, suppliers, uoms, warehouses } from '../../../db/schema/index.js';
import type { ItemValues } from './item.repo.js';
import { gstIssues, quantityIssues, secondUnitIssues, stockLevelIssues } from './item.service.js';

type Key =
  | 'code'
  | 'name'
  | 'itemType'
  | 'isSales'
  | 'isPurchase'
  | 'uom'
  | 'hsnCode'
  | 'gstRate'
  | 'salePrice'
  | 'purchasePrice'
  | 'reorderLevel'
  | 'maxStockLevel'
  | 'description'
  | 'taxType'
  | 'minOrderQty'
  | 'defaultSupplier'
  | 'leadTimeDays'
  | 'defaultWarehouse'
  | 'brand'
  | 'partNumber'
  | 'size'
  | 'materialGrade'
  | 'weightPerUnit'
  | 'barcode'
  | 'secondUom'
  | 'secondUomFactor';

const ITEM_TYPE_CODES = Object.keys(ITEM_TYPES);
const TAX_TYPE_LABELS = Object.values(ITEM_TAX_TYPES);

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
    key: 'isSales',
    header: 'Sales item',
    required: false,
    format: 'text',
    list: ['Yes', 'No'],
    hint: 'Optional (blank = Yes). Yes: the item can be chosen on a sales order.',
    example: 'Yes',
  },
  {
    key: 'isPurchase',
    header: 'Purchase item',
    required: false,
    format: 'text',
    list: ['Yes', 'No'],
    hint: 'Optional (blank = Yes). Yes: the item can be chosen on a purchase order.',
    example: 'Yes',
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
    list: CURRENT_GST_RATES.map(String),
    hint: `GST percent: one of ${CURRENT_GST_RATES.join(', ')}. Pick from the list.`,
    example: '18',
  },
  {
    key: 'taxType',
    header: 'Tax type',
    required: false,
    format: 'text',
    list: TAX_TYPE_LABELS,
    hint: `Optional (blank = Taxable): ${TAX_TYPE_LABELS.join(', ')}. Every type but Taxable needs a GST rate of 0.`,
    example: 'Taxable',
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
    key: 'maxStockLevel',
    header: 'Maximum stock level',
    required: false,
    format: 'general',
    hint: 'Optional (blank = 0, none). In the unit; not lower than the reorder level; no more decimals than the unit allows.',
    example: '2000',
  },
  {
    key: 'minOrderQty',
    header: 'Minimum order quantity',
    required: false,
    format: 'general',
    hint: 'Optional (blank = 0, none). Smallest quantity worth ordering, in the unit; no more decimals than the unit allows.',
    example: '100',
  },
  {
    key: 'defaultSupplier',
    header: 'Default supplier',
    required: false,
    format: 'text',
    hint: 'Optional. The CODE of an active supplier of your company (Masters → Suppliers).',
    example: 'SUP-0001',
  },
  {
    key: 'leadTimeDays',
    header: 'Delivery days from supplier',
    required: false,
    format: 'general',
    hint: 'Optional (blank = 0, not set). Whole days, 0 to 365.',
    example: '7',
  },
  {
    key: 'defaultWarehouse',
    header: 'Default warehouse',
    required: false,
    format: 'text',
    hint: 'Optional. The CODE of an active warehouse of your company (Masters → Warehouses).',
    example: 'WH-0001',
  },
  {
    key: 'brand',
    header: 'Brand',
    required: false,
    format: 'text',
    hint: 'Optional, up to 80 characters.',
    example: 'Tata',
  },
  {
    key: 'partNumber',
    header: 'Part number',
    required: false,
    format: 'text',
    hint: 'Optional, up to 60 characters.',
    example: 'RB-12-2062',
  },
  {
    key: 'size',
    header: 'Size / specification',
    required: false,
    format: 'text',
    hint: 'Optional, up to 100 characters.',
    example: '12 mm x 6 m',
  },
  {
    key: 'materialGrade',
    header: 'Material grade',
    required: false,
    format: 'text',
    hint: 'Optional, up to 60 characters.',
    example: 'E250',
  },
  {
    key: 'weightPerUnit',
    header: 'Weight per unit (kg)',
    required: false,
    format: 'general',
    hint: 'Optional (blank = 0, not set). Kilograms of one unit, up to 3 decimals. For information only.',
    example: '1',
  },
  {
    key: 'barcode',
    header: 'Barcode',
    required: false,
    format: 'text',
    hint: 'Optional, up to 50 characters. Must not be used by another item.',
    example: '8901234567894',
  },
  {
    key: 'secondUom',
    header: 'Second unit',
    required: false,
    format: 'text',
    hint: 'Optional. The CODE of another active unit the item is bought or sold in, e.g. BOX. Stock stays in the unit.',
    example: 'BOX',
  },
  {
    key: 'secondUomFactor',
    header: 'Main units in second unit',
    required: false,
    format: 'general',
    hint: 'Needed with a second unit: how many units one second unit holds, e.g. 12. No more decimals than the unit allows.',
    example: '12',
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
  isSales: 'isSales',
  isPurchase: 'isPurchase',
  uomId: 'uom',
  hsnCode: 'hsnCode',
  gstRate: 'gstRate',
  salePrice: 'salePrice',
  purchasePrice: 'purchasePrice',
  reorderLevel: 'reorderLevel',
  maxStockLevel: 'maxStockLevel',
  description: 'description',
  taxType: 'taxType',
  defaultSupplierId: 'defaultSupplier',
  minOrderQty: 'minOrderQty',
  leadTimeDays: 'leadTimeDays',
  defaultWarehouseId: 'defaultWarehouse',
  brand: 'brand',
  partNumber: 'partNumber',
  size: 'size',
  materialGrade: 'materialGrade',
  weightPerUnit: 'weightPerUnit',
  barcode: 'barcode',
  secondUomId: 'secondUom',
  secondUomFactor: 'secondUomFactor',
});

/** A fixed list by lower-cased code AND label, to its code. */
function codeByText(list: Readonly<Record<string, string>>): ReadonlyMap<string, string> {
  return new Map(
    Object.entries(list).flatMap(([code, label]) => [
      [code.toLowerCase(), code],
      [label.toLowerCase(), code],
    ]),
  );
}

const TYPE_BY_TEXT = codeByText(ITEM_TYPES);
const TAX_TYPE_BY_TEXT = codeByText(ITEM_TAX_TYPES);

/** `RM` / `fg` / `Raw material` → the type code; anything else as typed (the schema refuses it). */
export function itemTypeOf(text: string): string {
  return TYPE_BY_TEXT.get(lowerKey(text)) ?? text.trim();
}

/** `Nil-rated` / `nil_rated` → the tax type code; anything else as typed (the schema refuses it). */
function taxTypeOf(text: string): string {
  return TAX_TYPE_BY_TEXT.get(lowerKey(text)) ?? text.trim();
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
  const typed = rows.flatMap((row) => [lowerKey(row.values.uom), lowerKey(row.values.secondUom)]);
  const codes = [...new Set(typed.filter((code) => code !== ''))];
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

/** The company's records the file refers to, by lower-cased code (any status). */
interface ItemRefs {
  readonly units: ReadonlyMap<string, UnitRef>;
  readonly suppliers: ReadonlyMap<string, CompanyRef>;
  readonly warehouses: ReadonlyMap<string, CompanyRef>;
}

async function loadRefs(t: TenantTx, rows: readonly SheetRow<Key>[]): Promise<ItemRefs> {
  return {
    units: await loadUnits(t, rows),
    suppliers: await companyRefs(
      t,
      {
        table: suppliers,
        companyId: suppliers.companyId,
        key: suppliers.code,
        id: suppliers.id,
        isActive: suppliers.isActive,
      },
      rows.map((row) => row.values.defaultSupplier),
    ),
    warehouses: await companyRefs(
      t,
      {
        table: warehouses,
        companyId: warehouses.companyId,
        key: warehouses.code,
        id: warehouses.id,
        isActive: warehouses.isActive,
      },
      rows.map((row) => row.values.defaultWarehouse),
    ),
  };
}

/** The records one row refers to; an unknown or inactive one is null plus an issue. */
function rowRefs(refs: ItemRefs, { rowNumber: row, values: v }: SheetRow<Key>, issues: RowIssue[]) {
  return {
    unit: resolveRef(
      refs.units,
      v.uom,
      { row, column: 'uom', label: 'Unit', addFirst: 'add it under Units' },
      issues,
    ) as UnitRef | null,
    secondUnit: resolveRef(
      refs.units,
      v.secondUom,
      { row, column: 'secondUom', label: 'Unit', addFirst: 'add it under Units' },
      issues,
    ),
    supplier: resolveRef(
      refs.suppliers,
      v.defaultSupplier,
      { row, column: 'defaultSupplier', label: 'Supplier', addFirst: 'add it under Suppliers' },
      issues,
    ),
    warehouse: resolveRef(
      refs.warehouses,
      v.defaultWarehouse,
      { row, column: 'defaultWarehouse', label: 'Warehouse', addFirst: 'add it under Warehouses' },
      issues,
    ),
  };
}

/** Stand-ins for a unit already reported on its own column (they differ from each other). */
const UNUSABLE_UNIT = '00000000-0000-0000-0000-000000000000';
const UNUSABLE_SECOND_UNIT = 'ffffffff-ffff-ffff-ffff-ffffffffffff';

/** The second unit and its factor as the create API takes them (blank = none). */
function secondUnitInput(v: SheetRow<Key>['values'], secondUnit: CompanyRef | null) {
  return {
    secondUomId: secondUnit?.id ?? (v.secondUom.trim() === '' ? null : UNUSABLE_SECOND_UNIT),
    secondUomFactor: v.secondUomFactor,
  };
}

/** The item service's own rules of a row (those that need the unit only when it is usable). */
function ruleIssues(values: ItemValues, unitRef: UnitRef | null) {
  const unitFree = [...gstIssues(values), ...stockLevelIssues(values)];
  if (!unitRef) return unitFree;
  const unit = { code: unitRef.display, decimals: unitRef.decimals };
  return [...unitFree, ...quantityIssues(values, unit), ...secondUnitIssues(values, unit)];
}

/** A Yes / No column where blank means Yes; any other text is an issue (and reads as Yes). */
function yesByDefault(
  row: SheetRow<Key>,
  column: 'isSales' | 'isPurchase',
  issues: RowIssue[],
): boolean {
  const answer = parseYesNo(row.values[column], true);
  if (answer === null) issues.push({ row: row.rowNumber, column, message: 'Use Yes or No.' });
  return answer ?? true;
}

/** One row → the values the create API would save; null (with its issues) when it is invalid. */
function parseItemRow(refs: ItemRefs, row: SheetRow<Key>, issues: RowIssue[]): ItemValues | null {
  const { rowNumber, values: v } = row;
  const rowIssues: RowIssue[] = [];
  const { unit, secondUnit, supplier, warehouse } = rowRefs(refs, row, rowIssues);
  const parsed = itemInputSchema.safeParse({
    code: v.code,
    name: v.name,
    itemType: itemTypeOf(v.itemType),
    isSales: yesByDefault(row, 'isSales', rowIssues),
    isPurchase: yesByDefault(row, 'isPurchase', rowIssues),
    uomId: unit?.id ?? UNUSABLE_UNIT,
    hsnCode: v.hsnCode,
    gstRate: gstText(v.gstRate),
    salePrice: orDefault(v.salePrice),
    purchasePrice: orDefault(v.purchasePrice),
    reorderLevel: orDefault(v.reorderLevel),
    maxStockLevel: orDefault(v.maxStockLevel),
    description: v.description,
    taxType: orDefault(taxTypeOf(v.taxType)),
    defaultSupplierId: supplier?.id ?? null,
    minOrderQty: orDefault(v.minOrderQty),
    leadTimeDays: orDefault(v.leadTimeDays),
    defaultWarehouseId: warehouse?.id ?? null,
    brand: v.brand,
    partNumber: v.partNumber,
    size: v.size,
    materialGrade: v.materialGrade,
    weightPerUnit: orDefault(v.weightPerUnit),
    barcode: v.barcode,
    ...secondUnitInput(v, secondUnit),
  });
  if (!parsed.success) {
    issues.push(...rowIssues, ...rowIssuesFromZod(rowNumber, parsed.error, columnOf));
    return null;
  }
  rowIssues.push(...rowIssuesFromFields(rowNumber, ruleIssues(parsed.data, unit), columnOf));
  if (rowIssues.length > 0) {
    issues.push(...rowIssues);
    return null;
  }
  return parsed.data;
}

/** Barcodes already used by an item of the company, or repeated in the file. Blank is fine. */
async function barcodeIssues(t: TenantTx, rows: readonly SheetRow<Key>[]): Promise<RowIssue[]> {
  const barcodes = rows.map((row) => ({
    row: row.rowNumber,
    key: lowerKey(row.values.barcode),
    display: row.values.barcode.trim(),
  }));
  const taken = await existingKeys(
    t,
    { table: items, companyId: items.companyId, key: items.barcode },
    barcodes.map((barcode) => barcode.key),
  );
  const used = barcodes
    .filter((barcode) => taken.has(barcode.key))
    .map(({ row, display }) => ({
      row,
      column: 'barcode',
      message: `Barcode ${display} is already used by another item. Use a different barcode.`,
    }));
  return [...used, ...duplicateIssues(barcodes, 'barcode', 'Barcode')];
}

export const itemImporter: Importer<Key, ItemValues> = {
  target: 'item',
  sheetName: 'Items',
  columns: COLUMNS,
  rules: [
    'The unit and the second unit are typed by their codes and must already exist (active) in Masters → Units.',
    'The default supplier and default warehouse are typed by their codes and must already exist (active).',
  ],
  entityType: 'item',

  async validate(t, rows) {
    const { issues, prepared } = await validateMasterRows<Key, ItemValues>(t, rows, {
      lookup: { table: items, companyId: items.companyId, key: items.code },
      keyColumn: 'code',
      what: 'Code',
      label: 'items',
      keyOf: (values) => values.code,
      prepare: async (tx, all) => {
        const refs = await loadRefs(tx, all);
        return (row, rowIssues) => parseItemRow(refs, row, rowIssues);
      },
    });
    return { issues: [...issues, ...(await barcodeIssues(t, rows))], prepared };
  },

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
