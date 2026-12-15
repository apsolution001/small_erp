/** Subscription payments of every organization: list config and query hook. */
import {
  platformPaymentListQuerySchema,
  subscriptionPaymentKindSchema,
  subscriptionPaymentModeSchema,
  subscriptionPaymentStatusSchema,
} from '@erp/shared';
import { keepPreviousData, useQuery } from '@tanstack/react-query';
import type { ListConfig } from '@/components/data-table/list-state';
import { DATE_RANGE_FILTERS } from '@/components/document/document-list';
import { platformApi, type PlatformListQuery } from '../platform.api';
import { platformKeys } from '../platform-queries';

type PaymentSort = NonNullable<ReturnType<typeof platformPaymentListQuerySchema.parse>['sort']>;

export const PAYMENT_LIST: ListConfig<PaymentSort> = {
  sortable: platformPaymentListQuerySchema.shape.sort.unwrap().options,
  filters: {
    status: subscriptionPaymentStatusSchema.options,
    mode: subscriptionPaymentModeSchema.options,
    kind: subscriptionPaymentKindSchema.options,
  },
};

/** Received-on date range, kept in the URL next to the list state. */
export const PAYMENT_URL_FILTERS = DATE_RANGE_FILTERS;

export function usePlatformPayments(query: PlatformListQuery) {
  return useQuery({
    queryKey: platformKeys.payments(query),
    queryFn: ({ signal }) => platformApi.payments(query, signal),
    placeholderData: keepPreviousData,
  });
}
