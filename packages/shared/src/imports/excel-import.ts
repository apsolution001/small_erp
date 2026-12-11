/**
 * Excel import contract (README Phase 3, "Excel upload: masters and opening stock").
 *
 * Flow, per target (a master or Opening Stock):
 *
 *   GET  /api/imports/<path>/template   the .xlsx template                    <permission>
 *   POST /api/imports/<path>/preview    multipart `file` → ImportPreview      <permission>
 *   POST /api/imports/<path>            multipart `file` → ImportResult       <permission>
 *
 * - The preview validates EVERY row with the same shared Zod schemas the create API uses, plus the
 *   server rules (duplicate codes in the file and in the company, references by code resolved in
 *   the user's company only). Nothing is written.
 * - The import is ALL-OR-NOTHING: it validates the file again inside one transaction and writes
 *   every row, or refuses the whole file (400 `validation_failed`, `details.import` = the preview)
 *   when any row is invalid. The browser sends the same file again; the server keeps no upload.
 * - Imports only ADD records. A code that already exists is an error, never an update.
 *
 * Limits are enforced by the API; the web app shows them.
 */
import { z } from 'zod';
import type { PermissionKey } from '../core/permissions.js';

/** Largest accepted file (bytes). */
export const IMPORT_MAX_FILE_BYTES = 5 * 1024 * 1024;

/** Most data rows one file may hold (rows below the header, blank rows not counted). */
export const IMPORT_MAX_ROWS = 5000;

/** Most row errors one answer lists; `errorCount` still counts all of them. */
export const IMPORT_MAX_LISTED_ERRORS = 1000;

/** The multipart field the file is sent in. */
export const IMPORT_FILE_FIELD = 'file';

export const IMPORT_TARGETS = [
  'uom',
  'paymentTerm',
  'warehouse',
  'customer',
  'supplier',
  'item',
  'openingStock',
] as const;
export const importTargetSchema = z.enum(IMPORT_TARGETS);
export type ImportTarget = z.infer<typeof importTargetSchema>;

export interface ImportTargetDefinition {
  /** URL segment below `/api/imports/`. */
  readonly path: string;
  /** What the records are called, plural ("units"). */
  readonly label: string;
  /** The permission every import route of the target checks. */
  readonly permission: PermissionKey;
  /** Template file name. */
  readonly fileName: string;
}

export const IMPORT_TARGET_DEFINITIONS = {
  uom: {
    path: 'uoms',
    label: 'units',
    permission: 'masters.uom.import',
    fileName: 'units-import.xlsx',
  },
  paymentTerm: {
    path: 'payment-terms',
    label: 'payment terms',
    permission: 'masters.paymentTerm.import',
    fileName: 'payment-terms-import.xlsx',
  },
  warehouse: {
    path: 'warehouses',
    label: 'warehouses',
    permission: 'masters.warehouse.import',
    fileName: 'warehouses-import.xlsx',
  },
  customer: {
    path: 'customers',
    label: 'customers',
    permission: 'masters.customer.import',
    fileName: 'customers-import.xlsx',
  },
  supplier: {
    path: 'suppliers',
    label: 'suppliers',
    permission: 'masters.supplier.import',
    fileName: 'suppliers-import.xlsx',
  },
  item: {
    path: 'items',
    label: 'items',
    permission: 'masters.item.import',
    fileName: 'items-import.xlsx',
  },
  openingStock: {
    path: 'opening-stock',
    label: 'opening stock lines',
    permission: 'inventory.openingStock.import',
    fileName: 'opening-stock-import.xlsx',
  },
} as const satisfies Record<ImportTarget, ImportTargetDefinition>;

/** API path of a target's import, below `/api` (e.g. `/imports/uoms`). */
export function importPath(target: ImportTarget): string {
  return `/imports/${IMPORT_TARGET_DEFINITIONS[target].path}`;
}

/**
 * One problem of the file. `row` is the Excel row number (the header is row 1) and `column` the
 * template header; both are null for a problem of the whole file (a missing column, a duplicate
 * across rows is reported on each later row).
 */
export const importRowErrorSchema = z.object({
  row: z.int().positive().nullable(),
  column: z.string().nullable(),
  message: z.string(),
});
export type ImportRowError = z.infer<typeof importRowErrorSchema>;

export const importPreviewSchema = z.object({
  target: importTargetSchema,
  /** Data rows found (blank rows skipped). */
  rows: z.int().nonnegative(),
  /** Rows with at least one error. */
  invalidRows: z.int().nonnegative(),
  /** Every error found; `errors` lists at most `IMPORT_MAX_LISTED_ERRORS` of them. */
  errorCount: z.int().nonnegative(),
  errors: z.array(importRowErrorSchema),
});
export type ImportPreview = z.infer<typeof importPreviewSchema>;

export const importResultSchema = z.object({
  target: importTargetSchema,
  /** Records (masters) or stock lines (opening stock) written. */
  imported: z.int().nonnegative(),
  /** Opening stock only: the posted documents' numbers. Empty for masters. */
  documents: z.array(z.string()),
});
export type ImportResult = z.infer<typeof importResultSchema>;

/** `details` of the 400 answer of an import refused because a row is invalid. */
export const importRefusedDetailsSchema = z.object({ import: importPreviewSchema });
