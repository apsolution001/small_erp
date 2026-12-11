/**
 * The challan form's sales order dropdown: SOs goods can still be delivered against (CONFIRMED,
 * PARTLY_DELIVERED), of the chosen customer when one is chosen, searched on the server.
 *
 * The contract has no `/sales/orders/options` endpoint, so the SO list endpoint is asked once per
 * open status (it takes one status at a time) and the answers are merged into dropdown options:
 * `SOR-1226-0001 — Pune Engineering, 09 Dec 2026`. The SO already saved on a draft challan
 * (`known`) is kept as an option even when it is no longer open, so an edit form still shows it.
 *
 * The list endpoint needs `sales.order.view`; without it the dropdown shows the server's refusal
 * and the challan can be made without an SO.
 */
import {
  OPTIONS_LIMIT,
  salesOrderListResponseSchema,
  type Option,
  type OptionsResponse,
} from '@erp/shared';
import type { z } from 'zod';
import { formatDate } from '@/components/document/document-format';
import { api } from '@/core/api/client';
import type { OptionsQuery, OptionsSource } from '@/core/options/options';

type SalesOrderPage = z.infer<typeof salesOrderListResponseSchema>;

/** Statuses a challan can deliver against (the API's `DELIVERABLE_STATUSES`). */
export const OPEN_SALES_ORDER_STATUSES = ['CONFIRMED', 'PARTLY_DELIVERED'] as const;

export interface KnownSalesOrder {
  readonly id: string;
  readonly number: string;
}

/** Merges the per-status pages into options (newest first, no duplicates, saved SO kept). */
export function toOpenSalesOrderOptions(
  pages: readonly SalesOrderPage[],
  include: string | undefined,
  known: KnownSalesOrder | null,
): OptionsResponse {
  const rows = pages
    .flatMap((page) => page.items)
    .sort((a, b) => b.documentDate.localeCompare(a.documentDate));
  const seen = new Set<string>();
  const items: Option[] = [];
  for (const row of rows) {
    if (seen.has(row.id) || row.number === null) continue;
    seen.add(row.id);
    items.push({
      id: row.id,
      code: row.number,
      name: `${row.customer.name}, ${formatDate(row.documentDate)}`,
      isActive: true,
    });
  }
  if (include !== undefined && !seen.has(include) && known?.id === include) {
    items.push({ id: known.id, code: known.number, name: 'Saved on this challan', isActive: true });
  }
  const truncated = pages.some((page) => page.total > page.items.length);
  return { items, truncated };
}

/**
 * Options source for one customer (`''` = any customer). Build it with `useMemo` on its inputs: its
 * key decides the cache entry.
 */
export function openSalesOrderOptions(
  customerId: string,
  known: KnownSalesOrder | null,
): OptionsSource {
  return {
    key: ['sales', 'order', 'open-options', customerId, known?.id ?? ''],
    fetch: async (query: OptionsQuery, signal: AbortSignal) => {
      const pages = await Promise.all(
        OPEN_SALES_ORDER_STATUSES.map((status) =>
          api.get('/sales/orders', salesOrderListResponseSchema, {
            query: {
              q: query.q,
              status,
              customerId: customerId === '' ? undefined : customerId,
              sort: 'documentDate',
              dir: 'desc',
              pageSize: OPTIONS_LIMIT,
            },
            signal,
          }),
        ),
      );
      return toOpenSalesOrderOptions(pages, query.include, known);
    },
  };
}
