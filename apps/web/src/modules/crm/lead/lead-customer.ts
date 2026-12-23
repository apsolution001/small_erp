import { customerDetailSchema, type CustomerDetail } from '@erp/shared';
import type { QueryClient } from '@tanstack/react-query';
import { api } from '@/core/api/client';
import { customerApi } from '@/modules/masters/customer/customer.api';

/**
 * The chosen customer of "For existing customer", with its contact persons, for the lead form's
 * prefill (`GET /masters/customers/:id`, permission `masters.customer.view`). Cached under the
 * Customers screen's own record key, with the same detail shape, so both share one cache entry.
 * Rejects with the API error.
 */
export function fetchCustomerDetail(queryClient: QueryClient, id: string): Promise<CustomerDetail> {
  return queryClient.query({
    queryKey: customerApi.keys.detail(id),
    queryFn: ({ signal }) => api.get(`/masters/customers/${id}`, customerDetailSchema, { signal }),
  });
}
