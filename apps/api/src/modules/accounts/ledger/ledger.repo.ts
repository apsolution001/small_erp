/**
 * Party Ledger queries (read only), over the party type's ledger entries (`party-sources.ts`):
 *
 * - order: date, then opening balance → bills/invoices → payments/receipts on the same day, then
 *   number and id (unique, so pages never repeat or skip a row);
 * - running balance: a window sum over the range's rows in that order, plus the balance before the
 *   range; window functions run before ORDER BY / LIMIT, so every page (and the descending order)
 *   shows the same balance for a row;
 * - signs follow the party's nature (PAYABLE: credit − debit; RECEIVABLE: debit − credit).
 *
 * Values are cast to text in SQL (`YYYY-MM-DD`, `numeric(15,2)`), so no driver parsing applies.
 */
import type { LedgerEntryType } from '@erp/shared';
import { sql, type SQL } from 'drizzle-orm';
import type { TenantTx } from '../../../core/tenant/with-tenant.js';
import type { PartySource } from '../party-sources.js';

export interface LedgerRange {
  dateFrom?: string | undefined;
  dateTo?: string | undefined;
}

export interface LedgerRow {
  entryType: LedgerEntryType;
  documentId: string | null;
  rowKey: string;
  date: string;
  number: string | null;
  reference: string | null;
  debit: string;
  credit: string;
  tds: string;
  balance: string;
}

interface RawLedgerRow extends Record<string, unknown> {
  entry_type: LedgerRow['entryType'];
  document_id: string | null;
  row_key: string;
  entry_date: string;
  number: string | null;
  reference: string | null;
  debit: string;
  credit: string;
  tds: string;
  balance: string;
}

const MONEY = sql.raw('numeric(15,2)');

function signed(source: PartySource): SQL {
  return source.nature === 'PAYABLE' ? sql`(e.credit - e.debit)` : sql`(e.debit - e.credit)`;
}

function rangeWhere(range: LedgerRange): SQL {
  return sql.join(
    [
      sql`true`,
      range.dateFrom === undefined ? sql`true` : sql`e.entry_date >= ${range.dateFrom}::date`,
      range.dateTo === undefined ? sql`true` : sql`e.entry_date <= ${range.dateTo}::date`,
    ],
    sql` and `,
  );
}

const CHRONOLOGICAL = sql`e.entry_date, e.kind_order, e.number nulls first, e.row_key`;

/** Balance before `dateFrom` (`"0.00"` without a start date: the ledger starts at nothing). */
export async function ledgerOpening(
  t: TenantTx,
  source: PartySource,
  partyId: string,
  dateFrom: string | undefined,
): Promise<string> {
  if (dateFrom === undefined) return '0.00';
  const [row] = await t.tx.execute<{ total: string }>(sql`
    select coalesce(sum(${signed(source)}), 0)::${MONEY}::text as total
    from (${source.ledgerEntries(t, partyId)}) e
    where e.entry_date < ${dateFrom}::date`);
  return row?.total ?? '0.00';
}

/** Debit and credit totals and the number of rows in the range. */
export async function ledgerTotals(
  t: TenantTx,
  source: PartySource,
  partyId: string,
  range: LedgerRange,
): Promise<{ debit: string; credit: string; count: number }> {
  const [row] = await t.tx.execute<{ debit: string; credit: string; count: string }>(sql`
    select coalesce(sum(e.debit), 0)::${MONEY}::text as debit,
           coalesce(sum(e.credit), 0)::${MONEY}::text as credit,
           count(*)::text as count
    from (${source.ledgerEntries(t, partyId)}) e
    where ${rangeWhere(range)}`);
  return {
    debit: row?.debit ?? '0.00',
    credit: row?.credit ?? '0.00',
    count: Number(row?.count ?? '0'),
  };
}

/** The range's rows with their running balance, in `dir` order; `limit` null = every row. */
export async function ledgerRows(
  t: TenantTx,
  source: PartySource,
  partyId: string,
  range: LedgerRange & { dir: 'asc' | 'desc' },
  opening: string,
  page: { limit: number; offset: number } | null,
): Promise<LedgerRow[]> {
  const order =
    range.dir === 'desc'
      ? sql`e.entry_date desc, e.kind_order desc, e.number desc nulls last, e.row_key desc`
      : CHRONOLOGICAL;
  const paging = page === null ? sql`` : sql`limit ${page.limit} offset ${page.offset}`;
  const rows = await t.tx.execute<RawLedgerRow>(sql`
    select e.entry_type, e.document_id::text as document_id, e.row_key::text as row_key,
           to_char(e.entry_date, 'YYYY-MM-DD') as entry_date, e.number, e.reference,
           e.debit::${MONEY}::text as debit, e.credit::${MONEY}::text as credit,
           e.tds::${MONEY}::text as tds,
           (${opening}::numeric + sum(${signed(source)}) over (
             order by ${CHRONOLOGICAL} rows between unbounded preceding and current row
           ))::${MONEY}::text as balance
    from (${source.ledgerEntries(t, partyId)}) e
    where ${rangeWhere(range)}
    order by ${order}
    ${paging}`);
  return rows.map((row) => ({
    entryType: row.entry_type,
    documentId: row.document_id,
    rowKey: row.row_key,
    date: row.entry_date,
    number: row.number,
    reference: row.reference,
    debit: row.debit,
    credit: row.credit,
    tds: row.tds,
    balance: row.balance,
  }));
}
