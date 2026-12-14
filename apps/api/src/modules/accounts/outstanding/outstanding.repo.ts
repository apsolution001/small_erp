/**
 * Outstanding report queries (read only), over the party type's open items (`party-sources.ts`).
 *
 * Everything is AS OF `asOf`: only documents dated on or before it, paid amounts and advances from
 * posted payments / receipts dated on or before it (`party-sources.ts`).
 *
 * Ageing by due date as of `asOf`: days overdue = asOf − due date (0 when not yet due);
 * buckets Not due / 1–30 / 31–60 / 61–90 / 90+. Rows are paged; the party summary (balance per
 * bucket, on-account advances, net) covers every party of the filter. Values are cast to text in
 * SQL, so no driver parsing applies.
 */
import type { AgeingBucket, OutstandingEntryType } from '@erp/shared';
import { sql, type SQL } from 'drizzle-orm';
import type { TenantTx } from '../../../core/tenant/with-tenant.js';
import type { PartySource } from '../party-sources.js';

export type OutstandingSort = 'party' | 'dueDate' | 'balance' | 'daysOverdue';

export interface OutstandingFilter {
  partyId?: string | undefined;
  asOf: string;
}

export interface OutstandingItem {
  rowKey: string;
  partyId: string;
  partyCode: string;
  partyName: string;
  entryType: OutstandingEntryType;
  documentId: string | null;
  number: string | null;
  reference: string | null;
  documentDate: string;
  dueDate: string;
  total: string;
  paid: string;
  balance: string;
  daysOverdue: number;
  bucket: AgeingBucket;
}

export interface BucketAmounts {
  NOT_DUE: string;
  D1_30: string;
  D31_60: string;
  D61_90: string;
  D90_PLUS: string;
}

export interface OutstandingPartyRow {
  partyId: string;
  partyCode: string;
  partyName: string;
  balance: string;
  buckets: BucketAmounts;
  onAccount: string;
  net: string;
}

const MONEY = sql.raw('numeric(15,2)');

/** Open items with balance, days overdue and bucket as of the filter's date. */
function aged(t: TenantTx, source: PartySource, filter: OutstandingFilter): SQL {
  const days = sql`greatest((${filter.asOf}::date - o.due_date), 0)`;
  return sql`
    select o.*, (o.total - o.paid) as balance, ${days} as days_overdue,
           case
             when ${days} = 0 then 'NOT_DUE'
             when ${days} <= 30 then 'D1_30'
             when ${days} <= 60 then 'D31_60'
             when ${days} <= 90 then 'D61_90'
             else 'D90_PLUS'
           end as bucket
    from (${source.openItems(t, filter.partyId, filter.asOf)}) o`;
}

const SORTS: Readonly<Record<OutstandingSort, SQL>> = {
  party: sql`lower(a.party_name)`,
  dueDate: sql`a.due_date`,
  balance: sql`a.balance`,
  daysOverdue: sql`a.days_overdue`,
};

interface RawItem extends Record<string, unknown> {
  row_key: string;
  party_id: string;
  party_code: string;
  party_name: string;
  entry_type: OutstandingItem['entryType'];
  document_id: string | null;
  number: string | null;
  reference: string | null;
  document_date: string;
  due_date: string;
  total: string;
  paid: string;
  balance: string;
  /** `int` (the driver may hand it over as text). */
  days_overdue: number | string;
  bucket: AgeingBucket;
}

/**
 * Open items in the chosen order (default: party name, then oldest due first), with a unique
 * tie-break so pages never repeat or skip a row. `page` null = every row (export).
 */
