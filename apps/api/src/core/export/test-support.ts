/**
 * Test helper: reads an exported .xlsx back as rows of cell text, so export tests can assert on
 * headers and values the way a user sees them in Excel.
 */
import ExcelJS from 'exceljs';

export type XlsxRows = string[][];

function cellText(value: ExcelJS.CellValue): string {
  if (value === null || value === undefined) return '';
  if (value instanceof Date) return value.toISOString();
  if (typeof value === 'object') return JSON.stringify(value);
  return String(value);
}

/** Every worksheet of the file by name, each as rows of cell text (empty rows kept as `[]`). */
export async function readXlsxSheets(bytes: Buffer): Promise<Map<string, XlsxRows>> {
  const workbook = new ExcelJS.Workbook();
  await workbook.xlsx.load(bytes as unknown as ExcelJS.Buffer);
  const sheets = new Map<string, XlsxRows>();
  workbook.eachSheet((worksheet) => {
    const rows: XlsxRows = [];
    for (let r = 1; r <= worksheet.rowCount; r += 1) {
      const row = worksheet.getRow(r);
      const cells: string[] = [];
      for (let c = 1; c <= row.cellCount; c += 1) cells.push(cellText(row.getCell(c).value));
      rows.push(cells);
    }
    sheets.set(worksheet.name, rows);
  });
  return sheets;
}

/** The first worksheet as rows of cell text: row 0 is the header. */
export async function readXlsxRows(bytes: Buffer): Promise<XlsxRows> {
  const first = (await readXlsxSheets(bytes)).values().next();
  if (first.done === true) throw new Error('The workbook has no worksheet');
  return first.value;
}
