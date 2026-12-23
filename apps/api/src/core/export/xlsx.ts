/**
 * Excel (.xlsx) export of a list or report (all pages of the current filters). Owner rule
 * (2026-12-23): every export in the app is Excel, never CSV.
 *
 * - One worksheet per section; optional title lines (company, period) above the header row.
 * - Header row bold and frozen; column widths fit the content (capped).
 * - Text stays text: codes, mobiles, pincodes and GSTINs keep their leading zeros and are never
 *   turned into numbers. Only columns marked `numeric` hold numbers, so totals work in Excel.
 * - Formula injection: cells are written as plain values, never as formulas, so `=…` in a name is
 *   stored as text and Excel does not run it.
 */
import ExcelJS from 'exceljs';
import type { FastifyReply } from 'fastify';

export type XlsxCell = string | number | boolean | Date | null | undefined;

export interface XlsxColumn<T> {
  header: string;
  value: (row: T) => XlsxCell;
  /**
   * Quantities and amounts: a decimal string (`"1250.50"`) is written as a number with the same
   * decimals shown. Leave it off for codes, phone numbers and other digit-only text.
   */
  numeric?: boolean;
}

export interface XlsxSheet<T> {
  /** Tab name; Excel allows 31 characters and no `[]:*?/\`. */
  name: string;
  columns: readonly XlsxColumn<T>[];
  rows: readonly T[];
  /** Lines above the header row, e.g. company name and period. */
  titleLines?: readonly string[];
}

export const XLSX_CONTENT_TYPE =
  'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet';

const DECIMAL = /^-?\d+(?:\.(\d+))?$/;
const MIN_WIDTH = 8;
const MAX_WIDTH = 50;
const SHEET_NAME_UNSAFE = /[[\]:*?/\\]/g;

interface CellOut {
  value: string | number | Date | null;
  numFmt?: string;
}

function cellOut(value: XlsxCell, numeric: boolean): CellOut {
  if (value === null || value === undefined) return { value: null };
  if (typeof value === 'boolean') return { value: value ? 'Yes' : 'No' };
  if (typeof value === 'number') return { value: Number.isFinite(value) ? value : null };
  if (value instanceof Date) return { value: value.toISOString() };
  if (numeric) {
    const match = DECIMAL.exec(value);
    if (match) {
      const decimals = match[1]?.length ?? 0;
      return { value: Number(value), numFmt: decimals > 0 ? `0.${'0'.repeat(decimals)}` : '0' };
    }
  }
  return { value };
}

function displayLength(cell: CellOut): number {
  return cell.value === null ? 0 : String(cell.value).length;
}

export function safeSheetName(name: string): string {
  const cleaned = name.replace(SHEET_NAME_UNSAFE, ' ').trim().slice(0, 31);
  return cleaned === '' ? 'Sheet1' : cleaned;
}

function addSheet<T>(workbook: ExcelJS.Workbook, sheet: XlsxSheet<T>): void {
  const worksheet = workbook.addWorksheet(safeSheetName(sheet.name));
  const titleLines = sheet.titleLines ?? [];
  for (const line of titleLines) worksheet.addRow([line]);
  if (titleLines.length > 0) worksheet.addRow([]);

  const headerRow = worksheet.addRow(sheet.columns.map((column) => column.header));
  headerRow.font = { bold: true };
  worksheet.views = [{ state: 'frozen', ySplit: headerRow.number }];

  const widths = sheet.columns.map((column) => column.header.length);
  for (const row of sheet.rows) {
    const cells = sheet.columns.map((column) =>
      cellOut(column.value(row), column.numeric === true),
    );
    const added = worksheet.addRow(cells.map((cell) => cell.value));
    cells.forEach((cell, index) => {
      if (cell.numFmt !== undefined) added.getCell(index + 1).numFmt = cell.numFmt;
      widths[index] = Math.max(widths[index] ?? 0, displayLength(cell));
    });
  }
  widths.forEach((width, index) => {
    worksheet.getColumn(index + 1).width = Math.min(MAX_WIDTH, Math.max(MIN_WIDTH, width + 2));
  });
}

/** A workbook with one worksheet per sheet, as file bytes. */
export async function toXlsxSheets<T>(sheets: readonly XlsxSheet<T>[]): Promise<Buffer> {
  const workbook = new ExcelJS.Workbook();
  for (const sheet of sheets) addSheet(workbook, sheet);
  return Buffer.from(await workbook.xlsx.writeBuffer());
}

/** A one-sheet workbook of `rows`, as file bytes. */
export function toXlsx<T>(
  columns: readonly XlsxColumn<T>[],
  rows: readonly T[],
  sheetName = 'Export',
): Promise<Buffer> {
  return toXlsxSheets([{ name: sheetName, columns, rows }]);
}

/** `<base>-YYYY-MM-DD.xlsx`; anything but letters, digits and `-` in `base` becomes `-`. */
export function xlsxFileName(base: string, at: Date = new Date()): string {
  const safe = base.replace(/[^A-Za-z0-9-]/g, '-');
  return `${safe}-${at.toISOString().slice(0, 10)}.xlsx`;
}

/** Sends `xlsx` as a download. */
export function sendXlsx(reply: FastifyReply, fileName: string, xlsx: Buffer): FastifyReply {
  return reply
    .header('content-type', XLSX_CONTENT_TYPE)
    .header('content-disposition', `attachment; filename="${fileName}"`)
    .header('cache-control', 'no-store')
    .send(xlsx);
}
