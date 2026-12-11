/**
 * The column list of an import sheet: one definition drives the template (header, width, format,
 * dropdown, instructions) AND the reader (header → field), so the two can never drift apart.
 */

export interface SheetColumn<K extends string = string> {
  /** The field the reader puts the cell text under. */
  readonly key: K;
  /** Header text in row 1 (without the required mark). */
  readonly header: string;
  /** Required columns get ` *` in the template header and must be present in the file. */
  readonly required: boolean;
  /** One line for the Instructions sheet: what to type. */
  readonly hint: string;
  /** An example value for the Instructions sheet. */
  readonly example: string;
  /**
   * Cell format in the template: `text` keeps leading zeros (codes, HSN, pincode, mobile),
   * `date` shows yyyy-mm-dd, `general` lets Excel decide (numbers).
   */
  readonly format: 'text' | 'date' | 'general';
  /** A fixed backend list offered as an in-cell dropdown (item type, GST rate …). */
  readonly list?: readonly string[];
  /** Column width in characters. */
  readonly width?: number;
}

/** The required mark appended to a required column's header. */
export const REQUIRED_MARK = ' *';

/** The header as written in the template. */
export function templateHeader(column: SheetColumn): string {
  return column.required ? `${column.header}${REQUIRED_MARK}` : column.header;
}

/** A header as typed by a user, reduced for matching: case, spaces and the `*` mark ignored. */
export function headerKey(text: string): string {
  return text
    .replace(/\*/g, '')
    .replace(/\(required\)/gi, '')
    .replace(/\s+/g, ' ')
    .trim()
    .toLowerCase();
}
