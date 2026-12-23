/**
 * Suppliers: API hooks, list config and page paths (copied from the UOM reference, see
 * `docs/FOLDER_STRUCTURE.md` → "Building a master screen"). Suppliers have an auto-suggested,
 * editable code (`GET …/next-code`) and reference a payment term. One supplier (View page, form)
 * comes with its contact persons (`supplierDetailSchema`); saving it refreshes CRM → Contact
 * Persons too.
 */
import {
  nextCodeResponseSchema,
  supplierDetailSchema,
  supplierListQuerySchema,
  supplierListResponseSchema,
  supplierSchema,
  type AddressInput,
  type Supplier,
  type SupplierDetail,
  type SupplierInput,
} from '@erp/shared';
import { useQuery } from '@tanstack/react-query';
import { CONTACT_PERSONS_QUERY_KEY } from '@/components/contact-persons/contact-persons-keys';
import type { ListConfig } from '@/components/data-table/list-state';
import { api } from '@/core/api/client';
import { createMasterApi } from '../master-api';

const SUPPLIERS_PATH = '/masters/suppliers';

/**
 * The body of a create / edit (PATCH sends the full input): what the user typed. Validation is the
 * backend's (`supplierInputSchema`), so a state not yet chosen travels as `''` (the backend
 * answers "Choose a state.").
 */
export type SupplierRequest = Omit<SupplierInput, 'address'> & {
  address: Omit<AddressInput, 'stateCode'> & { stateCode: string };
};

const masterApi = createMasterApi<Supplier, SupplierRequest, SupplierDetail>({
  path: SUPPLIERS_PATH,
  key: ['masters', 'supplier'],
  recordSchema: supplierSchema,
  detailSchema: supplierDetailSchema,
  relatedKeys: [CONTACT_PERSONS_QUERY_KEY],
  listSchema: supplierListResponseSchema,
  exportFileName: 'suppliers.xlsx',
});

const nextCodeKey = [...masterApi.keys.all, 'next-code'] as const;

export const supplierApi = {
  ...masterApi,
  keys: { ...masterApi.keys, nextCode: nextCodeKey },

  /**
   * The suggested code for a new supplier. Never cached: each New form asks afresh, so a code
   * taken by the previous save is not suggested again.
   */
  useNextCode() {
    return useQuery({
      queryKey: nextCodeKey,
      queryFn: ({ signal }) =>
        api.get(`${SUPPLIERS_PATH}/next-code`, nextCodeResponseSchema, { signal }),
      staleTime: 0,
      gcTime: 0,
    });
  },
};

type SupplierSort = NonNullable<ReturnType<typeof supplierListQuerySchema.parse>['sort']>;

/** Sortable columns come from the shared list query schema, so they match the API. */
export const SUPPLIER_LIST: ListConfig<SupplierSort> = {
  sortable: supplierListQuerySchema.shape.sort.unwrap().options,
};

export const supplierPaths = {
  list: '/masters/suppliers',
  create: '/masters/suppliers/new',
  view: (id: string) => `/masters/suppliers/${id}`,
  edit: (id: string) => `/masters/suppliers/${id}/edit`,
};
