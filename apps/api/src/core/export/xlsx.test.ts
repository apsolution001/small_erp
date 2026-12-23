/**
 * Unit tests of the Excel export (no database): text vs numeric cells, formula safety, title
 * lines, several sheets, sheet and file names.
 */
import ExcelJS from 'exceljs';
import { describe, expect, it } from 'vitest';
import { readXlsxRows, readXlsxSheets } from './test-support.js';
import { safeSheetName, toXlsx, toXlsxSheets, xlsxFileName, type XlsxColumn } from './xlsx.js';

interface Row {
  code: string;
  qty: string;
  note: string | null;
  active: boolean;
}

const COLUMNS: readonly XlsxColumn<Row>[] = [
  { header: 'Code', value: (row) => row.code },
  { header: 'Quantity', value: (row) => row.qty, numeric: true },
  { header: 'Note', value: (row) => row.note },
  { header: 'Active', value: (row) => row.active },
];

async function firstSheet(bytes: Buffer): Promise<ExcelJS.Worksheet> {
  const workbook = new ExcelJS.Workbook();
  await workbook.xlsx.load(bytes as unknown as ExcelJS.Buffer);
  const sheet = workbook.worksheets[0];
  if (sheet === undefined) throw new Error('no sheet');
  return sheet;
}

describe('toXlsx', () => {
  it('writes a bold, frozen header and one row per record', async () => {
    const bytes = await toXlsx(COLUMNS, [{ code: 'KG', qty: '2.500', note: null, active: true }]);
    expect(await readXlsxRows(bytes)).toEqual([
      ['Code', 'Quantity', 'Note', 'Active'],
      ['KG', '2.5', '', 'Yes'],
    ]);
    const sheet = await firstSheet(bytes);
    expect(sheet.getRow(1).font.bold).toBe(true);
    expect(sheet.views[0]).toMatchObject({ state: 'frozen', ySplit: 1 });
  });

  it('keeps digit-only text as text and makes numeric columns real numbers', async () => {
    const sheet = await firstSheet(
      await toXlsx(COLUMNS, [{ code: '00123', qty: '1250.50', note: '9123456780', active: false }]),
    );
    expect(sheet.getCell('A2').value).toBe('00123');
    expect(sheet.getCell('B2').value).toBe(1250.5);
    expect(sheet.getCell('B2').numFmt).toBe('0.00');
    expect(sheet.getCell('C2').value).toBe('9123456780');
  });

  it('stores formula-looking text as plain text, never as a formula', async () => {
    const sheet = await firstSheet(
      await toXlsx(COLUMNS, [
        { code: '=HYPERLINK("x")', qty: 'n/a', note: '+91 98765', active: true },
      ]),
    );
    expect(sheet.getCell('A2').value).toBe('=HYPERLINK("x")');
    expect(sheet.getCell('A2').type).toBe(ExcelJS.ValueType.String);
    expect(sheet.getCell('B2').value).toBe('n/a');
    expect(sheet.getCell('C2').value).toBe('+91 98765');
  });
});

describe('toXlsxSheets', () => {
  it('writes one worksheet per sheet, with title lines above the header', async () => {
    const sheets = await readXlsxSheets(
      await toXlsxSheets([
        { name: 'Output GST', columns: COLUMNS, rows: [], titleLines: ['Acme', 'Period x'] },
        { name: 'TDS', columns: COLUMNS, rows: [] },
      ]),
    );
    expect([...sheets.keys()]).toEqual(['Output GST', 'TDS']);
    expect(sheets.get('Output GST')).toEqual([
      ['Acme'],
      ['Period x'],
      [],
      ['Code', 'Quantity', 'Note', 'Active'],
    ]);
  });
});

describe('names', () => {
  it('cleans sheet names to what Excel allows', () => {
    expect(safeSheetName('A/B:C')).toBe('A B C');
    expect(safeSheetName('x'.repeat(40))).toHaveLength(31);
    expect(safeSheetName('  ')).toBe('Sheet1');
  });

  it('dates the file name and ends it in .xlsx', () => {
    expect(xlsxFileName('units', new Date('2026-12-09T10:00:00Z'))).toBe('units-2026-12-09.xlsx');
    expect(xlsxFileName('a b/c', new Date('2026-12-09T10:00:00Z'))).toBe('a-b-c-2026-12-09.xlsx');
  });
});
