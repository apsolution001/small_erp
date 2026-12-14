/**
 * Builds an import template (.xlsx) from a column list:
 *
 * - sheet 1, `<sheetName>`: the header row (required columns end with ` *`, bold, frozen), text
 *   format on text columns so codes and pincodes keep their leading zeros, and an in-cell dropdown
 *   on every column that has a fixed backend list (item type, GST rate, state …);
 * - sheet 2, `Instructions`: the rules of the import and one line per column (required, what to
 *   type, an example);
 * - sheet 3, `Lists` (hidden): the dropdown values the validations point at.
 *
 * No example rows go in the data sheet: a forgotten example would be imported.
 */
import ExcelJS from 'exceljs';
import { INSTRUCTIONS_SHEET, LISTS_SHEET } from './sheet-reader.js';
import { templateHeader, type SheetColumn } from './sheet-columns.js';

export interface TemplateSpec {
  /** Name of the data sheet (`Items`). */
  readonly sheetName: string;
  /** Title on the Instructions sheet (`Import items`). */
  readonly title: string;
  readonly columns: readonly SheetColumn[];
  /** Rules specific to this import, shown above the column table. */
  readonly rules: readonly string[];
  /** Rows covered by the dropdown validations (the import's row limit). */
  readonly maxRows: number;
}

const DEFAULT_WIDTH = 18;

/**
 * exceljs 4.4.0 keeps a worksheet's validations in `worksheet.dataValidations`
 * (lib/doc/data-validations.js), whose `add` takes a RANGE address and is written as one
 * `sqref` (data-validations-xform.js), but its type definitions do not declare it. Setting
 * `cell.dataValidation` on 5,000 cells instead would create 5,000 cells per column.
 */
interface WithRangeValidations {
  dataValidations: { add(range: string, validation: ExcelJS.DataValidation): void };
}
const TEXT_FORMAT = '@';
const DATE_FORMAT = 'yyyy-mm-dd';

/** `A`, `B`, … `Z`, `AA` … for a 1-based column number. */
export function columnLetter(columnNumber: number): string {
  let letters = '';
  for (let n = columnNumber; n > 0; n = Math.floor((n - 1) / 26)) {
    letters = String.fromCharCode(65 + ((n - 1) % 26)) + letters;
  }
  return letters;
}

function addDataSheet(workbook: ExcelJS.Workbook, spec: TemplateSpec): void {
  const sheet = workbook.addWorksheet(spec.sheetName, {
    views: [{ state: 'frozen', ySplit: 1 }],
  });
  sheet.columns = spec.columns.map((column) => ({
    header: templateHeader(column),
    key: column.key,
    width: column.width ?? DEFAULT_WIDTH,
    ...(column.format === 'text' ? { style: { numFmt: TEXT_FORMAT } } : {}),
    ...(column.format === 'date' ? { style: { numFmt: DATE_FORMAT } } : {}),
  }));
  const header = sheet.getRow(1);
  header.font = { bold: true };
  header.eachCell((cell, columnNumber) => {
    const column = spec.columns[columnNumber - 1];
    if (column) cell.note = column.hint;
  });
}

/** Writes each fixed list into the hidden Lists sheet and points a dropdown at it. */
function addDropdowns(workbook: ExcelJS.Workbook, spec: TemplateSpec): void {
  const withLists = spec.columns
    .map((column, index) => ({ column, columnNumber: index + 1 }))
    .filter(({ column }) => column.list !== undefined && column.list.length > 0);
  if (withLists.length === 0) return;

  const data = workbook.getWorksheet(spec.sheetName);
  const lists = workbook.addWorksheet(LISTS_SHEET, { state: 'hidden' });
  withLists.forEach(({ column, columnNumber }, listIndex) => {
    const values = column.list ?? [];
    const listColumn = columnLetter(listIndex + 1);
    lists.getCell(`${listColumn}1`).value = column.header;
    values.forEach((value, valueIndex) => {
      const cell = lists.getCell(`${listColumn}${String(valueIndex + 2)}`);
      cell.numFmt = TEXT_FORMAT;
      cell.value = value;
    });
    const dataColumn = columnLetter(columnNumber);
    (data as WithRangeValidations | undefined)?.dataValidations.add(
      `${dataColumn}2:${dataColumn}${String(spec.maxRows + 1)}`,
      {
        type: 'list',
        allowBlank: !column.required,
        formulae: [`${LISTS_SHEET}!$${listColumn}$2:$${listColumn}$${String(values.length + 1)}`],
        showErrorMessage: true,
        errorStyle: 'stop',
        errorTitle: column.header,
        error: `Pick a value from the list for ${column.header}.`,
      },
    );
  });
}

function addInstructions(workbook: ExcelJS.Workbook, spec: TemplateSpec): void {
  const sheet = workbook.addWorksheet(INSTRUCTIONS_SHEET);
  sheet.columns = [{ width: 28 }, { width: 12 }, { width: 70 }, { width: 24 }];
  sheet.addRow([spec.title]).font = { bold: true, size: 14 };
  sheet.addRow([]);
  const general = [
    `Type your data in the "${spec.sheetName}" sheet, one record per row, starting at row 2. Keep row 1 (the headers) as it is.`,
    'Columns marked * are required. The column order does not matter, but do not rename or add columns.',
    `At most ${spec.maxRows.toLocaleString('en-IN')} rows per file. Blank rows are skipped.`,
    'The import only ADDS new records. A code that already exists in your company is an error; it never updates the existing record.',
    'The whole file is imported or nothing is: if any row has an error, fix it and upload the file again.',
    ...spec.rules,
  ];
  for (const line of general) sheet.addRow([`• ${line}`]);
  sheet.addRow([]);
  sheet.addRow(['Column', 'Required', 'What to enter', 'Example']).font = { bold: true };
  for (const column of spec.columns) {
    const row = sheet.addRow([
      column.header,
      column.required ? 'Yes' : 'No',
      column.hint,
      column.example,
    ]);
    row.getCell(3).alignment = { wrapText: true, vertical: 'top' };
  }
}

/** The template workbook as `.xlsx` bytes. */
export async function buildTemplate(spec: TemplateSpec): Promise<Buffer> {
  const workbook = new ExcelJS.Workbook();
  workbook.creator = 'Small ERP';
  addDataSheet(workbook, spec);
  addInstructions(workbook, spec);
  addDropdowns(workbook, spec);
  const bytes = await workbook.xlsx.writeBuffer();
  return Buffer.from(bytes);
}
