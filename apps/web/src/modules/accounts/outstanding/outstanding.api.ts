/**
 * Outstanding report: API hooks, list config and URL filters (contract `@erp/shared`
 * accounts/reports.ts, `outstandingQuerySchema` / `outstandingResponseSchema`).
 *
 *   GET /accounts/outstanding?partyType&partyId&asOf&page&pageSize&sort&dir   → useReport
 *   GET /accounts/outstanding/export?<same filters>                           → useExport
 *
 * Payable tab (suppliers) and Receivable tab (customers, `partyType=CUSTOMER`).
 */
import { outstandingQuerySchema, outstandingResponseSchema } from '@erp/shared';
import type { ListConfig } from '@/components/data-table/list-state';
import { isIsoDate, isUuid } from '@/components/document/document-list';
import { isReportPartyType } from '../party-sides';
import { createAccountsReportApi } from '../report-api';

export const outstandingApi = createAccountsReportApi({
  path: '/accounts/outstanding',
  name: 'outstanding',
  schema: outstandingResponseSchema,
  exportFileName: 'outstanding.xlsx',
});

type OutstandingSort = NonNullable<ReturnType<typeof outstandingQuerySchema.parse>['sort']>;

/** Sortable by party, due date, balance and days overdue (party, then oldest due, by default). */
export const OUTSTANDING_LIST: ListConfig<OutstandingSort> = {
  sortable: outstandingQuerySchema.shape.sort.unwrap().options,
};

/** Filters kept in the URL: the tab, one party and the ageing date (default today on the server). */
export const OUTSTANDING_URL_FILTERS = {
  partyType: isReportPartyType,
  partyId: isUuid,
  asOf: isIsoDate,
};
