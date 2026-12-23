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
 *   GET    /production/daily-production/templates                             → useProductionTemplates
 *   GET / POST / DELETE …/templates[/:id]  → useProductionTemplate, useSave…, useDelete…
 *
 * Posting or cancelling changes the stock, so every `['inventory']` cache (the reports, the low
 * stock count) is refreshed too.
 */
import {
  dailyProductionListQuerySchema,
  dailyProductionListResponseSchema,
  dailyProductionSchema,
  productionTemplateSchema,
  productionTemplatesResponseSchema,
  type DailyProduction,
  type DailyProductionInput,
  type DailyProductionRow,
  type ProductionTemplateInput,
} from '@erp/shared';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { z } from 'zod';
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

const TEMPLATES_PATH = `${DAILY_PRODUCTION_PATH}/templates`;
const templateKeys = {
  list: [...dailyProductionApi.keys.all, 'templates'],
  detail: (id: string | null) => [...dailyProductionApi.keys.all, 'templates', id],
};

/** The company's saved templates by name, loaded once `enabled` (the menu is open). */
export function useProductionTemplates(enabled: boolean) {
  return useQuery({
    queryKey: templateKeys.list,
    queryFn: ({ signal }) => api.get(TEMPLATES_PATH, productionTemplatesResponseSchema, { signal }),
    enabled,
  });
}

export function useProductionTemplate(id: string | null) {
  return useQuery({
    queryKey: templateKeys.detail(id),
    queryFn: ({ signal }) =>
      api.get(`${TEMPLATES_PATH}/${id ?? ''}`, productionTemplateSchema, { signal }),
    enabled: id !== null,
  });
}

/** `exact`: only the list is read again, not the template open on the page (it may be deleted). */
function useRefreshTemplates() {
  const queryClient = useQueryClient();
  return () => {
    void queryClient.invalidateQueries({ queryKey: templateKeys.list, exact: true });
  };
}

export function useSaveProductionTemplate() {
  const refresh = useRefreshTemplates();
  return useMutation({
    mutationFn: (input: ProductionTemplateInput) =>
      api.post(TEMPLATES_PATH, productionTemplateSchema, input),
    onSuccess: refresh,
  });
}

export function useDeleteProductionTemplate(id: string) {
  const refresh = useRefreshTemplates();
  return useMutation({
    mutationFn: () => api.delete(`${TEMPLATES_PATH}/${id}`, z.unknown()),
    onSuccess: refresh,
  });
}

/** Sortable columns and the status filter, from the shared schema so they match the API. */
export const DAILY_PRODUCTION_LIST = documentListConfig(dailyProductionListQuerySchema);

/** Filters kept in the URL: item (on any line) and document date range. */
export const DAILY_PRODUCTION_URL_FILTERS = { itemId: isUuid, ...DATE_RANGE_FILTERS };

/** `?copyFrom=<id>` on the New page: Copy to New from that entry. */
export const COPY_FROM_PARAM = 'copyFrom';
/** `?template=<id>` on the New page: start from that saved template. */
export const TEMPLATE_PARAM = 'template';

export const dailyProductionPaths = {
  list: '/production/daily-production',
  create: '/production/daily-production/new',
  copy: (id: string) => `/production/daily-production/new?${COPY_FROM_PARAM}=${id}`,
  fromTemplate: (id: string) => `/production/daily-production/new?${TEMPLATE_PARAM}=${id}`,
  view: (id: string) => `/production/daily-production/${id}`,
  edit: (id: string) => `/production/daily-production/${id}/edit`,
};
