/**
 * Row-level building blocks every importer uses: shared-schema errors → row issues, a feature's
 * own field errors → row issues, duplicates inside the file, Yes/No cells.
 *
 * Pure, so they are unit-tested without a database.
 */
import type { z } from 'zod';
import { isAppError, type FieldIssue } from '../http/app-error.js';
import type { RowIssue } from './importer.js';

/** Maps a schema / field-error path (`billing.stateCode`, `lines.0.qty`) to a column key. */
export type ColumnOf = (path: string) => string | null;

/** The key two values are compared by: trimmed, any case (codes and names are unique that way). */
export function lowerKey(text: string): string {
  return text.trim().toLowerCase();
}

/** Row issues from a schema error, one per column (the first message of each column). */
export function rowIssuesFromFields(
  row: number,
  fields: readonly Pick<FieldIssue, 'path' | 'message'>[],
  columnOf: ColumnOf,
): RowIssue[] {
  const seen = new Set<string>();
  const issues: RowIssue[] = [];
  for (const field of fields) {
    const column = columnOf(field.path);
    const key = column ?? `?${field.path}`;
    if (seen.has(key)) continue;
    seen.add(key);
    issues.push({ row, column, message: field.message });
  }
  return issues;
}

/** Row issues from a failed `safeParse` of a shared schema. */
export function rowIssuesFromZod(row: number, error: z.ZodError, columnOf: ColumnOf): RowIssue[] {
  return rowIssuesFromFields(
    row,
    error.issues.map((issue) => ({
      path: issue.path.map(String).join('.'),
      message: issue.message,
    })),
    columnOf,
  );
}

/**
 * Runs a feature rule that throws a `validation_failed` field error (as the create API would) and
 * returns its fields instead. Any other error is rethrown.
 */
export function fieldIssuesOf(check: () => void): readonly FieldIssue[] {
  try {
    check();
    return [];
  } catch (error) {
    if (isAppError(error) && error.code === 'validation_failed') {
      const fields = error.details?.fields;
      if (Array.isArray(fields)) return fields as FieldIssue[];
    }
    throw error;
  }
}

export interface KeyedRow {
  readonly row: number;
  /** The value compared (already `lowerKey`-ed); null = blank, never a duplicate. */
  readonly key: string | null;
  /** The value as the user typed it, for the message. */
  readonly display: string;
}

/**
 * Every row whose key already appeared on an earlier row gets an issue on `column`
 * ("KG is also on row 3."). The first row of each key is left alone.
 */
export function duplicateIssues(
  rows: readonly KeyedRow[],
  column: string,
  what: string,
): RowIssue[] {
  const firstRow = new Map<string, number>();
  const issues: RowIssue[] = [];
  for (const { row, key, display } of rows) {
    if (key === null || key === '') continue;
    const first = firstRow.get(key);
    if (first === undefined) {
      firstRow.set(key, row);
    } else {
      issues.push({
        row,
        column,
        message: `${what} ${display} is also on row ${String(first)}. Each ${what.toLowerCase()} may appear only once in the file.`,
      });
    }
  }
  return issues;
}

const YES = new Set(['yes', 'y', 'true', '1']);
const NO = new Set(['no', 'n', 'false', '0']);

/** A Yes/No cell: blank → `fallback`; anything other than yes / no (any case, y/n, 1/0) → null. */
export function parseYesNo(text: string, fallback: boolean): boolean | null {
  const value = text.trim().toLowerCase();
  if (value === '') return fallback;
  if (YES.has(value)) return true;
  if (NO.has(value)) return false;
  return null;
}
