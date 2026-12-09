/**
 * The GRN form's purchase order dropdown: POs goods can still be received against (SENT,
 * PARTLY_RECEIVED), of the chosen supplier when one is chosen, searched on the server.
 *
 * The contract has no `/purchase/orders/options` endpoint, so the PO list endpoint is asked once
 * per open status (it takes one status at a time) and the answers are merged into dropdown options:
 * `POR-1226-0001 — Steel Traders, 09 Dec 2026`. The PO already saved on a draft GRN (`known`) is
 * kept as an option even when it is no longer open, so an edit form still shows it.
 *
 * The list endpoint needs `purchase.order.view`; without it the dropdown shows the server's
 * refusal and the GRN can be made without a PO.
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

/** Statuses a GRN can receive against. */
export const OPEN_ORDER_STATUSES = ['SENT', 'PARTLY_RECEIVED'] as const;

export interface KnownOrder {
  readonly id: string;
  readonly number: string;
}

/** Merges the per-status pages into options (newest first, no duplicates, saved PO kept). */
export function toOpenOrderOptions(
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
    items.push({ id: known.id, code: known.number, name: 'Saved on this receipt', isActive: true });
  }
  const truncated = pages.some((page) => page.total > page.items.length);
  return { items, truncated };
}

/**
 * Options source for one supplier (`''` = any supplier). Build it with `useMemo` on its inputs: its
 * key decides the cache entry.
 */
export function openOrderOptions(supplierId: string, known: KnownOrder | null): OptionsSource {
  return {
    key: ['purchase', 'order', 'open-options', supplierId, known?.id ?? ''],
    fetch: async (query: OptionsQuery, signal: AbortSignal) => {
      const pages = await Promise.all(
        OPEN_ORDER_STATUSES.map((status) =>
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
      return toOpenOrderOptions(pages, query.include, known);
    },
  };
}
