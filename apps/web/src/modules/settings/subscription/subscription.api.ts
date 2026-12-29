/**
 * Subscription management: the organization's subscription summary and payment history.
 *
 *   GET /api/settings/subscription                            → useSubscription     (masters.company.view)
 *   GET /api/settings/subscription/payments/:id/receipt.pdf   → useReceiptDownload  (masters.company.view)
 *
 * The organization is always the session's company: the API never takes a company id from the browser.
 */
import {
  SUBSCRIPTION_SETTINGS_ROUTES,
  subscriptionOverviewSchema,
  type SubscriptionOverview,
} from '@erp/shared';
import { useMutation, useQuery, type UseQueryResult } from '@tanstack/react-query';
import { api } from '@/core/api/client';
import { saveFile } from '@/core/api/save-file';

export const subscriptionKeys = {
  detail: ['settings', 'subscription'] as const,
};

export const subscriptionPaths = {
  view: SUBSCRIPTION_SETTINGS_ROUTES.overview,
  choosePlan: `${SUBSCRIPTION_SETTINGS_ROUTES.overview}/choose-plan`,
};

/** API path (below `/api`) of one payment's PDF receipt. */
export function subscriptionReceiptPath(paymentId: string): string {
  return SUBSCRIPTION_SETTINGS_ROUTES.paymentReceipt.replace(':id', encodeURIComponent(paymentId));
}

/**
 * Fetch the organization's subscription summary and payment history.
 */
export function useSubscription(): UseQueryResult<SubscriptionOverview> {
  return useQuery({
    queryKey: subscriptionKeys.detail,
    queryFn: ({ signal }) =>
      api.get(SUBSCRIPTION_SETTINGS_ROUTES.overview, subscriptionOverviewSchema, { signal }),
  });
}

/** Downloads the PDF receipt (`SUB-MMYY-NNNN.pdf`) of one of the organization's payments. */
export function useReceiptDownload(paymentId: string, number: string) {
  return useMutation({
    mutationFn: async () => {
      saveFile(await api.download(subscriptionReceiptPath(paymentId), `${number}.pdf`));
    },
  });
}
