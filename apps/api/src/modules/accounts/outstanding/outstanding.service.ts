/**
 * Outstanding report (read only; contract `outstandingQuerySchema` / `outstandingResponseSchema`):
 * - Payable tab = suppliers, Receivable tab = customers (`party-sources.ts`);
 * - one row per open item: each posted bill / invoice with a balance, and the opening balance while part of
 *   it is unpaid; ageing by due date (a bill without one is due on its date) as of `asOf`
 *   (default: today in India);
 * - an optional party filter must name a party of the company (field error on `partyId`);
 * - the party summary shows the balance per bucket, the advances on account and net;
 * - the export (every row) is audited; looking is not.
 */
import { paiseToMoney, toPaise, type Outstanding, type ReportPartyType } from '@erp/shared';
import { writeAudit } from '../../../core/audit/audit.js';
import { todayInIndia } from '../../../core/dates/india-date.js';
import { fieldErrors } from '../../../core/http/app-error.js';
import type { ServiceContext } from '../../../core/tenant/request-scope.js';
import { withTenant, type TenantTx } from '../../../core/tenant/with-tenant.js';
import { partySource, type PartySource } from '../party-sources.js';
import {
  countOutstandingItems,
  outstandingItems,
  outstandingParties,
  type BucketAmounts,
  type OutstandingFilter,
  type OutstandingItem,
  type OutstandingPartyRow,
  type OutstandingSort,
} from './outstanding.repo.js';

export interface OutstandingQuery {
  page: number;
  pageSize: number;
  sort?: OutstandingSort | undefined;
  dir: 'asc' | 'desc';
  partyType: ReportPartyType;
  partyId?: string | undefined;
  asOf?: string | undefined;
}

export type OutstandingExportQuery = Omit<OutstandingQuery, 'page' | 'pageSize'>;

export interface OutstandingExport {
  asOf: string;
  rows: OutstandingItem[];
  parties: OutstandingPartyRow[];
}

const BUCKET_KEYS = ['NOT_DUE', 'D1_30', 'D31_60', 'D61_90', 'D90_PLUS'] as const;

function toRowAnswer(row: OutstandingItem): Outstanding['items'][number] {
  return {
    id: `${row.entryType}:${row.rowKey}`,
    party: { id: row.partyId, code: row.partyCode, name: row.partyName },
    entryType: row.entryType,
    documentId: row.documentId,
    number: row.number,
    reference: row.reference,
    documentDate: row.documentDate,
    dueDate: row.dueDate,
    total: row.total,
    paid: row.paid,
    balance: row.balance,
    daysOverdue: row.daysOverdue,
    bucket: row.bucket,
  };
}

function toPartyAnswer(row: OutstandingPartyRow): Outstanding['parties'][number] {
  return {
    party: { id: row.partyId, code: row.partyCode, name: row.partyName },
    balance: row.balance,
    buckets: row.buckets,
    onAccount: row.onAccount,
    net: row.net,
  };
}

/** Sum of every party line (exact, in paise). */
function totalsOf(parties: readonly OutstandingPartyRow[]): Outstanding['totals'] {
  const sum = (pick: (row: OutstandingPartyRow) => string) =>
    paiseToMoney(parties.reduce((total, row) => total + toPaise(pick(row)), 0n));
  const buckets = Object.fromEntries(
    BUCKET_KEYS.map((key) => [key, sum((row) => row.buckets[key])]),
  ) as unknown as BucketAmounts;
  return {
    balance: sum((row) => row.balance),
    buckets,
    onAccount: sum((row) => row.onAccount),
    net: sum((row) => row.net),
  };
}

async function checkParty(
  t: TenantTx,
  source: PartySource,
  partyId: string | undefined,
): Promise<void> {
  if (partyId === undefined) return;
  if (await source.findParty(t, partyId)) return;
  throw fieldErrors([
    {
      path: 'partyId',
      code: 'reference_not_found',
      message: `${source.label} not found. Choose one from the list.`,
    },
  ]);
}

function filterOf(query: OutstandingExportQuery): OutstandingFilter {
  return { partyId: query.partyId, asOf: query.asOf ?? todayInIndia() };
}

export function outstandingPage(
  ctx: ServiceContext,
  query: OutstandingQuery,
): Promise<Outstanding> {
  const source = partySource(query.partyType);
  const filter = filterOf(query);
  return withTenant(ctx.db, ctx.scope.companyId, async (t) => {
    await checkParty(t, source, filter.partyId);
    const rows = await outstandingItems(t, source, filter, query, {
      limit: query.pageSize,
      offset: (query.page - 1) * query.pageSize,
    });
    const parties = await outstandingParties(t, source, filter);
    return {
      partyType: query.partyType,
      asOf: filter.asOf,
      items: rows.map(toRowAnswer),
      total: await countOutstandingItems(t, source, filter),
      page: query.page,
      pageSize: query.pageSize,
      parties: parties.map(toPartyAnswer),
      totals: totalsOf(parties),
    };
  });
}

/** Every open item and the party summary, audited as one export. */
export function exportOutstanding(
  ctx: ServiceContext,
  query: OutstandingExportQuery,
): Promise<OutstandingExport> {
  const source = partySource(query.partyType);
  const filter = filterOf(query);
  return withTenant(ctx.db, ctx.scope.companyId, async (t) => {
    await checkParty(t, source, filter.partyId);
    const rows = await outstandingItems(t, source, filter, query, null);
    const parties = await outstandingParties(t, source, filter);
    await writeAudit(t.tx, ctx.scope, {
      action: 'accounts.outstanding.export',
      entityType: 'outstanding',
      changes: {
        filters: {
          partyType: query.partyType,
          partyId: filter.partyId ?? null,
          asOf: filter.asOf,
          sort: query.sort ?? null,
          dir: query.dir,
        },
        rows: rows.length,
      },
    });
    return { asOf: filter.asOf, rows, parties };
  });
}
