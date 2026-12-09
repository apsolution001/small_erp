/**
 * CRM Contacts: API hooks, list config, the customer filter and page paths (contract
 * `crm/crm.ts`). Contacts have the master shape (active / inactive, options, export), so they use
 * `createMasterApi`:
 *
 *   GET   /crm/contacts?page&pageSize&q&sort&dir&status&customerId   list   → useList
 *   GET   /crm/contacts/options?q&include                            dropdown → options
 *   GET   /crm/contacts/:id                                          one    → useRecord
 *   POST  /crm/contacts | PATCH /crm/contacts/:id                    save   → useCreate / useUpdate
 *   POST  /crm/contacts/:id/deactivate | activate                    status → useSetActive
 *   GET   /crm/contacts/export?…                                     CSV    → useExport
 *
 * Saving a primary contact clears the old primary of that customer on the server, so after a
 * primary save every cached contact is refreshed (not only the saved one).
 */
import {
  contactListQuerySchema,
  contactListResponseSchema,
  contactSchema,
  type Contact,
  type ContactInput,
} from '@erp/shared';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import type { ListConfig, ListQueryParams } from '@/components/data-table/list-state';
import { api } from '@/core/api/client';
import { parseRecordId } from '@/core/page/record-id';
import { createMasterApi } from '@/modules/masters/master-api';

const PATH = '/crm/contacts';

/**
 * The create / edit body (PATCH sends the full input): what the user typed. A customer not yet
 * chosen travels as `''` and the backend answers "Choose a customer.".
 */
export type ContactRequest = ContactInput;

const masterApi = createMasterApi<Contact, ContactRequest>({
  path: PATH,
  key: ['crm', 'contact'],
  recordSchema: contactSchema,
  listSchema: contactListResponseSchema,
  exportFileName: 'contacts.csv',
});

/**
 * After a save: cache the saved contact; refresh lists and dropdowns. A primary save may have
 * cleared another contact's primary flag, so every cached contact is marked stale too.
 */
function useAfterContactSave() {
  const queryClient = useQueryClient();
  return (contact: Contact) => {
    queryClient.setQueryData(masterApi.keys.detail(contact.id), contact);
    void queryClient.invalidateQueries({ queryKey: masterApi.keys.lists });
    void queryClient.invalidateQueries({ queryKey: masterApi.keys.options });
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
};

type ContactSort = NonNullable<ReturnType<typeof contactListQuerySchema.parse>['sort']>;

/** Sortable columns come from the shared list query schema, so they match the API. */
export const CONTACT_LIST: ListConfig<ContactSort> = {
  sortable: contactListQuerySchema.shape.sort.unwrap().options,
};

/** URL param of the customer filter (`?customerId=<uuid>`); also prefills the New form. */
export const CUSTOMER_PARAM = 'customerId';

/** The customer id of the URL when it is a valid id, else `null` (a hand-edited URL is ignored). */
export function readCustomerParam(params: URLSearchParams): string | null {
  return parseRecordId(params.get(CUSTOMER_PARAM) ?? undefined);
}

/**
 * Sets (or clears, `null`) the customer filter. Other params are kept; the page goes back to 1,
 * because the old page number means nothing for the new result.
 */
export function withCustomerParam(
  params: URLSearchParams,
  customerId: string | null,
): URLSearchParams {
  const next = new URLSearchParams(params);
  if (customerId === null) next.delete(CUSTOMER_PARAM);
  else next.set(CUSTOMER_PARAM, customerId);
  next.delete('page');
  return next;
}

/** The list (or export) query plus the customer filter. */
export function withCustomerQuery(
  query: ListQueryParams,
  customerId: string | null,
): ListQueryParams {
  return customerId === null ? query : { ...query, customerId };
}

export const contactPaths = {
  list: '/crm/contacts',
  create: '/crm/contacts/new',
  /** New contact with the customer already chosen (e.g. from a customer's page). */
  createFor: (customerId: string) =>
    `/crm/contacts/new?${new URLSearchParams({ [CUSTOMER_PARAM]: customerId }).toString()}`,
  view: (id: string) => `/crm/contacts/${id}`,
  edit: (id: string) => `/crm/contacts/${id}/edit`,
};
