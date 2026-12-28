/**
 * A dropdown of POSTED goods receipts (the only ones a purchase return or a purchase bill may use),
 * of one supplier when given, searched on the server (GRN number or supplier name).
 *
 * The contract has no `/purchase/receipts/options` endpoint, so the GRN list endpoint is asked with
 * `status=POSTED` and its rows become options: `GRN-1226-0003 — Steel Traders, 09 Dec 2026`. The GRN
 * already saved on a draft (`known`) is kept as an option even when it is no longer posted, so an
 * edit form still shows it. The list endpoint needs `purchase.receipt.view`; without it the dropdown
 * shows the server's refusal.
 *
 * The bill form lists every posted GRN of its supplier (`postedReceiptOptions`); the return form only
 * those with something left to return that is still in stock (`returnableReceiptOptions`).
 */
import {
  OPTIONS_LIMIT,
  goodsReceiptListResponseSchema,
  type Option,
  type OptionsResponse,
} from '@erp/shared';
import type { z } from 'zod';
import { formatDate } from '@/components/document/document-format';
import { api } from '@/core/api/client';
import { INVENTORY_KEY } from '@/core/api/shared-query-keys';
import type { OptionsQuery, OptionsSource } from '@/core/options/options';

type GoodsReceiptPage = z.infer<typeof goodsReceiptListResponseSchema>;

export interface KnownReceipt {
  readonly id: string;
  readonly number: string;
}

/** The list page as options (numbered rows only), plus the saved GRN when it is not among them. */
export function toPostedReceiptOptions(
  page: GoodsReceiptPage,
  include: string | undefined,
  known: KnownReceipt | null,
  knownLabel: string,
): OptionsResponse {
  const seen = new Set<string>();
  const items: Option[] = [];
  for (const row of page.items) {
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
    items.push({ id: known.id, code: known.number, name: knownLabel, isActive: true });
  }
  return { items, truncated: page.total > page.items.length };
}

/** One page of posted GRNs, newest first, narrowed by `filter`. */
function fetchPostedReceipts(
  query: OptionsQuery,
  filter: { readonly supplierId?: string; readonly returnable?: 'true' },
  signal: AbortSignal,
): Promise<GoodsReceiptPage> {
  return api.get('/purchase/receipts', goodsReceiptListResponseSchema, {
    query: {
      q: query.q,
      status: 'POSTED',
      ...filter,
      sort: 'documentDate',
      dir: 'desc',
      pageSize: OPTIONS_LIMIT,
    },
    signal,
  });
}

/**
 * Options source of posted GRNs (`supplierId` `''` = any supplier). Build it with `useMemo` on its
 * inputs: its key decides the cache entry. The key sits under `['purchase', 'receipt']`, so posting
 * or cancelling a GRN refreshes it.
 */
export function postedReceiptOptions(
  supplierId: string,
  known: KnownReceipt | null,
  knownLabel: string,
): OptionsSource {
  return {
    key: ['purchase', 'receipt', 'posted-options', supplierId, known?.id ?? ''],
    fetch: async (query: OptionsQuery, signal: AbortSignal) => {
      const filter = supplierId === '' ? {} : { supplierId };
      const page = await fetchPostedReceipts(query, filter, signal);
      return toPostedReceiptOptions(page, query.include, known, knownLabel);
    },
  };
}

/**
 * Options source of posted GRNs with something left to return that is still in stock in their
 * warehouse, any supplier. Build it with `useMemo`. The key sits under `['inventory']`: whatever
 * moves stock (a GRN, a purchase return, an issue …) changes the list, and refreshes it.
 */
export function returnableReceiptOptions(
  known: KnownReceipt | null,
  knownLabel: string,
): OptionsSource {
  return {
    key: [...INVENTORY_KEY, 'returnable-receipts', known?.id ?? ''],
    fetch: async (query: OptionsQuery, signal: AbortSignal) => {
      const page = await fetchPostedReceipts(query, { returnable: 'true' }, signal);
      return toPostedReceiptOptions(page, query.include, known, knownLabel);
    },
    emptyText: 'No posted goods receipt with goods left to return and still in stock.',
  };
}
