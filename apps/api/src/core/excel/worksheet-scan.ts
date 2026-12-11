/**
 * A quick look at a worksheet's raw XML before exceljs builds its object model, for the two ways a
 * small file can still make the parser use huge memory or CPU:
 *
 * - many cells: every `<c>` becomes a Cell object (an empty `<c r="A1"/>` is 12 bytes, so a few MB
 *   of XML can hold millions);
 * - huge ranges: exceljs expands every data-validation `sqref` and every merged range cell by cell
 *   (`sqref="A1:XFD1048576"` is 17 billion cells), so the AREA of those ranges is what counts.
 *
 * Pure text scanning (no XML parser), so it is fast and unit-testable.
 */

const CELL_TAG = /<c[\s/>]/g;
const RANGE_ATTRIBUTE =
  /<(?:[\w-]+:)?(?:dataValidation|mergeCell)\b[^>]*?\s(?:sqref|ref)\s*=\s*(["'])(.*?)\1/g;
const CELL_REF = /^\$?([A-Z]{1,3})\$?(\d{1,7})$/;

export interface WorksheetScan {
  /** `<c>` elements. */
  readonly cells: number;
  /** Cells covered by data-validation and merged ranges (null when a range cannot be read). */
  readonly rangeCells: number | null;
}

function columnNumber(letters: string): number {
  let n = 0;
  for (const letter of letters) n = n * 26 + (letter.charCodeAt(0) - 64);
  return n;
}

/** Cells in `A1`, `A1:C10` or `$A$1:$C$10`; null when it is not a cell reference. */
export function rangeArea(reference: string): number | null {
  const [from = '', to = from, extra] = reference.toUpperCase().split(':');
  if (extra !== undefined) return null;
  const start = CELL_REF.exec(from);
  const end = CELL_REF.exec(to);
  if (!start || !end) return null;
  const columns = Math.abs(columnNumber(end[1] ?? '') - columnNumber(start[1] ?? '')) + 1;
  const rows = Math.abs(Number(end[2]) - Number(start[2])) + 1;
  return columns * rows;
}

export function scanWorksheet(xml: string): WorksheetScan {
  const cells = xml.match(CELL_TAG)?.length ?? 0;
  let rangeCells = 0;
  for (const match of xml.matchAll(RANGE_ATTRIBUTE)) {
    for (const reference of (match[2] ?? '').trim().split(/\s+/)) {
      if (reference === '') continue;
      const area = rangeArea(reference);
      if (area === null) return { cells, rangeCells: null };
      rangeCells += area;
    }
  }
  return { cells, rangeCells };
}
