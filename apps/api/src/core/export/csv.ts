/**
 * CSV export of a list (all pages of the current filters). RFC 4180 quoting, CRLF line ends and a
 * UTF-8 byte-order mark so Excel opens Indian names correctly.
 *
 * CSV injection: a text cell starting with `=`, `+`, `-`, `@`, tab or carriage return would run as
 * a formula in Excel; such cells get a leading `'` (OWASP guidance). Numbers are written as-is.
 */
import type { FastifyReply } from 'fastify';

export type CsvCell = string | number | boolean | Date | null | undefined;

export interface CsvColumn<T> {
  header: string;
  value: (row: T) => CsvCell;
}

const FORMULA_START = /^[=+\-@\t\r]/;
const BOM = '\uFEFF';

export function csvCell(value: CsvCell): string {
  if (value === null || value === undefined) return '';
  if (typeof value === 'number') return Number.isFinite(value) ? String(value) : '';
  if (typeof value === 'boolean') return value ? 'Yes' : 'No';
  let text = value instanceof Date ? value.toISOString() : value;
  if (FORMULA_START.test(text)) text = `'${text}`;
  return /[",\r\n]/.test(text) ? `"${text.replaceAll('"', '""')}"` : text;
}

export function toCsv<T>(columns: readonly CsvColumn<T>[], rows: readonly T[]): string {
  const lines = [columns.map((column) => csvCell(column.header)).join(',')];
  for (const row of rows) {
    lines.push(columns.map((column) => csvCell(column.value(row))).join(','));
  }
  return `${BOM}${lines.join('\r\n')}\r\n`;
}

/** `<base>-YYYY-MM-DD.csv`; anything but letters, digits and `-` in `base` becomes `-`. */
export function csvFileName(base: string, at: Date = new Date()): string {
  const safe = base.replace(/[^A-Za-z0-9-]/g, '-');
  return `${safe}-${at.toISOString().slice(0, 10)}.csv`;
}

/** Sends `csv` as a download. */
export function sendCsv(reply: FastifyReply, fileName: string, csv: string): FastifyReply {
  return reply
    .header('content-type', 'text/csv; charset=utf-8')
    .header('content-disposition', `attachment; filename="${fileName}"`)
    .header('cache-control', 'no-store')
    .send(csv);
}
