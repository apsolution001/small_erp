/**
 * Turns an exceljs cell value into the text the shared Zod schemas read, exactly as a user would
 * type it in a form. Every import field is validated as text, so a number cell, a text cell and a
 * formula with a cached result all go through the same schema.
 *
 * Pure, so it is unit-tested without a workbook.
 */

const pad = (value: number, length = 2) => String(value).padStart(length, '0');

/** `YYYY-MM-DD` of a date cell. exceljs builds date cells in UTC, so the UTC parts are the date. */
export function isoDate(date: Date): string {
  if (Number.isNaN(date.getTime())) return '';
  return `${pad(date.getUTCFullYear(), 4)}-${pad(date.getUTCMonth() + 1)}-${pad(date.getUTCDate())}`;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null;
}

/**
 * The text of a cell value:
 * - empty → `''`; text → itself; number → its shortest exact form (`12.5`, `9876543210`);
 * - boolean → `TRUE` / `FALSE`; date → `YYYY-MM-DD`;
 * - rich text → the joined runs; hyperlink → its text; formula → its cached result;
 * - an Excel error (`#N/A`, `#REF!`) → the error text, which no schema accepts.
 */
export function cellText(value: unknown): string {
  if (value === null || value === undefined) return '';
  if (typeof value === 'string') return value;
  if (typeof value === 'number') return Number.isFinite(value) ? String(value) : '';
  if (typeof value === 'boolean') return value ? 'TRUE' : 'FALSE';
  if (value instanceof Date) return isoDate(value);
  if (!isRecord(value)) return '';

  if (Array.isArray(value.richText)) {
    return value.richText
      .map((run: unknown) => (isRecord(run) && typeof run.text === 'string' ? run.text : ''))
      .join('');
  }
  if ('error' in value && typeof value.error === 'string') return value.error;
  if ('formula' in value || 'sharedFormula' in value) return cellText(value.result);
  if ('text' in value) return cellText(value.text);
  return '';
}
