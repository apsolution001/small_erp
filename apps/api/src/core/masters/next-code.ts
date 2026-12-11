/**
 * Auto, editable master codes (owner decision 2026-12-09): `GET …/next-code` suggests
 * `<PREFIX>-0001`, `<PREFIX>-0002` … by scanning the highest numeric suffix already used with that
 * prefix in the company. The user may change the suggestion; uniqueness is enforced by the
 * table's `(company_id, lower(code))` unique index (a clash → field error on `code`), so two users
 * taking the same suggestion at the same moment cannot both save it.
 *
 * UOM has no auto code (its code is the unit symbol) and Payment terms have no code.
 */
import { and, eq, sql, type AnyColumn } from 'drizzle-orm';
import type { PgTable } from 'drizzle-orm/pg-core';
import type { TenantTx } from '../tenant/with-tenant.js';

export const CODE_PREFIXES = {
  customer: 'CUST',
  supplier: 'SUPP',
  item: 'ITEM',
  warehouse: 'WH',
  project: 'PRJ',
} as const;
export type CodedMaster = keyof typeof CODE_PREFIXES;

/** Digits of the numeric suffix: at least 4 (`0001`), more once the series passes 9999. */
const MIN_DIGITS = 4;
/** Longer suffixes are ignored (not a generated code; also keeps the cast inside bigint). */
const MAX_SUFFIX_DIGITS = 9;

export interface CodeColumns {
  table: PgTable;
  code: AnyColumn;
  companyId: AnyColumn;
}

/** `PREFIX-` + (highest numeric suffix + 1), zero-padded to at least 4 digits. */
export function formatCode(prefix: string, highest: number | null): string {
  return `${prefix}-${String((highest ?? 0) + 1).padStart(MIN_DIGITS, '0')}`;
}

export async function nextCode(t: TenantTx, columns: CodeColumns, prefix: string): Promise<string> {
  if (!/^[A-Z]{1,10}$/.test(prefix)) throw new Error(`Invalid code prefix "${prefix}"`);
  const pattern = `^${prefix}-([0-9]{1,${String(MAX_SUFFIX_DIGITS)}})$`;
  const [row] = await t.tx
    .select({
      highest: sql<string | null>`max((substring(upper(${columns.code}) from ${pattern}))::bigint)`,
    })
    .from(columns.table)
    .where(
      and(eq(columns.companyId, t.companyId), sql`upper(${columns.code}) like ${`${prefix}-%`}`),
    );
  const highest = row?.highest == null ? null : Number(row.highest);
  return formatCode(prefix, highest);
}
