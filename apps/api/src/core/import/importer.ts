/**
 * What one Excel import target (a master, Opening Stock) provides to the import pipeline
 * (`import.service.ts`). A feature writes ONE importer next to its own service
 * (`masters/uom/uom.import.ts`), reusing that feature's rules; the pipeline does the rest (file
 * checks, reading, tenant transaction, all-or-nothing, audit).
 *
 * - `validate` only READS. It runs for the preview and again inside the import's transaction, so
 *   both see the same rules. It must check EVERY row and report every problem (never stop at the
 *   first), resolve references by code in `t` (the session's company) only, and flag duplicates in
 *   the file and against the company's existing records.
 * - `write` runs only when `validate` found no issue, in the same transaction, and must not throw
 *   for rows `validate` accepted (except for a race with another user, which rolls back).
 */
import type { ImportTarget, PermissionKey } from '@erp/shared';
import type { SheetRow } from '../excel/sheet-reader.js';
import type { SheetColumn } from '../excel/sheet-columns.js';
import type { RequestScope } from '../tenant/request-scope.js';
import type { TenantTx } from '../tenant/with-tenant.js';

/** One problem: an Excel row (null = the whole file) and a column key (null = the whole row). */
export interface RowIssue {
  readonly row: number | null;
  readonly column: string | null;
  readonly message: string;
}

/**
 * Thrown by `write` when a rule enforced while writing (a race with another user after
 * `validate`) refuses rows: the transaction rolls back and the user gets these issues like any
 * preview error.
 */
export class ImportRowsError extends Error {
  override readonly name = 'ImportRowsError';
  constructor(readonly issues: readonly RowIssue[]) {
    super('excel import: rows refused while writing');
  }
}

export interface ImportValidation<TPrepared> {
  readonly issues: readonly RowIssue[];
  /** One prepared record per valid row (meaningful only when `issues` is empty). */
  readonly prepared: readonly TPrepared[];
}

export interface ImportWriteResult {
  /** Records (or stock lines) written. */
  readonly imported: number;
  /** Codes (or names) of the master records created, for the import's audit row. */
  readonly records: readonly string[];
  /** Numbers of documents created (Opening Stock). */
  readonly documents: readonly string[];
}

export interface ImportWriteContext {
  readonly scope: RequestScope;
  /** The uploaded file's name, cleaned (for notes and the audit trail). */
  readonly fileName: string;
}

export interface Importer<K extends string = string, TPrepared = unknown> {
  readonly target: ImportTarget;
  /** Data sheet name of the template (`Items`). */
  readonly sheetName: string;
  readonly columns: readonly SheetColumn<K>[];
  /** Rules specific to this import, for the template's Instructions sheet. */
  readonly rules: readonly string[];
  /** Entity type recorded on the import's audit row (`item`, `openingStock`). */
  readonly entityType: string;
  /**
   * Permissions needed on top of the target's `…import` one to preview or import, when `write`
   * does more than create records (Opening Stock creates AND posts documents).
   */
  readonly alsoRequires?: readonly PermissionKey[];
  validate(t: TenantTx, rows: readonly SheetRow<K>[]): Promise<ImportValidation<TPrepared>>;
  write(
    t: TenantTx,
    prepared: readonly TPrepared[],
    context: ImportWriteContext,
  ): Promise<ImportWriteResult>;
}
