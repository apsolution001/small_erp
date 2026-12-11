/**
 * The invoice form's two helper reads (API `sales-invoice-billable.contract.ts`, same shapes):
 *
 *   GET /sales/invoices/challan-options?customerId&q   posted challans of the customer with
 *                                                      something left to invoice (dropdown)
 *   GET /sales/invoices/billable/:deliveryChallanId     the challan's lines: delivered, invoiced on
 *                                                      posted invoices, left to invoice, and the
 *                                                      price to suggest (SO line, else item)
 *
 * The schema mirrors the API's until it moves into `@erp/shared` `sales/sales-invoice.ts`
 * (reported with this feature). Both need only `sales.invoice.view`, which every invoice screen
 * already requires. Cached under `['sales', 'invoice', …]`, so posting or cancelling an invoice
 * (which changes what is left to invoice) refreshes them.
 */
import {
  documentItemRefSchema,
  optionsResponseSchema,
  postedDocumentRefSchema,
  salesCustomerRefSchema,
} from '@erp/shared';
import type { QueryClient } from '@tanstack/react-query';
import { z } from 'zod';
import { api } from '@/core/api/client';
import type { OptionsQuery, OptionsSource } from '@/core/options/options';

const INVOICES_PATH = '/sales/invoices';

export const salesInvoiceBillableSchema = z.object({
  deliveryChallan: z.object({
    id: z.uuid(),
    number: z.string(),
    documentDate: z.iso.date(),
    customer: salesCustomerRefSchema,
    salesOrder: postedDocumentRefSchema.nullable(),
  }),
  lines: z.array(
    z.object({
      deliveryChallanLineId: z.uuid(),
      item: documentItemRefSchema,
      deliveredQty: z.string(),
      invoicedQty: z.string(),
      billableQty: z.string(),
      rate: z.string(),
      discountPct: z.string(),
      gstRate: z.number(),
    }),
  ),
});
export type SalesInvoiceBillable = z.infer<typeof salesInvoiceBillableSchema>;
export type SalesInvoiceBillableLine = SalesInvoiceBillable['lines'][number];

/** One challan's billable lines (query options for `useQueries` / `queryClient.query`). */
export function billableQuery(deliveryChallanId: string) {
  return {
    queryKey: ['sales', 'invoice', 'billable', deliveryChallanId] as const,
    queryFn: ({ signal }: { signal: AbortSignal }) =>
      api.get(`${INVOICES_PATH}/billable/${deliveryChallanId}`, salesInvoiceBillableSchema, {
        signal,
      }),
  };
}

/** Reads a challan's billable lines (cached). Rejects with the API error (e.g. a draft challan). */
export function fetchBillable(
  queryClient: QueryClient,
  deliveryChallanId: string,
): Promise<SalesInvoiceBillable> {
  return queryClient.query(billableQuery(deliveryChallanId));
}

export interface KnownOrder {
  readonly id: string;
  readonly number: string;
}

/**
 * Options of the invoice's sales order field: the orders the chosen challans were delivered
 * against (plus the one saved on the draft), so the invoice names the order its goods came from.
 * No request: the orders are already known from the challans' billable lines.
 */
export function challanOrderOptions(orders: readonly KnownOrder[]): OptionsSource {
  const unique = [...new Map(orders.map((order) => [order.id, order])).values()];
  return {
    key: ['sales', 'invoice', 'challan-orders', ...unique.map((order) => order.id)],
    fetch: (query: OptionsQuery) => {
      const q = query.q?.trim().toLowerCase() ?? '';
      const items = unique
        .filter((order) => q === '' || order.number.toLowerCase().includes(q))
        .map((order) => ({
          id: order.id,
          code: order.number,
          name: 'Sales order of the chosen challans',
          isActive: true,
        }));
      return Promise.resolve({ items, truncated: false });
    },
  };
}

/**
 * Options source of the customer's posted challans still to invoice. Build it with `useMemo` on
 * the customer: its key decides the cache entry.
 */
export function billableChallanOptions(customerId: string): OptionsSource {
  return {
    key: ['sales', 'invoice', 'challan-options', customerId],
    fetch: (query: OptionsQuery, signal: AbortSignal) =>
      api.get(`${INVOICES_PATH}/challan-options`, optionsResponseSchema, {
        query: { q: query.q, customerId },
        signal,
      }),
  };
}
