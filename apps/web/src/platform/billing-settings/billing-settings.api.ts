/**
 * The seller's GST details printed on every subscription invoice, on the shared contract
 * (`@erp/shared` platform/platform-billing-settings.ts).
 */
import {
  PLATFORM_BILLING_SETTINGS_ROUTE,
  platformBillingSettingsAnswerSchema,
  type PlatformBillingSettingsInput,
} from '@erp/shared';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { api } from '@/core/api/client';
import { refreshPlatformData } from '../platform-queries';

/** Under `['platform', …]`, so `refreshPlatformData` and logout clear it with the rest. */
export const billingSettingsKey = ['platform', 'billing-settings'] as const;

export function useBillingSettings() {
  return useQuery({
    queryKey: billingSettingsKey,
    queryFn: ({ signal }) =>
      api.get(PLATFORM_BILLING_SETTINGS_ROUTE, platformBillingSettingsAnswerSchema, { signal }),
  });
}

export function useSaveBillingSettings() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (body: PlatformBillingSettingsInput) =>
      api.put(PLATFORM_BILLING_SETTINGS_ROUTE, platformBillingSettingsAnswerSchema, body),
    onSuccess: async (saved) => {
      queryClient.setQueryData(billingSettingsKey, saved);
      // Price quotes depend on the seller's state and on these being saved.
      await refreshPlatformData(queryClient);
    },
  });
}
