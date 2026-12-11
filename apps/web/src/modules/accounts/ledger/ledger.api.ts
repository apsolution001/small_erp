/**
 * Party Ledger report: API hooks, list config and paths (contract `@erp/shared`
 * accounts/reports.ts, `partyLedgerQuerySchema` / `partyLedgerResponseSchema`).
 *
 *   GET /accounts/ledger?partyType&partyId&dateFrom&dateTo&page&pageSize&dir
 *                                                   → useReport (party required: nothing without)
 *   GET /accounts/ledger/export?<same filters>      → useExport
 *
 * Suppliers only for now (`REPORT_PARTY_TYPES`); the customer tab joins with Sales.
 */
import { partyLedgerQuerySchema, partyLedgerResponseSchema } from '@erp/shared';
import type { ListConfig } from '@/components/data-table/list-state';
import { DATE_RANGE_FILTERS, isUuid } from '@/components/document/document-list';
import { createAccountsReportApi } from '../report-api';

export const partyLedgerApi = createAccountsReportApi({
  path: '/accounts/ledger',
  name: 'ledger',
  schema: partyLedgerResponseSchema,
  exportFileName: 'party-ledger.csv',
});

type LedgerSort = NonNullable<ReturnType<typeof partyLedgerQuerySchema.parse>['sort']>;

/** Sorted by date only (oldest first by default), from the shared query schema. */
export const PARTY_LEDGER_LIST: ListConfig<LedgerSort> = {
  sortable: partyLedgerQuerySchema.shape.sort.unwrap().options,
};

/** Filters kept in the URL: the party (required) and the date range. */
export const PARTY_LEDGER_URL_FILTERS = { partyId: isUuid, ...DATE_RANGE_FILTERS };

export const partyLedgerPaths = {
  page: '/accounts/ledger',
  /** The ledger of one supplier (supplier View page, outstanding rows). */
  forSupplier: (supplierId: string) =>
    `/accounts/ledger?${new URLSearchParams({ partyId: supplierId }).toString()}`,
};
