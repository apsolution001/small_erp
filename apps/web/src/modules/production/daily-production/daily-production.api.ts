/**
 * Daily production: API hooks, list config and page paths (contract `@erp/shared`
 * production/production.ts; hooks from `createDocumentApi`).
 *
 *   GET    /production/daily-production?page&pageSize&q&sort&dir&status&itemId&dateFrom&dateTo
 *                                                                          → useList
 *   GET    /production/daily-production/:id                                → useRecord
 *   POST   /production/daily-production            (DRAFT; also Copy to New) → useCreate
 *   PATCH  /production/daily-production/:id        (DRAFT only)            → useUpdate
 *   DELETE /production/daily-production/:id        (DRAFT only)            → useDelete
 *   POST   /production/daily-production/:id/post   (number; FG/scrap IN, RM OUT) → usePost
 *   POST   /production/daily-production/:id/cancel (reversed; refused if short)  → useCancel
 *   GET    /production/daily-production/export?<list filters>             → useExport
 *
 * Posting or cancelling changes the stock, so every `['inventory']` cache (the reports, the low
 * stock count) is refreshed too.
 */
import {
  dailyProductionListQuerySchema,
  dailyProductionListResponseSchema,
  dailyProductionSchema,
  type DailyProduction,
  type DailyProductionInput,
  type DailyProductionRow,
} from '@erp/shared';
import { createDocumentApi } from '@/components/document/document-api';
import {
  DATE_RANGE_FILTERS,
  documentListConfig,
  isUuid,
} from '@/components/document/document-list';

export const dailyProductionApi = createDocumentApi<
  DailyProduction,
  DailyProductionRow,
  DailyProductionInput
>({
  path: '/production/daily-production',
  key: ['production', 'dailyProduction'],
  recordSchema: dailyProductionSchema,
  listSchema: dailyProductionListResponseSchema,
  exportFileName: 'daily-production.xlsx',
  related: [['inventory']],
});

/** Sortable columns and the status filter, from the shared schema so they match the API. */
export const DAILY_PRODUCTION_LIST = documentListConfig(dailyProductionListQuerySchema);

/** Filters kept in the URL: item (on any line) and document date range. */
export const DAILY_PRODUCTION_URL_FILTERS = { itemId: isUuid, ...DATE_RANGE_FILTERS };

/** `?copyFrom=<id>` on the New page: Copy to New from that entry. */
export const COPY_FROM_PARAM = 'copyFrom';

export const dailyProductionPaths = {
  list: '/production/daily-production',
  create: '/production/daily-production/new',
  copy: (id: string) => `/production/daily-production/new?${COPY_FROM_PARAM}=${id}`,
  view: (id: string) => `/production/daily-production/${id}`,
  edit: (id: string) => `/production/daily-production/${id}/edit`,
};
