/**
 * Row-level import checks without a database: schema errors → row issues, duplicates inside the
 * file, Yes/No cells, required blanks, preview shaping and batching.
 */
import { IMPORT_MAX_LISTED_ERRORS, uomInputSchema } from '@erp/shared';
import { describe, expect, it } from 'vitest';
import { fieldErrors } from '../http/app-error.js';
import { batches } from './batches.js';
import { columnMap } from './company-lookups.js';
import type { Importer } from './importer.js';
import { toPreview, withRequiredIssues } from './import.service.js';
import { duplicateIssues, fieldIssuesOf, parseYesNo, rowIssuesFromZod } from './row-checks.js';

const importer = {
  target: 'uom',
  sheetName: 'Units',
  columns: [
    { key: 'code', header: 'Code', required: true, format: 'text', hint: '', example: '' },
    { key: 'name', header: 'Name', required: true, format: 'text', hint: '', example: '' },
    { key: 'note', header: 'Note', required: false, format: 'text', hint: '', example: '' },
  ],
  rules: [],
  entityType: 'uom',
  validate: () => Promise.resolve({ issues: [], prepared: [] }),
  write: () => Promise.resolve({ imported: 0, records: [], documents: [] }),
} satisfies Importer;

describe('row checks', () => {
  it('maps a shared-schema error to one issue per column, named by the column', () => {
    const parsed = uomInputSchema.safeParse({ code: 'bad code!', name: '', decimals: '7' });
    expect(parsed.success).toBe(false);
    if (parsed.success) return;
    const issues = rowIssuesFromZod(4, parsed.error, columnMap({ code: 'code', name: 'name' }));
    expect(issues).toEqual([
      { row: 4, column: 'code', message: 'Use letters, digits, -, / or _ only.' },
      { row: 4, column: 'name', message: 'Enter the name.' },
      { row: 4, column: null, message: 'Use 0 to 3.' },
    ]);
  });

  it('flags every later row of a duplicated key, any case, and ignores blanks', () => {
    const issues = duplicateIssues(
      [
        { row: 2, key: 'kg', display: 'KG' },
        { row: 3, key: null, display: '' },
        { row: 4, key: 'kg', display: 'kg' },
        { row: 5, key: 'nos', display: 'NOS' },
        { row: 6, key: 'kg', display: 'Kg' },
      ],
      'code',
      'Code',
    );
    expect(issues).toEqual([
      {
        row: 4,
        column: 'code',
        message: 'Code kg is also on row 2. Each code may appear only once in the file.',
      },
      {
        row: 6,
        column: 'code',
        message: 'Code Kg is also on row 2. Each code may appear only once in the file.',
      },
    ]);
  });

  it('reads Yes/No cells', () => {
    expect(
      ['Yes', 'y', 'TRUE', '1', 'no', 'N', 'false', '0', '', 'maybe'].map((t) =>
        parseYesNo(t, true),
      ),
    ).toEqual([true, true, true, true, false, false, false, false, true, null]);
  });

  it('collects the field errors a feature rule throws, and rethrows anything else', () => {
    expect(
      fieldIssuesOf(() => {
        throw fieldErrors([{ path: 'gstin', message: 'Wrong state.' }]);
      }),
    ).toEqual([{ path: 'gstin', message: 'Wrong state.' }]);
    expect(fieldIssuesOf(() => undefined)).toEqual([]);
    expect(() =>
      fieldIssuesOf(() => {
        throw new Error('boom');
      }),
    ).toThrow('boom');
  });

  it('a blank required cell is one "Enter …" error, replacing the schema message there', () => {
    const rows = [{ rowNumber: 2, values: { code: ' ', name: 'Kilogram', note: '' } }];
    const issues = withRequiredIssues(importer, rows, [
      { row: 2, column: 'code', message: 'Enter a code.' },
      { row: 2, column: 'name', message: 'Something else.' },
      { row: null, column: null, message: 'File problem.' },
    ]);
    expect(issues).toEqual([
      { row: 2, column: 'code', message: 'Enter Code.' },
      { row: 2, column: 'name', message: 'Something else.' },
      { row: null, column: null, message: 'File problem.' },
    ]);
  });

  it('shapes the preview: sorted by row and column, headers as names, capped list', () => {
    const preview = toPreview(importer, 3, [
      { row: 3, column: 'name', message: 'b' },
      { row: 3, column: 'code', message: 'a' },
      { row: null, column: null, message: 'file' },
      { row: 2, column: 'name', message: 'c' },
    ]);
    expect(preview).toEqual({
      target: 'uom',
      rows: 3,
      invalidRows: 2,
      errorCount: 4,
      errors: [
        { row: null, column: null, message: 'file' },
        { row: 2, column: 'Name', message: 'c' },
        { row: 3, column: 'Code', message: 'a' },
        { row: 3, column: 'Name', message: 'b' },
      ],
    });
    const many = Array.from({ length: IMPORT_MAX_LISTED_ERRORS + 5 }, (_, i) => ({
      row: i + 2,
      column: 'code',
      message: 'x',
    }));
    const capped = toPreview(importer, many.length, many);
    expect(capped.errors).toHaveLength(IMPORT_MAX_LISTED_ERRORS);
    expect(capped.errorCount).toBe(IMPORT_MAX_LISTED_ERRORS + 5);
  });

  it('splits a long list into insert batches', () => {
    expect(batches([1, 2, 3, 4, 5], 2)).toEqual([[1, 2], [3, 4], [5]]);
    expect(batches([], 2)).toEqual([]);
    expect(() => batches([1], 0)).toThrow();
  });
});
