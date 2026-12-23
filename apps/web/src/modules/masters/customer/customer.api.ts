/**
 * Customers: API hooks, list config and page paths (copied from the UOM reference, see
 * `docs/FOLDER_STRUCTURE.md` → "Building a master screen"). Customers have an auto-suggested,
 * editable code (`GET …/next-code`) and reference a payment term. One customer (View page, form)
 * comes with its contact persons (`customerDetailSchema`); saving it refreshes CRM → Contact
 * Persons too.
 */
import {
  customerDetailSchema,
  customerListQuerySchema,
  customerListResponseSchema,
  customerSchema,
  nextCodeResponseSchema,
  type AddressInput,
  type Customer,
  type CustomerDetail,
  type CustomerInput,
} from '@erp/shared';
import { useQuery } from '@tanstack/react-query';
import { CONTACT_PERSONS_QUERY_KEY } from '@/components/contact-persons/contact-persons-keys';
import type { ListConfig } from '@/components/data-table/list-state';
import { api } from '@/core/api/client';
import { createOptionsSource } from '@/core/options/options';
import { createMasterApi } from '../master-api';

const CUSTOMERS_PATH = '/masters/customers';

/** An address as the form sends it: the state is `''` until one is chosen (the backend says so). */
export type CustomerAddressRequest = Omit<AddressInput, 'stateCode'> & { stateCode: string };

/**
 * The body of a create / edit (PATCH sends the full input): what the user typed. Validation is the
 * backend's (`customerInputSchema`), so a state not yet chosen travels as `''`.
 */
export type CustomerRequest = Omit<CustomerInput, 'billing' | 'shipping'> & {
  billing: CustomerAddressRequest;
  shipping: CustomerAddressRequest | null;
};

const masterApi = createMasterApi<Customer, CustomerRequest, CustomerDetail>({
  path: CUSTOMERS_PATH,
  key: ['masters', 'customer'],
  recordSchema: customerSchema,
  detailSchema: customerDetailSchema,
  relatedKeys: [CONTACT_PERSONS_QUERY_KEY],
  listSchema: customerListResponseSchema,
  exportFileName: 'customers.xlsx',
});

const nextCodeKey = [...masterApi.keys.all, 'next-code'] as const;

export const customerApi = {
  ...masterApi,
  keys: { ...masterApi.keys, nextCode: nextCodeKey },

  /**
   * The suggested code for a new customer. Never cached: each New form asks afresh, so a code
   * taken by the previous save is not suggested again.
   */
  useNextCode() {
    return useQuery({
      queryKey: nextCodeKey,
      queryFn: ({ signal }) =>
        api.get(`${CUSTOMERS_PATH}/next-code`, nextCodeResponseSchema, { signal }),
      staleTime: 0,
      gcTime: 0,
    });
  },
};

/**
 * Payment term dropdown (`GET /masters/payment-terms/options`). Same query-key prefix as the
 * payment term master (`['masters', 'paymentTerm']`), so saving a term refreshes this list.
 */
export const paymentTermOptions = createOptionsSource('/masters/payment-terms', [
  'masters',
  'paymentTerm',
  'options',
]);

type CustomerSort = NonNullable<ReturnType<typeof customerListQuerySchema.parse>['sort']>;

/** Sortable columns come from the shared list query schema, so they match the API. */
export const CUSTOMER_LIST: ListConfig<CustomerSort> = {
  sortable: customerListQuerySchema.shape.sort.unwrap().options,
};

export const customerPaths = {
  list: '/masters/customers',
  create: '/masters/customers/new',
  view: (id: string) => `/masters/customers/${id}`,
  edit: (id: string) => `/masters/customers/${id}/edit`,
};
