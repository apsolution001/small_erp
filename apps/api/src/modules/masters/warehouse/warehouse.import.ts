/**
 * Excel import of warehouses (`masters.warehouse.import`). Each row is checked with
 * `warehouseInputSchema`; codes must be new in the company and appear once in the file.
 */
import { warehouseInputSchema } from '@erp/shared';
import type { SheetColumn } from '../../../core/excel/sheet-columns.js';
import { batches } from '../../../core/import/batches.js';
import { columnMap } from '../../../core/import/company-lookups.js';
import type { Importer } from '../../../core/import/importer.js';
import { validateMasterRows } from '../../../core/import/master-rows.js';
import { rowIssuesFromZod } from '../../../core/import/row-checks.js';
import { warehouses } from '../../../db/schema/index.js';
import type { WarehouseValues } from './warehouse.repo.js';

type Key = 'code' | 'name' | 'address';

const COLUMNS: readonly SheetColumn<Key>[] = [
  {
    key: 'code',
    header: 'Code',
    required: true,
    format: 'text',
    hint: 'Up to 20 characters: letters, digits, - / _. Stored in capitals.',
    example: 'WH-MAIN',
  },
  {
    key: 'name',
    header: 'Name',
    required: true,
    format: 'text',
    width: 28,
    hint: 'Up to 150 characters.',
    example: 'Main store',
  },
  {
    key: 'address',
    header: 'Address',
    required: false,
    format: 'text',
    width: 40,
    hint: 'Optional, up to 250 characters.',
    example: 'Plot 12, MIDC, Pune',
  },
];

const columnOf = columnMap({ code: 'code', name: 'name', address: 'address' });

export const warehouseImporter: Importer<Key, WarehouseValues> = {
  target: 'warehouse',
  sheetName: 'Warehouses',
  columns: COLUMNS,
  rules: [],
  entityType: 'warehouse',

  validate: (t, rows) =>
    validateMasterRows(t, rows, {
      lookup: { table: warehouses, companyId: warehouses.companyId, key: warehouses.code },
      keyColumn: 'code',
      what: 'Code',
      label: 'warehouses',
      keyOf: (values) => values.code,
      prepare: () =>
        Promise.resolve(({ rowNumber, values }, issues) => {
          const parsed = warehouseInputSchema.safeParse(values);
          if (parsed.success) return parsed.data;
          issues.push(...rowIssuesFromZod(rowNumber, parsed.error, columnOf));
          return null;
        }),
    }),

  async write(t, prepared, { scope }) {
    for (const batch of batches(prepared)) {
      await t.tx.insert(warehouses).values(
        batch.map((values) => ({
          ...values,
          companyId: t.companyId,
          createdBy: scope.userId,
          updatedBy: scope.userId,
        })),
      );
    }
    return { imported: prepared.length, records: prepared.map((v) => v.code), documents: [] };
  },
};
