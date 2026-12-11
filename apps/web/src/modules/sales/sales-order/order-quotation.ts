/**
 * The quotation a sales order is made from, as the order form reads it:
 *
 * - `sentQuotationOptions`: the quotation dropdown. Only SENT quotations can become an order, of
 *   the chosen customer when one is chosen, searched on the server. The contract has no
 *   `/sales/quotations/options` endpoint, so the quotation list endpoint is asked with
 *   `status=SENT`. The quotation already saved on a draft order (`known`) is kept as an option even
 *   when it is no longer sent, so an edit form still shows it (the server then names the problem).
 * - `quotationForOrderQuery`: one quotation with its lines, to fill the order's lines.
 *
 * Both need `sales.quotation.view`; without it the dropdown / prefill shows the server's refusal
 * and the order can be made without a quotation.
 */
import {
  OPTIONS_LIMIT,
  quotationListResponseSchema,
  quotationSchema,
  type Option,
  type OptionsResponse,
} from '@erp/shared';
import type { z } from 'zod';
import { formatDate } from '@/components/document/document-format';
import { api } from '@/core/api/client';
import type { OptionsQuery, OptionsSource } from '@/core/options/options';
import { quotationApi } from '@/modules/sales/quotation/quotation.api';

type QuotationPage = z.infer<typeof quotationListResponseSchema>;

export interface KnownQuotation {
  readonly id: string;
  readonly number: string;
}

/** The page as dropdown options (`QUO-1226-0001 — Pune Engineering, 09 Dec 2026`), saved one kept. */
export function toSentQuotationOptions(
  page: QuotationPage,
  include: string | undefined,
  known: KnownQuotation | null,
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
    items.push({ id: known.id, code: known.number, name: 'Saved on this order', isActive: true });
  }
  return { items, truncated: page.total > page.items.length };
}

/**
 * Options source for one customer (`''` = any customer). Build it with `useMemo` on its inputs: its
 * key decides the cache entry.
 */
export function sentQuotationOptions(
  customerId: string,
  known: KnownQuotation | null,
): OptionsSource {
  return {
    key: ['sales', 'quotation', 'sent-options', customerId, known?.id ?? ''],
    fetch: async (query: OptionsQuery, signal: AbortSignal) => {
      const page = await api.get('/sales/quotations', quotationListResponseSchema, {
        query: {
          q: query.q,
          status: 'SENT',
          customerId: customerId === '' ? undefined : customerId,
          sort: 'documentDate',
          dir: 'desc',
          pageSize: OPTIONS_LIMIT,
        },
        signal,
      });
      return toSentQuotationOptions(page, query.include, known);
    },
  };
}

/** One quotation with its lines (cached under the quotation screens' own detail key). */
export function quotationForOrderQuery(id: string) {
  return {
    queryKey: quotationApi.keys.detail(id),
    queryFn: ({ signal }: { signal: AbortSignal }) =>
      api.get(`/sales/quotations/${id}`, quotationSchema, { signal }),
  };
}
