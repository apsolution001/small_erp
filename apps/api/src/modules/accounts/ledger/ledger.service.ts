/**
 * Party Ledger report (read only; contract `partyLedgerQuerySchema` / `partyLedgerResponseSchema`):
 * - one party is required; it must be a party of the session's company (any status: history of an
 *   inactive party stays readable). Unknown or another company's party → field error on `partyId`;
 * - optional date range (`dateFrom` after `dateTo` → field error on `dateTo`);
 * - `openingBalance` = balance before `dateFrom` (0 without one); each row's `balance` is the
 *   running balance after it; totals and the closing balance cover the whole range (all pages);
 * - the export (all rows of the range) is audited; looking is not.
 */
import { paiseToMoney, toPaise, type PartyLedger, type ReportPartyType } from '@erp/shared';
import { writeAudit } from '../../../core/audit/audit.js';
import { fieldErrors } from '../../../core/http/app-error.js';
import type { ServiceContext } from '../../../core/tenant/request-scope.js';
import { withTenant, type TenantTx } from '../../../core/tenant/with-tenant.js';
import { assertDateRange } from '../accounts-dates.js';
import { partySource, type PartySource, type ReportParty } from '../party-sources.js';
import { ledgerOpening, ledgerRows, ledgerTotals, type LedgerRow } from './ledger.repo.js';

export interface LedgerQuery {
  page: number;
  pageSize: number;
  sort?: 'date' | undefined;
  dir: 'asc' | 'desc';
  partyType: ReportPartyType;
  partyId: string;
  dateFrom?: string | undefined;
  dateTo?: string | undefined;
}

export type LedgerExportQuery = Omit<LedgerQuery, 'page' | 'pageSize'>;

export interface LedgerExport {
  party: ReportParty & { type: ReportPartyType };
  nature: PartyLedger['nature'];
  dateFrom: string | undefined;
  openingBalance: string;
  closingBalance: string;
  rows: LedgerRow[];
}

function toRowAnswer(row: LedgerRow): PartyLedger['items'][number] {
  return {
    id: `${row.entryType}:${row.rowKey}`,
    date: row.date,
    entryType: row.entryType,
    documentId: row.documentId,
    number: row.number,
    reference: row.reference,
    debit: row.debit,
    credit: row.credit,
    tds: row.tds,
    balance: row.balance,
  };
}

async function checkedParty(
  t: TenantTx,
  source: PartySource,
  partyId: string,
): Promise<ReportParty> {
  const party = await source.findParty(t, partyId);
  if (party) return party;
  throw fieldErrors([
    {
      path: 'partyId',
      code: 'reference_not_found',
      message: `${source.label} not found. Choose one from the list.`,
    },
  ]);
}

/** Opening + the range's net movement on the party's natural side. */
function closingOf(source: PartySource, opening: string, debit: string, credit: string): string {
  const net =
    source.nature === 'PAYABLE'
      ? toPaise(credit) - toPaise(debit)
      : toPaise(debit) - toPaise(credit);
  return paiseToMoney(toPaise(opening) + net);
}

export function partyLedgerPage(ctx: ServiceContext, query: LedgerQuery): Promise<PartyLedger> {
  assertDateRange(query);
  const source = partySource(query.partyType);
  return withTenant(ctx.db, ctx.scope.companyId, async (t) => {
    const party = await checkedParty(t, source, query.partyId);
    const opening = await ledgerOpening(t, source, party.id, query.dateFrom);
    const totals = await ledgerTotals(t, source, party.id, query);
    const rows = await ledgerRows(t, source, party.id, query, opening, {
      limit: query.pageSize,
      offset: (query.page - 1) * query.pageSize,
    });
    return {
      party: { ...party, type: query.partyType },
      nature: source.nature,
      openingBalance: opening,
      totalDebit: totals.debit,
      totalCredit: totals.credit,
      closingBalance: closingOf(source, opening, totals.debit, totals.credit),
      items: rows.map(toRowAnswer),
      total: totals.count,
      page: query.page,
      pageSize: query.pageSize,
    };
  });
}

/** Every row of the range with the opening and closing balance, audited as one export. */
export function exportPartyLedger(
  ctx: ServiceContext,
  query: LedgerExportQuery,
): Promise<LedgerExport> {
  assertDateRange(query);
  const source = partySource(query.partyType);
  return withTenant(ctx.db, ctx.scope.companyId, async (t) => {
    const party = await checkedParty(t, source, query.partyId);
    const opening = await ledgerOpening(t, source, party.id, query.dateFrom);
    const totals = await ledgerTotals(t, source, party.id, query);
    const rows = await ledgerRows(t, source, party.id, query, opening, null);
    await writeAudit(t.tx, ctx.scope, {
      action: 'accounts.ledger.export',
      entityType: 'partyLedger',
      entityId: party.id,
      changes: {
        filters: {
          partyType: query.partyType,
          partyId: party.id,
          dateFrom: query.dateFrom ?? null,
          dateTo: query.dateTo ?? null,
          dir: query.dir,
        },
        rows: rows.length,
      },
    });
    return {
      party: { ...party, type: query.partyType },
      nature: source.nature,
      dateFrom: query.dateFrom,
      openingBalance: opening,
      closingBalance: closingOf(source, opening, totals.debit, totals.credit),
      rows,
    };
  });
}
