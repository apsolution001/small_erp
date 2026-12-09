/**
 * Defaults a new document's form needs before it opens:
 *
 * - `useSingleWarehouse`: when the company has exactly one active warehouse, screens pick it
 *   automatically (shared contract, `warehouseInputSchema`). Read from the warehouse dropdown
 *   (`GET /masters/warehouses/options`, open to every signed-in user, active only), sharing the
 *   combobox's cache entry.
 * - `useCompanyStateCode`: the company's state, which with the party's state decides the tax mode
 *   of the amount PREVIEW (CGST + SGST or IGST, `taxModeFor`). It is read from the company
 *   settings, which need `masters.company.view`; without it the preview shows one "GST" figure.
 */
import { companySettingsSchema } from '@erp/shared';
import { useQuery } from '@tanstack/react-query';
import { api } from '@/core/api/client';
import { optionsQuery } from '@/core/options/options';
import { usePermission } from '@/core/permissions/use-permission';
import { warehouseApi } from '@/modules/masters/warehouse/warehouse.api';
import { companySettingsKeys } from '@/modules/settings/company/company.api';

export interface SingleWarehouse {
  /** True until the answer is known (a create page waits, so the field opens filled). */
  readonly isPending: boolean;
  /** The only active warehouse, or `null` (none, several, or the list could not be read). */
  readonly warehouseId: string | null;
}

export function useSingleWarehouse(enabled = true): SingleWarehouse {
  const query = optionsQuery('', null);
  const options = useQuery({
    queryKey: [...warehouseApi.options.key, query],
    queryFn: ({ signal }) => warehouseApi.options.fetch(query, signal),
    enabled,
  });
  if (!enabled) return { isPending: false, warehouseId: null };
  if (options.isPending) return { isPending: true, warehouseId: null };
  const active = options.data?.items.filter((option) => option.isActive) ?? [];
  const only = options.data?.truncated === false && active.length === 1 ? active[0] : undefined;
  return { isPending: false, warehouseId: only?.id ?? null };
}

/**
 * The company's state code: `undefined` while not known on this screen (not allowed, loading or
 * failed), `null` when the company has no state set (the API then treats every party as another
 * state: IGST), else the code.
 */
export function useCompanyStateCode(): string | null | undefined {
  const allowed = usePermission('masters.company.view');
  // Same request and cache entry as the Company settings screen (`useCompanySettings`).
  const settings = useQuery({
    queryKey: companySettingsKeys.detail,
    queryFn: ({ signal }) => api.get('/settings/company', companySettingsSchema, { signal }),
    enabled: allowed,
  });
  return allowed ? settings.data?.stateCode : undefined;
}
