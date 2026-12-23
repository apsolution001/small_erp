/**
 * CRM → Contact Persons: API hooks, list config, the owner filter and page paths (contract
 * `crm/crm.ts`). A contact person belongs to one customer, supplier or lead (its owner) and is
 * usually typed in the owner's own form; this screen lists everyone and can add or edit one too.
 * Contact persons have the master shape (active / inactive, options, export), so they use
 * `createMasterApi`:
 *
 *   GET   /crm/contacts?page&pageSize&q&sort&dir&status&ownerType&ownerId   list   → useList
 *   GET   /crm/contacts/options?q&include                                  dropdown → options
 *   GET   /crm/contacts/:id                                                one    → useRecord
 *   POST  /crm/contacts | PATCH /crm/contacts/:id                          save   → useCreate / useUpdate
 *   POST  /crm/contacts/:id/deactivate | activate                          status → useSetActive
 *   GET   /crm/contacts/export?…                                           Excel  → useExport
 *
 * Saving a primary person clears the old primary of that owner on the server, so after a primary
 * save every cached contact person is refreshed (not only the saved one). Every change also
 * refreshes the owners' records and lists: they show their people and primary contact (and an
 * edit may have moved the person to another owner).
 */
import {
  contactListQuerySchema,
  contactListResponseSchema,
  contactSchema,
  type Contact,
  type ContactInput,
  type ContactOwnerType,
} from '@erp/shared';
import { useMutation, useQueryClient, type QueryClient } from '@tanstack/react-query';
import { CONTACT_PERSONS_QUERY_KEY } from '@/components/contact-persons/contact-persons-keys';
import type { ListConfig, ListQueryParams } from '@/components/data-table/list-state';
import { api } from '@/core/api/client';
import { parseRecordId } from '@/core/page/record-id';
import { customerApi } from '@/modules/masters/customer/customer.api';
import { createMasterApi } from '@/modules/masters/master-api';
import { supplierApi } from '@/modules/masters/supplier/supplier.api';
import { leadApi } from '../lead/lead.api';
import { isContactOwnerType } from './contact-owners';

const PATH = '/crm/contacts';

/**
 * The create / edit body (PATCH sends the full input): what the user typed. An owner type or owner
 * not yet chosen travels as `''` and the backend answers "Choose who this person belongs to.".
 */
export type ContactRequest = Omit<ContactInput, 'ownerType'> & { ownerType: string };

const masterApi = createMasterApi<Contact, ContactRequest>({
  path: PATH,
  key: CONTACT_PERSONS_QUERY_KEY,
  recordSchema: contactSchema,
  listSchema: contactListResponseSchema,
  exportFileName: 'contact-persons.xlsx',
});

/** The owners show their people: refresh every customer, supplier and lead query. */
function invalidateOwners(queryClient: QueryClient): void {
  for (const queryKey of [customerApi.keys.all, supplierApi.keys.all, leadApi.keys.all]) {
    void queryClient.invalidateQueries({ queryKey });
  }
}

/**
 * After a save: cache the saved person; refresh lists, dropdowns and the owners. A primary save
 * may have cleared another person's primary flag, so every cached person is marked stale too.
 */
function useAfterContactSave() {
  const queryClient = useQueryClient();
  return (contact: Contact) => {
    queryClient.setQueryData(masterApi.keys.detail(contact.id), contact);
    void queryClient.invalidateQueries({ queryKey: masterApi.keys.lists });
    void queryClient.invalidateQueries({ queryKey: masterApi.keys.options });
    invalidateOwners(queryClient);
    if (contact.isPrimary) {
      void queryClient.invalidateQueries({
        queryKey: [...masterApi.keys.all, 'detail'],
        predicate: (query) => query.queryKey[3] !== contact.id,
      });
    }
  };
}

export const contactApi = {
  ...masterApi,

  useCreate() {
    const afterSave = useAfterContactSave();
    return useMutation({
      mutationFn: (input: ContactRequest) => api.post(PATH, contactSchema, input),
      onSuccess: afterSave,
    });
  },

  useUpdate(id: string) {
    const afterSave = useAfterContactSave();
    return useMutation({
      mutationFn: (input: ContactRequest) => api.patch(`${PATH}/${id}`, contactSchema, input),
      onSuccess: afterSave,
    });
  },

  /** `mutateAsync(false)` deactivates: the person leaves its owner's list of people. */
  useSetActive(id: string) {
    const afterSave = useAfterContactSave();
    return useMutation({
      mutationFn: (active: boolean) =>
        api.post(`${PATH}/${id}/${active ? 'activate' : 'deactivate'}`, contactSchema),
      onSuccess: afterSave,
    });
  },
};

type ContactSort = NonNullable<ReturnType<typeof contactListQuerySchema.parse>['sort']>;

/** Sortable columns come from the shared list query schema, so they match the API. */
export const CONTACT_LIST: ListConfig<ContactSort> = {
  sortable: contactListQuerySchema.shape.sort.unwrap().options,
};

/** URL params of the owner filter (`?ownerType=CUSTOMER&ownerId=<uuid>`); also prefill New. */
export const OWNER_TYPE_PARAM = 'ownerType';
export const OWNER_ID_PARAM = 'ownerId';

export interface ContactOwnerFilter {
  readonly ownerType: ContactOwnerType | null;
  /** Only with an owner type: the owner is chosen from that type's dropdown. */
  readonly ownerId: string | null;
}

/**
 * The owner filter of the URL. A malformed type or id is ignored (a hand-edited URL), and so is an
 * id without a type (it can't be shown).
 */
export function readOwnerParams(params: URLSearchParams): ContactOwnerFilter {
  const type = params.get(OWNER_TYPE_PARAM) ?? '';
  if (!isContactOwnerType(type)) return { ownerType: null, ownerId: null };
  return { ownerType: type, ownerId: parseRecordId(params.get(OWNER_ID_PARAM) ?? undefined) };
}

/**
 * Sets (or clears, `null`) the owner filter. Other params are kept; the page goes back to 1,
 * because the old page number means nothing for the new result.
 */
export function withOwnerParams(
  params: URLSearchParams,
  filter: ContactOwnerFilter,
): URLSearchParams {
  const next = new URLSearchParams(params);
  if (filter.ownerType === null) next.delete(OWNER_TYPE_PARAM);
  else next.set(OWNER_TYPE_PARAM, filter.ownerType);
  if (filter.ownerType === null || filter.ownerId === null) next.delete(OWNER_ID_PARAM);
  else next.set(OWNER_ID_PARAM, filter.ownerId);
  next.delete('page');
  return next;
}

/** The list (or export) query plus the owner filter. */
export function withOwnerQuery(
  query: ListQueryParams,
  filter: ContactOwnerFilter,
): ListQueryParams {
  if (filter.ownerType === null) return query;
  const withType = { ...query, ownerType: filter.ownerType };
  return filter.ownerId === null ? withType : { ...withType, ownerId: filter.ownerId };
}

export const contactPaths = {
  list: '/masters/contact-persons',
  create: '/masters/contact-persons/new',
  /** New contact person with the owner already chosen (e.g. from a customer's page). */
  createFor: (ownerType: ContactOwnerType, ownerId: string | null) =>
    `/masters/contact-persons/new?${withOwnerParams(new URLSearchParams(), { ownerType, ownerId }).toString()}`,
  view: (id: string) => `/masters/contact-persons/${id}`,
  edit: (id: string) => `/masters/contact-persons/${id}/edit`,
};
