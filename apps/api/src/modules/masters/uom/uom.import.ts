/**
 * Excel import of units (`masters.uom.import`). Each row is checked with `uomInputSchema`, the
 * create API's schema; codes must be new in the company and appear once in the file.
 */
import { uomInputSchema } from '@erp/shared';
import type { SheetColumn } from '../../../core/excel/sheet-columns.js';
import { batches } from '../../../core/import/batches.js';
import { columnMap } from '../../../core/import/company-lookups.js';
import type { Importer } from '../../../core/import/importer.js';
import { validateMasterRows } from '../../../core/import/master-rows.js';
import { rowIssuesFromZod } from '../../../core/import/row-checks.js';
import { uoms } from '../../../db/schema/index.js';
import type { UomValues } from './uom.repo.js';

type Key = 'code' | 'name' | 'decimals';

const COLUMNS: readonly SheetColumn<Key>[] = [
  {
    key: 'code',
    header: 'Code',
    required: true,
    format: 'text',
    hint: 'The unit symbol, up to 10 characters: letters, digits, - / _. Stored in capitals.',
    example: 'KG',
  },
  {
    key: 'name',
    header: 'Name',
    required: true,
    format: 'text',
    width: 28,
    hint: 'Full name of the unit, up to 60 characters.',
    example: 'Kilogram',
  },
  {
    key: 'decimals',
    header: 'Decimals',
    required: true,
    format: 'general',
    list: ['0', '1', '2', '3'],
    hint: 'How many decimals a quantity in this unit may have: 0 to 3 (NOS 0, KG 3).',
    example: '3',
  },
];

const columnOf = columnMap({ code: 'code', name: 'name', decimals: 'decimals' });

export const uomImporter: Importer<Key, UomValues> = {
  target: 'uom',
  sheetName: 'Units',
  columns: COLUMNS,
  rules: [],
  entityType: 'uom',

  validate: (t, rows) =>
    validateMasterRows(t, rows, {
      lookup: { table: uoms, companyId: uoms.companyId, key: uoms.code },
      keyColumn: 'code',
      what: 'Code',
      label: 'units',
      keyOf: (values) => values.code,
      prepare: () =>
        Promise.resolve(({ rowNumber, values }, issues) => {
          const parsed = uomInputSchema.safeParse(values);
          if (parsed.success) return parsed.data;
          issues.push(...rowIssuesFromZod(rowNumber, parsed.error, columnOf));
          return null;
        }),
    }),

  async write(t, prepared, { scope }) {
    for (const batch of batches(prepared)) {
      await t.tx.insert(uoms).values(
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
