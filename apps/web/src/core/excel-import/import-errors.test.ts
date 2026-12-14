import type { ImportPreview } from '@erp/shared';
import { describe, expect, it } from 'vitest';
import { defaultListState } from '@/components/data-table/list-state';
import { ApiError } from '@/core/api/api-error';
import {
  errorPage,
  refusedPreview,
  toErrorRows,
  uploadErrorMessage,
  type ImportErrorSort,
} from './import-errors';

const PREVIEW: ImportPreview = {
  target: 'item',
  rows: 4,
  invalidRows: 3,
  errorCount: 4,
  errors: [
    { row: null, column: null, message: 'File note' },
    { row: 2, column: 'Unit', message: 'Unit BOX was not found.' },
    { row: 3, column: 'Code', message: 'Code A is also on row 2.' },
    { row: 5, column: 'GST rate', message: 'Choose a GST rate.' },
  ],
};

const rows = toErrorRows(PREVIEW);
const state = (change: Partial<ReturnType<typeof defaultListState<ImportErrorSort>>> = {}) => ({
  ...defaultListState<ImportErrorSort>(),
  ...change,
});

describe('import error list', () => {
  it('gives each error a stable id', () => {
    expect(rows.map((row) => row.id)).toEqual(['0', '1', '2', '3']);
  });

  it('searches row number, column and message', () => {
    expect(errorPage(rows, state({ q: 'gst' })).items.map((r) => r.row)).toEqual([5]);
    expect(errorPage(rows, state({ q: '3' })).items.map((r) => r.row)).toEqual([3]);
    expect(errorPage(rows, state({ q: 'box' })).total).toBe(1);
  });

  it('sorts by row or column, both directions, and pages', () => {
    expect(errorPage(rows, state({ sort: 'row', dir: 'desc' })).items.map((r) => r.row)).toEqual([
      5,
      3,
      2,
      null,
    ]);
    expect(errorPage(rows, state({ sort: 'column' })).items.map((r) => r.column)).toEqual([
      null,
      'Code',
      'GST rate',
      'Unit',
    ]);
    const second = errorPage(rows, state({ page: 2, pageSize: 3 }));
    expect(second).toMatchObject({ total: 4, page: 2, pageSize: 3 });
    expect(second.items.map((r) => r.id)).toEqual(['3']);
  });

  it('reads the preview of a refused import, and nothing else', () => {
    const refused = new ApiError(400, 'validation_failed', 'Nothing was imported.', {
      fields: [{ path: 'file', message: 'Nothing was imported.' }],
      import: PREVIEW,
    });
    expect(refusedPreview(refused)).toEqual(PREVIEW);
    expect(refusedPreview(new ApiError(400, 'validation_failed', 'x', { fields: [] }))).toBeNull();
    expect(refusedPreview(new Error('x'))).toBeNull();
  });

  it('shows the message on the file field, else the general message', () => {
    const fileError = new ApiError(400, 'validation_failed', 'Some fields…', {
      fields: [{ path: 'file', message: 'Upload an Excel workbook (.xlsx).' }],
    });
    expect(uploadErrorMessage(fileError)).toBe('Upload an Excel workbook (.xlsx).');
    expect(uploadErrorMessage(new ApiError(403, 'forbidden', 'No permission.'))).toBe(
      'No permission.',
    );
  });
});
