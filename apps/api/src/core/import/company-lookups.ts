/**
 * Batch lookups an importer runs against the SESSION'S company (multi-tenant-rules): which codes
 * already exist, and which records a code in the file refers to. Every query runs on a `TenantTx`
 * and filters by `t.companyId` explicitly (RLS is the second safety net), so a code that belongs
 * to another company simply does not resolve.
 *
 * Keys are compared as `lower(trim(text))`, the same way the masters' unique indexes compare them
 * (`lower(code)` per company). Large files are looked up in chunks to keep each statement small.
 */
import { and, eq, inArray, sql, type SQL } from 'drizzle-orm';
import type { AnyPgColumn, PgTable } from 'drizzle-orm/pg-core';
import type { TenantTx } from '../tenant/with-tenant.js';
import { batches } from './batches.js';
import { lowerKey, type ColumnOf } from './row-checks.js';
import type { RowIssue } from './importer.js';

/** Keys per `lower(key) IN (…)` lookup. */
const LOOKUP_BATCH = 1000;

/** The table columns a lookup needs. `key` is the code (or the name, for payment terms). */
export interface LookupTable {
  readonly table: PgTable;
  readonly companyId: AnyPgColumn;
  readonly key: AnyPgColumn;
}

export interface ReferenceTable extends LookupTable {
  readonly id: AnyPgColumn;
  readonly isActive: AnyPgColumn;
}

/** A record a file refers to by code. */
export interface CompanyRef {
  readonly id: string;
  readonly isActive: boolean;
  /** The code (or name) as stored. */
  readonly display: string;
}

function distinctKeys(texts: Iterable<string>): string[] {
  const keys = new Set<string>();
  for (const text of texts) {
    const key = lowerKey(text);
    if (key !== '') keys.add(key);
  }
  return [...keys];
}

const chunks = <T>(values: readonly T[]): T[][] => batches(values, LOOKUP_BATCH);

function keyIn(column: AnyPgColumn, keys: readonly string[]): SQL {
  return inArray(sql`lower(${column})`, [...keys]);
}

/** Of `texts`, the keys (lower-cased) that already exist in the company, active or not. */
export async function existingKeys(
  t: TenantTx,
  lookup: LookupTable,
  texts: Iterable<string>,
): Promise<Set<string>> {
  const found = new Set<string>();
  for (const part of chunks(distinctKeys(texts))) {
    const rows = await t.tx
      .select({ key: sql<string>`lower(${lookup.key})` })
      .from(lookup.table)
      .where(and(eq(lookup.companyId, t.companyId), keyIn(lookup.key, part)));
    for (const row of rows) found.add(row.key);
  }
  return found;
}

/** The company's records whose key is one of `texts`, by lower-cased key (any status). */
export async function companyRefs(
  t: TenantTx,
  lookup: ReferenceTable,
  texts: Iterable<string>,
): Promise<Map<string, CompanyRef>> {
  const found = new Map<string, CompanyRef>();
  for (const part of chunks(distinctKeys(texts))) {
    const rows = await t.tx
      .select({ id: lookup.id, isActive: lookup.isActive, display: lookup.key })
      .from(lookup.table)
      .where(and(eq(lookup.companyId, t.companyId), keyIn(lookup.key, part)));
    for (const row of rows) {
      const ref = row as { id: string; isActive: boolean; display: string };
      found.set(lowerKey(ref.display), ref);
    }
  }
  return found;
}

/**
 * Resolves the reference typed in a cell. Blank → null with no issue (the caller's schema decides
 * if it is required). Unknown in this company or inactive → null plus an issue on `column`.
 */
export function resolveRef(
  refs: ReadonlyMap<string, CompanyRef>,
  text: string,
  issue: { row: number; column: string; label: string; addFirst: string },
  issues: RowIssue[],
): CompanyRef | null {
  const key = lowerKey(text);
  if (key === '') return null;
  const ref = refs.get(key);
  if (!ref) {
    issues.push({
      row: issue.row,
      column: issue.column,
      message: `${issue.label} ${text.trim()} was not found. Check the spelling, or ${issue.addFirst} first.`,
    });
    return null;
  }
  if (!ref.isActive) {
    issues.push({
      row: issue.row,
      column: issue.column,
      message: `${issue.label} ${ref.display} is inactive. Activate it or use an active one.`,
    });
    return null;
  }
  return ref;
}

/** A path → column map from a fixed table (`{ 'billing.stateCode': 'billingState' }`). */
export function columnMap(map: Readonly<Record<string, string>>): ColumnOf {
  return (path) => map[path] ?? null;
}
