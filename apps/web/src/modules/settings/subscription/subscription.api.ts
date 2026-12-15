/**
 * Subscription management: the organization's subscription summary and payment history.
 *
 *   GET /api/settings/subscription → useSubscription  (masters.company.view)
 *
 * The organization is always the session's company: the API never takes a company id from the browser.
 */
import {
  SUBSCRIPTION_SETTINGS_ROUTES,
  subscriptionOverviewSchema,
  type SubscriptionOverview,
} from '@erp/shared';
import { useQuery, type UseQueryResult } from '@tanstack/react-query';
import { api } from '@/core/api/client';

export const subscriptionKeys = {
  detail: ['settings', 'subscription'] as const,
};

export const subscriptionPaths = {
  view: SUBSCRIPTION_SETTINGS_ROUTES.overview,
};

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
