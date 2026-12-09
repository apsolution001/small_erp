/**
 * The bill form's purchase order dropdown: the supplier's SENT orders (SENT, PARTLY_RECEIVED,
 * RECEIVED: the statuses the bill API accepts; not drafts, not cancelled), searched on the server.
 *
 * The contract has no `/purchase/orders/options` endpoint, so the PO list endpoint is asked once
 * per status (it takes one status at a time) and the answers are merged into dropdown options:
 * `POR-1226-0001 — Steel Traders, 09 Dec 2026`. The PO already saved on a draft bill (`known`) is
 * kept as an option even when it no longer qualifies, so an edit form still shows it. The list
 * endpoint needs `purchase.order.view`; without it the dropdown shows the server's refusal and the
 * bill can be made without a PO.
 */
import {
  OPTIONS_LIMIT,
  purchaseOrderListResponseSchema,
  type Option,
  type OptionsResponse,
} from '@erp/shared';
import type { z } from 'zod';
import { formatDate } from '@/components/document/document-format';
import { api } from '@/core/api/client';
import type { OptionsQuery, OptionsSource } from '@/core/options/options';

type PurchaseOrderPage = z.infer<typeof purchaseOrderListResponseSchema>;

/** PO statuses a bill can refer to (`bill.rules.ts`: sent, not a draft, not cancelled). */
export const BILLABLE_ORDER_STATUSES = ['SENT', 'PARTLY_RECEIVED', 'RECEIVED'] as const;

export interface KnownOrder {
  readonly id: string;
  readonly number: string;
}

/** Merges the per-status pages into options (newest first, no duplicates, saved PO kept). */
export function toBillOrderOptions(
  pages: readonly PurchaseOrderPage[],
  include: string | undefined,
  known: KnownOrder | null,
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
      name: `${row.supplier.name}, ${formatDate(row.documentDate)}`,
      isActive: true,
    });
  }
  if (include !== undefined && !seen.has(include) && known?.id === include) {
    items.push({ id: known.id, code: known.number, name: 'Saved on this bill', isActive: true });
  }
  const truncated = pages.some((page) => page.total > page.items.length);
  return { items, truncated };
}

/**
 * Options source for one supplier. Build it with `useMemo` on its inputs: its key decides the
 * cache entry (under `['purchase', 'order']`, so a PO post / cancel refreshes it).
 */
export function billOrderOptions(supplierId: string, known: KnownOrder | null): OptionsSource {
  return {
    key: ['purchase', 'order', 'billable-options', supplierId, known?.id ?? ''],
    fetch: async (query: OptionsQuery, signal: AbortSignal) => {
      const pages = await Promise.all(
        BILLABLE_ORDER_STATUSES.map((status) =>
          api.get('/purchase/orders', purchaseOrderListResponseSchema, {
            query: {
              q: query.q,
              status,
              supplierId: supplierId === '' ? undefined : supplierId,
              sort: 'documentDate',
              dir: 'desc',
              pageSize: OPTIONS_LIMIT,
            },
            signal,
          }),
        ),
      );
      return toBillOrderOptions(pages, query.include, known);
    },
  };
}
