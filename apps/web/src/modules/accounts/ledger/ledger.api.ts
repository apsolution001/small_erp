/**
 * Party Ledger report: API hooks, list config and paths (contract `@erp/shared`
 * accounts/reports.ts, `partyLedgerQuerySchema` / `partyLedgerResponseSchema`).
 *
 *   GET /accounts/ledger?partyType&partyId&dateFrom&dateTo&page&pageSize&dir
 *                                                   → useReport (party required: nothing without)
 *   GET /accounts/ledger/export?<same filters>      → useExport
 *
 * Suppliers or customers (`partyType`, kept in the URL; suppliers when absent).
 */
import { partyLedgerQuerySchema, partyLedgerResponseSchema } from '@erp/shared';
import type { ListConfig } from '@/components/data-table/list-state';
import { DATE_RANGE_FILTERS, isUuid } from '@/components/document/document-list';
import { isReportPartyType } from '../party-sides';
import { createAccountsReportApi } from '../report-api';

export const partyLedgerApi = createAccountsReportApi({
  path: '/accounts/ledger',
  name: 'ledger',
  schema: partyLedgerResponseSchema,
  exportFileName: 'party-ledger.xlsx',
});

type LedgerSort = NonNullable<ReturnType<typeof partyLedgerQuerySchema.parse>['sort']>;

/** Sorted by date only (oldest first by default), from the shared query schema. */
export const PARTY_LEDGER_LIST: ListConfig<LedgerSort> = {
  sortable: partyLedgerQuerySchema.shape.sort.unwrap().options,
};

/** Filters kept in the URL: the party type, the party (required) and the date range. */
export const PARTY_LEDGER_URL_FILTERS = {
  partyType: isReportPartyType,
  partyId: isUuid,
  ...DATE_RANGE_FILTERS,
};

export const partyLedgerPaths = {
  page: '/accounts/ledger',
  /** The ledger of one party (outstanding rows). */
  forParty: (partyType: 'SUPPLIER' | 'CUSTOMER', partyId: string) =>
    `/accounts/ledger?${new URLSearchParams({ partyType, partyId }).toString()}`,
};
