/**
 * The Excel import pipeline, the same for every target:
 *
 *   template  → the target's columns as an .xlsx (no database)
 *   preview   → read the file, validate EVERY row in the session's company, write nothing
 *   import    → read the file, validate again and write, in ONE tenant transaction with its audit
 *               row: every row is written, or none (all-or-nothing)
 *
 * Why all-or-nothing (reject the whole file when any row is invalid): a partial import leaves the
 * user to work out which rows went in and to build a second file of the rest without duplicating
 * the first ones; with opening stock a half-posted file is even worse. Refusing the whole file
 * keeps the company's data exactly as it was until the file is fully correct, and the preview has
 * already listed every error to fix.
 *
 * Why inline and not a BullMQ job: a file is capped at 5 MB and 5,000 rows, which validates and
 * writes in seconds inside one transaction, and the user is waiting on the screen for the answer
 * either way (the preview must answer synchronously). A job would need the upload stored on disk
 * between requests, a worker process and status polling, for no gain at this size. The row cap is
 * the boundary: larger imports are the point to move this pipeline into a BullMQ worker.
 *
 * File problems (not an .xlsx, too large, wrong headers, too many rows) are a 400 field error on
 * `file`. Row problems are listed in the preview; an import with any of them is a 400
 * `validation_failed` carrying the same preview in `details.import`.
 */
import {
  IMPORT_MAX_LISTED_ERRORS,
  IMPORT_MAX_ROWS,
  IMPORT_TARGET_DEFINITIONS,
  type ImportPreview,
  type ImportResult,
  type ImportRowError,
} from '@erp/shared';
import { writeAudit } from '../audit/audit.js';
import { readSheet, SheetFileError, type SheetRow } from '../excel/sheet-reader.js';
import { buildTemplate } from '../excel/template.js';
import { AppError, fieldErrors } from '../http/app-error.js';
import type { ServiceContext } from '../tenant/request-scope.js';
import { withTenant, type TenantTx } from '../tenant/with-tenant.js';
import { pgErrorOf, PG_CODES } from '../../db/pg-errors.js';
import { ImportRowsError, type Importer, type RowIssue } from './importer.js';

/** The field the file is sent in, as field errors name it. */
export const FILE_PATH = 'file';

function fileError(message: string): AppError {
  return fieldErrors([{ path: FILE_PATH, code: 'invalid_file', message }]);
}

const EMPTY_FILE =
  'The sheet has no data rows. Fill in the template from row 2 and upload it again.';

/** The template of `importer` as `.xlsx` bytes. */
export function importTemplate(importer: Importer): Promise<Buffer> {
  const label = IMPORT_TARGET_DEFINITIONS[importer.target].label;
  return buildTemplate({
    sheetName: importer.sheetName,
    title: `Import ${label}`,
    columns: importer.columns,
    rules: importer.rules,
    maxRows: IMPORT_MAX_ROWS,
  });
}

async function readRows(importer: Importer, bytes: Buffer): Promise<SheetRow[]> {
  try {
    return await readSheet(bytes, {
      sheetName: importer.sheetName,
      columns: importer.columns,
      maxRows: IMPORT_MAX_ROWS,
    });
  } catch (error) {
    if (error instanceof SheetFileError) throw fileError(error.message);
    throw error;
  }
}

/** Issues in row order (file-level first), with the column key turned into its header. */
export function toPreview(
  importer: Importer,
  rowCount: number,
  issues: readonly RowIssue[],
): ImportPreview {
  const headers = new Map(importer.columns.map((column) => [column.key, column.header]));
  const sorted = [...issues].sort(
    (a, b) => (a.row ?? 0) - (b.row ?? 0) || columnOrder(importer, a) - columnOrder(importer, b),
  );
  const errors: ImportRowError[] = sorted.slice(0, IMPORT_MAX_LISTED_ERRORS).map((issue) => ({
    row: issue.row,
    column: issue.column === null ? null : (headers.get(issue.column) ?? issue.column),
    message: issue.message,
  }));
  const invalidRows = new Set(issues.map((issue) => issue.row).filter((row) => row !== null));
  return {
    target: importer.target,
    rows: rowCount,
    invalidRows: invalidRows.size,
    errorCount: issues.length,
    errors,
  };
}

function columnOrder(importer: Importer, issue: RowIssue): number {
  const index = importer.columns.findIndex((column) => column.key === issue.column);
  return index === -1 ? importer.columns.length : index;
}

