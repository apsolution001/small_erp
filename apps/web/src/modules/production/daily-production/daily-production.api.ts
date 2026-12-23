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
 *   GET    /production/daily-production/templates        → useDailyProductionTemplates
 *
 * Posting or cancelling changes the stock, so every `['inventory']` cache (the reports, the low
 * stock count) is refreshed too.
 */
import {
  dailyProductionListQuerySchema,
  dailyProductionListResponseSchema,
  dailyProductionSchema,
  dailyProductionTemplatesResponseSchema,
  type DailyProduction,
  type DailyProductionInput,
  type DailyProductionRow,
} from '@erp/shared';
import { useQuery } from '@tanstack/react-query';
import { createDocumentApi } from '@/components/document/document-api';
import {
  DATE_RANGE_FILTERS,
  documentListConfig,
  isUuid,
} from '@/components/document/document-list';
import { api } from '@/core/api/client';

const DAILY_PRODUCTION_PATH = '/production/daily-production';

export const dailyProductionApi = createDocumentApi<
  DailyProduction,
  DailyProductionRow,
  DailyProductionInput
>({
  path: DAILY_PRODUCTION_PATH,
  key: ['production', 'dailyProduction'],
  recordSchema: dailyProductionSchema,
  listSchema: dailyProductionListResponseSchema,
  exportFileName: 'daily-production.xlsx',
  related: [['inventory']],
});

/**
 * Earlier productions to start a new entry from, loaded once `enabled` (the menu is open). The key
 * is below the feature's key, so posting or cancelling an entry refreshes it.
 */
export function useDailyProductionTemplates(enabled: boolean) {
  return useQuery({
    queryKey: [...dailyProductionApi.keys.all, 'templates'],
    queryFn: ({ signal }) =>
      api.get(`${DAILY_PRODUCTION_PATH}/templates`, dailyProductionTemplatesResponseSchema, {
        signal,
      }),
    enabled,
  });
}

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
