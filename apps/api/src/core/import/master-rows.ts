/**
 * The validation every master import shares: each row parsed by the master's own rules
 * (`parseRow`: the shared schema + references + cross-field rules), and its unique key (code, or
 * name for payment terms) new in the company and used once in the file.
 *
 *   validate: (t, rows) => validateMasterRows(t, rows, {
 *     lookup: { table: uoms, companyId: uoms.companyId, key: uoms.code },
 *     keyColumn: 'code', what: 'Code', label: 'units',
 *     prepare: async () => (row, issues) => parse(row, issues),
 *     keyOf: (values) => values.code,
 *   })
 */
import type { SheetRow } from '../excel/sheet-reader.js';
import type { TenantTx } from '../tenant/with-tenant.js';
import { existingKeys, type LookupTable } from './company-lookups.js';
import type { ImportValidation, RowIssue } from './importer.js';
import { duplicateIssues, lowerKey } from './row-checks.js';

/** Parses one row; pushes its issues and returns null when the row is invalid. */
export type RowParser<K extends string, V> = (row: SheetRow<K>, issues: RowIssue[]) => V | null;

export interface MasterRowsOptions<K extends string, V> {
  /** The master table and its unique key column. */
  readonly lookup: LookupTable;
  /** The sheet column holding the unique key. */
  readonly keyColumn: NoInfer<K>;
  /** `Code` or `Name`, for messages. */
  readonly what: string;
  /** The records, plural, for messages (`units`). */
  readonly label: string;
  /** Loads what the rows refer to (in the company), then returns the row parser. */
  readonly prepare: (t: TenantTx, rows: readonly SheetRow<K>[]) => Promise<RowParser<K, V>>;
  /** The unique key of a parsed row, as it will be stored. */
  readonly keyOf: (values: V) => string;
}

export async function validateMasterRows<K extends string, V>(
  t: TenantTx,
  rows: readonly SheetRow<K>[],
  options: MasterRowsOptions<K, V>,
): Promise<ImportValidation<V>> {
  const issues: RowIssue[] = [];
  const prepared: V[] = [];
  const parse = await options.prepare(t, rows);
  const taken = await existingKeys(
    t,
    options.lookup,
    rows.map((row) => row.values[options.keyColumn]),
  );

  for (const row of rows) {
    const values = parse(row, issues);
    if (values === null) continue;
    const key = options.keyOf(values);
    if (taken.has(lowerKey(key))) {
      issues.push({
        row: row.rowNumber,
        column: options.keyColumn,
        message: `${options.what} ${key} already exists. Use a new ${options.what.toLowerCase()}; the import only adds new ${options.label}.`,
      });
    }
    prepared.push(values);
  }

  issues.push(
    ...duplicateIssues(
      rows.map((row) => ({
        row: row.rowNumber,
        key: lowerKey(row.values[options.keyColumn]),
        display: row.values[options.keyColumn].trim(),
      })),
      options.keyColumn,
      options.what,
    ),
  );
  return { issues, prepared };
}