/**
 * A blank cell in a required column is an error on its own, whatever the schema would make of it
 * (some form schemas turn '' into 0). The importer's own issue on that cell is then dropped, so
 * the user reads one clear message per cell.
 */
export function withRequiredIssues(
  importer: Importer,
  rows: readonly SheetRow[],
  issues: readonly RowIssue[],
): RowIssue[] {
  const blank: RowIssue[] = [];
  const blankCells = new Set<string>();
  for (const { rowNumber, values } of rows) {
    for (const column of importer.columns) {
      if (!column.required || (values[column.key] ?? '').trim() !== '') continue;
      blank.push({ row: rowNumber, column: column.key, message: `Enter ${column.header}.` });
      blankCells.add(`${String(rowNumber)}:${column.key}`);
    }
  }
  const rest = issues.filter(
    (issue) =>
      issue.row === null ||
      issue.column === null ||
      !blankCells.has(`${String(issue.row)}:${issue.column}`),
  );
  return [...blank, ...rest];
}

async function validateRows(
  t: TenantTx,
  importer: Importer,
  rows: readonly SheetRow[],
): Promise<{ issues: RowIssue[]; prepared: readonly unknown[] }> {
  const validation = await importer.validate(t, rows);
  return {
    issues: withRequiredIssues(importer, rows, validation.issues),
    prepared: validation.prepared,
  };
}

/** Validates every row of the file in the session's company. Writes nothing. */
export async function previewImport(
  ctx: ServiceContext,
  importer: Importer,
  bytes: Buffer,
): Promise<ImportPreview> {
  const rows = await readRows(importer, bytes);
  if (rows.length === 0) {
    return toPreview(importer, 0, [{ row: null, column: null, message: EMPTY_FILE }]);
  }
  const { issues } = await withTenant(ctx.db, ctx.scope.companyId, (t) =>
    validateRows(t, importer, rows),
  );
  return toPreview(importer, rows.length, issues);
}

function refused(preview: ImportPreview): AppError {
  const rows = preview.invalidRows;
  const message =
    rows === 0
      ? 'Nothing was imported. Fix the file and upload it again.'
      : `Nothing was imported: ${String(rows)} row${rows === 1 ? ' has' : 's have'} errors. Fix them and upload the file again.`;
  return new AppError('validation_failed', message, {
    fields: [{ path: FILE_PATH, code: 'rows_invalid', message }],
    import: preview,
  });
}

/**
 * A unique key hit while writing: another user saved one of the file's codes after this import
 * validated it. The transaction is already rolled back; the user previews again.
 */
function translateWriteError(error: unknown): unknown {
  if (pgErrorOf(error)?.code === PG_CODES.uniqueViolation) {
    return new AppError(
      'conflict',
      'Someone added one of these records while the file was being imported. Nothing was imported. Check the file again and retry.',
    );
  }
  return error;
}

/**
 * Imports the whole file or nothing, in one transaction with one audit row
 * (`<permission>`: who, file name, rows, records written, documents).
 */
export async function commitImport(
  ctx: ServiceContext,
  importer: Importer,
  bytes: Buffer,
  fileName: string,
): Promise<ImportResult> {
  const rows = await readRows(importer, bytes);
  if (rows.length === 0) throw fileError(EMPTY_FILE);
  const definition = IMPORT_TARGET_DEFINITIONS[importer.target];
  try {
    return await withTenant(ctx.db, ctx.scope.companyId, async (t) => {
      const validation = await validateRows(t, importer, rows);
      if (validation.issues.length > 0) {
        throw refused(toPreview(importer, rows.length, validation.issues));
      }
      const written = await importer.write(t, validation.prepared, { scope: ctx.scope, fileName });
      await writeAudit(t.tx, ctx.scope, {
        action: definition.permission,
        entityType: importer.entityType,
        changes: {
          fileName,
          rows: rows.length,
          imported: written.imported,
          ...(written.records.length > 0 ? { records: [...written.records] } : {}),
          ...(written.documents.length > 0 ? { documents: [...written.documents] } : {}),
        },
      });
      return {
        target: importer.target,
        imported: written.imported,
        documents: [...written.documents],
      };
    });
  } catch (error) {
    if (error instanceof ImportRowsError) {
      throw refused(toPreview(importer, rows.length, error.issues));
    }
    throw translateWriteError(error);
  }
}
