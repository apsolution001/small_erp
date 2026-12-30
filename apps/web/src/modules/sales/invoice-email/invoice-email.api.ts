/**
 * Emailing a sales invoice or a payment reminder, and the log of those emails (contract `@erp/shared`
 * sales/invoice-email.ts).
 *
 *   GET  /sales/invoices/:id/email                                      → useInvoiceEmailDefaults
 *   POST /sales/invoices/:id/email                                      → useSendInvoiceEmail
 *   GET  /sales/invoice-emails?page&pageSize&q&sort&dir&status&kind&dateFrom&dateTo → useInvoiceEmails
 */
import {
  invoiceEmailDefaultsSchema,
  invoiceEmailKindSchema,
  invoiceEmailListQuerySchema,
  invoiceEmailListResponseSchema,
  invoiceEmailSchema,
  type InvoiceEmailInput,
} from '@erp/shared';
import { keepPreviousData, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import type { ListQueryParams } from '@/components/data-table/list-state';
import { DATE_RANGE_FILTERS, documentListConfig } from '@/components/document/document-list';
import { api } from '@/core/api/client';

export const SENT_EMAILS_PATH = '/sent-emails';

const ALL = ['sales', 'invoiceEmail'] as const;
export const invoiceEmailKeys = {
  all: ALL,
  list: (query: ListQueryParams) => [...ALL, 'list', query] as const,
  defaults: (invoiceId: string) => [...ALL, 'defaults', invoiceId] as const,
};

const emailPath = (invoiceId: string) => `/sales/invoices/${invoiceId}/email`;

/** The customer's address as it is now: asked again each time the dialog opens, never kept. */
export function useInvoiceEmailDefaults(invoiceId: string) {
  return useQuery({
    queryKey: invoiceEmailKeys.defaults(invoiceId),
    queryFn: ({ signal }) => api.get(emailPath(invoiceId), invoiceEmailDefaultsSchema, { signal }),
    staleTime: 0,
    gcTime: 0,
  });
}

export function useSendInvoiceEmail(invoiceId: string) {
  const client = useQueryClient();
  return useMutation({
    mutationFn: (input: InvoiceEmailInput) =>
      api.post(emailPath(invoiceId), invoiceEmailSchema, input),
    onSuccess: () => client.invalidateQueries({ queryKey: [...ALL, 'list'] }),
  });
}

/** The log. Read again when the user comes back to the tab: emails leave in the background. */
export function useInvoiceEmails(query: ListQueryParams) {
  return useQuery({
    queryKey: invoiceEmailKeys.list(query),
    queryFn: ({ signal }) =>
      api.get('/sales/invoice-emails', invoiceEmailListResponseSchema, { query, signal }),
    placeholderData: keepPreviousData,
    staleTime: 0,
    refetchOnWindowFocus: true,
  });
}

export const SENT_EMAILS_LIST = documentListConfig(invoiceEmailListQuerySchema);
export const SENT_EMAILS_URL_FILTERS = {
  ...DATE_RANGE_FILTERS,
  kind: (value: string) => invoiceEmailKindSchema.safeParse(value).success,
} as const;