export async function outstandingItems(
  t: TenantTx,
  source: PartySource,
  filter: OutstandingFilter,
  order: { sort?: OutstandingSort | undefined; dir: 'asc' | 'desc' },
  page: { limit: number; offset: number } | null,
): Promise<OutstandingItem[]> {
  const direction = sql.raw(order.dir === 'desc' ? 'desc' : 'asc');
  const primary = SORTS[order.sort ?? 'party'];
  const paging = page === null ? sql`` : sql`limit ${page.limit} offset ${page.offset}`;
  const rows = await t.tx.execute<RawItem>(sql`
    select a.row_key::text as row_key, a.party_id::text as party_id, a.party_code, a.party_name,
           a.entry_type, a.document_id::text as document_id, a.number, a.reference,
           to_char(a.document_date, 'YYYY-MM-DD') as document_date,
           to_char(a.due_date, 'YYYY-MM-DD') as due_date,
           a.total::${MONEY}::text as total, a.paid::${MONEY}::text as paid,
           a.balance::${MONEY}::text as balance, a.days_overdue::int as days_overdue, a.bucket
    from (${aged(t, source, filter)}) a
    order by ${primary} ${direction}, a.due_date ${direction}, a.number ${direction} nulls first,
             a.row_key ${direction}
    ${paging}`);
  return rows.map((row) => ({
    rowKey: row.row_key,
    partyId: row.party_id,
    partyCode: row.party_code,
    partyName: row.party_name,
    entryType: row.entry_type,
    documentId: row.document_id,
    number: row.number,
    reference: row.reference,
    documentDate: row.document_date,
    dueDate: row.due_date,
    total: row.total,
    paid: row.paid,
    balance: row.balance,
    daysOverdue: Number(row.days_overdue),
    bucket: row.bucket,
  }));
}

export async function countOutstandingItems(
  t: TenantTx,
  source: PartySource,
  filter: OutstandingFilter,
): Promise<number> {
  const [row] = await t.tx.execute<{ total: string }>(sql`
    select count(*)::text as total from (${source.openItems(t, filter.partyId, filter.asOf)}) o`);
  return Number(row?.total ?? '0');
}

interface RawParty extends Record<string, unknown> {
  party_id: string;
  party_code: string;
  party_name: string;
  balance: string;
  not_due: string;
  d1_30: string;
  d31_60: string;
  d61_90: string;
  d90_plus: string;
  on_account: string;
  net: string;
}

const bucketSum = (bucket: AgeingBucket) =>
  sql`coalesce(sum(a.balance) filter (where a.bucket = ${bucket}), 0)`;

/**
 * One line per party with an open item or on-account money: balance per bucket, the advances on
 * account and net = balance − on account; by party name.
 */
export async function outstandingParties(
  t: TenantTx,
  source: PartySource,
  filter: OutstandingFilter,
): Promise<OutstandingPartyRow[]> {
  const rows = await t.tx.execute<RawParty>(sql`
    with items as (
      select a.party_id, a.party_code, a.party_name,
             sum(a.balance) as balance,
             ${bucketSum('NOT_DUE')} as not_due, ${bucketSum('D1_30')} as d1_30,
             ${bucketSum('D31_60')} as d31_60, ${bucketSum('D61_90')} as d61_90,
             ${bucketSum('D90_PLUS')} as d90_plus
      from (${aged(t, source, filter)}) a
      group by a.party_id, a.party_code, a.party_name
    ),
    advances as (${source.onAccount(t, filter.partyId, filter.asOf)})
    select coalesce(i.party_id, v.party_id)::text as party_id,
           coalesce(i.party_code, v.party_code) as party_code,
           coalesce(i.party_name, v.party_name) as party_name,
           coalesce(i.balance, 0)::${MONEY}::text as balance,
           coalesce(i.not_due, 0)::${MONEY}::text as not_due,
           coalesce(i.d1_30, 0)::${MONEY}::text as d1_30,
           coalesce(i.d31_60, 0)::${MONEY}::text as d31_60,
           coalesce(i.d61_90, 0)::${MONEY}::text as d61_90,
           coalesce(i.d90_plus, 0)::${MONEY}::text as d90_plus,
           coalesce(v.amount, 0)::${MONEY}::text as on_account,
           (coalesce(i.balance, 0) - coalesce(v.amount, 0))::${MONEY}::text as net
    from items i
    full join advances v on v.party_id = i.party_id
    order by lower(coalesce(i.party_name, v.party_name)), coalesce(i.party_id, v.party_id)`);
  return rows.map((row) => ({
    partyId: row.party_id,
    partyCode: row.party_code,
    partyName: row.party_name,
    balance: row.balance,
    buckets: {
      NOT_DUE: row.not_due,
      D1_30: row.d1_30,
      D31_60: row.d31_60,
      D61_90: row.d61_90,
      D90_PLUS: row.d90_plus,
    },
    onAccount: row.on_account,
    net: row.net,
  }));
}
