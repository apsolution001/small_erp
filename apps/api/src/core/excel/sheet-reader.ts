/**
 * Reads the data rows of an uploaded import workbook as text, keyed by column:
 *
 *   const { rows } = await readSheet(bytes, { sheetName: 'Items', columns, maxRows: 5000 });
 *   rows[0] → { rowNumber: 2, values: { code: 'RM-001', name: 'Steel rod', … } }
 *
 * - The file must first pass `assertSafeXlsx` (done here), so exceljs only ever parses a bounded,
 *   unencrypted workbook.
 * - The sheet is the one named `sheetName` (any case), else the first sheet that is not the
 *   template's Instructions or Lists sheet, so data pasted into a fresh workbook also works.
 * - Row 1 is the header. Headers are matched to the columns by text (case, spaces and the `*`
 *   mark ignored), so the column ORDER does not matter. A missing required column, an unknown
 *   column or a repeated column is a problem of the whole file.
 * - Blank rows are skipped; `rowNumber` is the Excel row number the user sees.
 *
 * Problems of the whole file throw `SheetFileError` with a user-facing message.
 */
import ExcelJS from 'exceljs';
import { cellText } from './cell-text.js';
import { headerKey, type SheetColumn } from './sheet-columns.js';
import { assertSafeXlsx, XlsxRejectedError, type XlsxRejection } from './xlsx-guard.js';

/** Names of the helper sheets the template adds next to the data sheet. */
export const INSTRUCTIONS_SHEET = 'Instructions';
export const LISTS_SHEET = 'Lists';

export interface SheetRow<K extends string = string> {
  /** The Excel row number (the header is row 1). */
  readonly rowNumber: number;
  /** Cell text per column key; a column missing from the file reads as `''`. */
  readonly values: Readonly<Record<K, string>>;
}

export class SheetFileError extends Error {
  override readonly name = 'SheetFileError';
}

const REJECTION_MESSAGES: Record<XlsxRejection, string> = {
  not_xlsx: 'This is not an Excel workbook. Upload the .xlsx file made from the template.',
  legacy_or_encrypted:
    'This is an old .xls file or a password-protected workbook. Save it as an Excel Workbook (.xlsx) without a password and upload it again.',
  too_large: 'This workbook is too large to import. Split it into smaller files.',
  corrupt: 'This file is damaged or not a valid .xlsx workbook. Save it again in Excel and retry.',
};

async function loadWorkbook(bytes: Buffer): Promise<ExcelJS.Workbook> {
  try {
    assertSafeXlsx(bytes);
  } catch (error) {
    if (error instanceof XlsxRejectedError) {
      throw new SheetFileError(REJECTION_MESSAGES[error.reason], { cause: error });
    }
    throw error;
  }
  const workbook = new ExcelJS.Workbook();
  try {
    await workbook.xlsx.load(bytes as unknown as ExcelJS.Buffer);
  } catch (error) {
    throw new SheetFileError(REJECTION_MESSAGES.corrupt, { cause: error });
  }
  return workbook;
}

function pickSheet(workbook: ExcelJS.Workbook, sheetName: string): ExcelJS.Worksheet {
  const wanted = sheetName.toLowerCase();
  const helpers = new Set([INSTRUCTIONS_SHEET.toLowerCase(), LISTS_SHEET.toLowerCase()]);
  const sheet =
    workbook.worksheets.find((ws) => ws.name.toLowerCase() === wanted) ??
    workbook.worksheets.find((ws) => !helpers.has(ws.name.toLowerCase()));
  if (!sheet) throw new SheetFileError(`The workbook has no "${sheetName}" sheet.`);
  return sheet;
}

/** Column number (1-based) of each column key, from the header row. */
function mapHeader<K extends string>(
  sheet: ExcelJS.Worksheet,
  columns: readonly SheetColumn<K>[],
): Map<K, number> {
  const byHeader = new Map(columns.map((column) => [headerKey(column.header), column]));
  const positions = new Map<K, number>();
  const unknown: string[] = [];
  const repeated: string[] = [];

  sheet.getRow(1).eachCell({ includeEmpty: false }, (cell, columnNumber) => {
    const text = cellText(cell.value).trim();
    if (text === '') return;
    const column = byHeader.get(headerKey(text));
    if (!column) unknown.push(text);
    else if (positions.has(column.key)) repeated.push(column.header);
    else positions.set(column.key, columnNumber);
  });

  if (positions.size === 0) {
    throw new SheetFileError(
      'Row 1 must hold the column headers of the template. Download the template and copy your data into it.',
    );
  }
  const missing = columns.filter((c) => c.required && !positions.has(c.key)).map((c) => c.header);
  const problems = [
    missing.length > 0 ? `Missing required column(s): ${missing.join(', ')}.` : null,
    unknown.length > 0 ? `Unknown column(s): ${unknown.slice(0, 10).join(', ')}.` : null,
    repeated.length > 0 ? `Column(s) used twice: ${repeated.join(', ')}.` : null,
  ].filter((problem): problem is string => problem !== null);
  if (problems.length > 0) {
    throw new SheetFileError(`${problems.join(' ')} Use the headers of the template.`);
  }
  return positions;
}

/**
 * The data rows of the import sheet as text. Throws `SheetFileError` for a file that is not a
 * safe workbook, has wrong headers, or holds more than `maxRows` data rows.
 */
export async function readSheet<K extends string>(
  bytes: Buffer,
  options: { sheetName: string; columns: readonly SheetColumn<K>[]; maxRows: number },
): Promise<SheetRow<K>[]> {
  const workbook = await loadWorkbook(bytes);
  const sheet = pickSheet(workbook, options.sheetName);
  const positions = mapHeader(sheet, options.columns);

  // One row past the limit is kept, so the check below sees it; the rest are not read.
  const rows: SheetRow<K>[] = [];
  sheet.eachRow({ includeEmpty: false }, (row, rowNumber) => {
    if (rowNumber === 1 || rows.length > options.maxRows) return;
    const values = {} as Record<K, string>;
    let blank = true;
    for (const column of options.columns) {
      const position = positions.get(column.key);
      const text = position === undefined ? '' : cellText(row.getCell(position).value);
      if (text.trim() !== '') blank = false;
      values[column.key] = text;
    }
    if (!blank) rows.push({ rowNumber, values });
  });

  if (rows.length > options.maxRows) {
    throw new SheetFileError(
      `This file has more than ${options.maxRows.toLocaleString('en-IN')} rows. Split it into smaller files.`,
    );
  }
  return rows;
}
