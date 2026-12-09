/**
 * Company settings: the logged-in user's own company (one record, no list) and its document
 * number prefixes.
 *
 *   GET   /settings/company   → useCompanySettings          (masters.company.view)
 *   PATCH /settings/company   → useUpdateCompanySettings    (masters.company.edit, full input)
 *
 * The company is always the session's company: the API never takes a company id from the browser.
 */
import {
  companySettingsSchema,
  type CompanySettings,
  type CompanySettingsInput,
} from '@erp/shared';
import { useMutation, useQuery, useQueryClient, type QueryClient } from '@tanstack/react-query';
import { api } from '@/core/api/client';
import { sessionQueryKey } from '@/core/auth/session.api';

const PATH = '/settings/company';

export const companySettingsKeys = {
  detail: ['settings', 'company'] as const,
};

export const companySettingsPaths = {
  view: '/settings/company',
  edit: '/settings/company/edit',
};

export function useCompanySettings() {
  return useQuery({
    queryKey: companySettingsKeys.detail,
    queryFn: ({ signal }) => api.get(PATH, companySettingsSchema, { signal }),
  });
}

/**
 * After a save: the saved record goes straight into the cache (the View page shows it without
 * another request) and the session is re-read, because the header shows the company name from the
 * session.
 */
export function afterCompanySettingsSave(queryClient: QueryClient, saved: CompanySettings): void {
  queryClient.setQueryData(companySettingsKeys.detail, saved);
  void queryClient.invalidateQueries({ queryKey: sessionQueryKey });
}

/** Saves the whole settings form (all 15 prefixes included). */
export function useUpdateCompanySettings() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (input: CompanySettingsInput) => api.patch(PATH, companySettingsSchema, input),
    onSuccess: (saved) => {
      afterCompanySettingsSave(queryClient, saved);
    },
  });
}
