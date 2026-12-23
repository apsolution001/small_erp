/** Payment terms: API hooks, list config and page paths (built from the UOM reference). */
import {
  paymentTermListQuerySchema,
  paymentTermListResponseSchema,
  paymentTermSchema,
  type PaymentTerm,
  type PaymentTermInput,
} from '@erp/shared';
import type { ListConfig } from '@/components/data-table/list-state';
import { createMasterApi } from '../master-api';

export const paymentTermApi = createMasterApi<PaymentTerm, PaymentTermInput>({
  path: '/masters/payment-terms',
  key: ['masters', 'paymentTerm'],
  recordSchema: paymentTermSchema,
  listSchema: paymentTermListResponseSchema,
  exportFileName: 'payment-terms.xlsx',
});

type PaymentTermSort = NonNullable<ReturnType<typeof paymentTermListQuerySchema.parse>['sort']>;

/** Sortable columns come from the shared list query schema, so they match the API. */
export const PAYMENT_TERM_LIST: ListConfig<PaymentTermSort> = {
  sortable: paymentTermListQuerySchema.shape.sort.unwrap().options,
};

export const paymentTermPaths = {
  list: '/masters/payment-terms',
  create: '/masters/payment-terms/new',
  view: (id: string) => `/masters/payment-terms/${id}`,
  edit: (id: string) => `/masters/payment-terms/${id}/edit`,
};
