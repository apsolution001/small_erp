/**
 * A dropdown of POSTED delivery challans (the only ones a sales return may use), searched on the
 * server (challan number or customer name).
 *
 * The contract has no `/sales/delivery-challans/options` endpoint, so the challan list endpoint is
 * asked with `status=POSTED` and its rows become options: `DCH-1226-0003 — Pune Engineering,
 * 09 Dec 2026`. The challan already saved on a draft (`known`) is kept as an option even when it is
 * no longer posted, so an edit form still shows it. The list endpoint needs
 * `sales.deliveryChallan.view`; without it the dropdown shows the server's refusal.
 */
import {
  OPTIONS_LIMIT,
  deliveryChallanListResponseSchema,
  type Option,
  type OptionsResponse,
} from '@erp/shared';
import type { z } from 'zod';
import { formatDate } from '@/components/document/document-format';
import { api } from '@/core/api/client';
import type { OptionsQuery, OptionsSource } from '@/core/options/options';
import { DELIVERY_CHALLAN_KEY } from './sales-return.api';

type DeliveryChallanPage = z.infer<typeof deliveryChallanListResponseSchema>;

export interface KnownChallan {
  readonly id: string;
  readonly number: string;
}

/** The list page as options (numbered rows only), plus the saved challan when not among them. */
export function toPostedChallanOptions(
  page: DeliveryChallanPage,
  include: string | undefined,
  known: KnownChallan | null,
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
      name: `${row.customer.name}, ${formatDate(row.documentDate)}`,
      isActive: true,
    });
  }
  if (include !== undefined && !seen.has(include) && known?.id === include) {
    items.push({ id: known.id, code: known.number, name: knownLabel, isActive: true });
  }
  return { items, truncated: page.total > page.items.length };
}

/**
 * Options source of posted challans. Build it with `useMemo` on its inputs: its key decides the
 * cache entry. The key sits under the challan key, so posting or cancelling a challan refreshes it.
 */
export function postedChallanOptions(
  known: KnownChallan | null,
  knownLabel: string,
): OptionsSource {
  return {
    key: [...DELIVERY_CHALLAN_KEY, 'posted-options', known?.id ?? ''],
    fetch: async (query: OptionsQuery, signal: AbortSignal) => {
      const page = await api.get('/sales/delivery-challans', deliveryChallanListResponseSchema, {
        query: {
          q: query.q,
          status: 'POSTED',
          sort: 'documentDate',
          dir: 'desc',
          pageSize: OPTIONS_LIMIT,
        },
        signal,
      });
      return toPostedChallanOptions(page, query.include, known, knownLabel);
    },
  };
}
