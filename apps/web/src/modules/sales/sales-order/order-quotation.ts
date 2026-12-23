/**
 * The quotation a sales order is made from, as the order form reads it:
 *
 * - `sentQuotationOptions`: the quotation dropdown. Only SENT quotations without a sales order can
 *   become an order, of the chosen customer when one is chosen, searched on the server. The
 *   contract has no `/sales/quotations/options` endpoint, so the quotation list endpoint is asked with
 *   `status=SENT&availableForOrder=true`. That leaves out the quotation of the order being edited
 *   (`known`), so it is added here: the edit form shows it, and offers it again after clearing it.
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
import { quotationApi, SENT_OPTIONS_KEY } from '@/modules/sales/quotation/quotation.api';

type QuotationPage = z.infer<typeof quotationListResponseSchema>;

export interface KnownQuotation {
  readonly id: string;
  readonly number: string;
  /**
   * Set for the quotation saved on the order being edited: it is offered for this customer even
   * when it is not chosen at the moment (the order itself keeps it out of the server's answer).
   */
  readonly savedForCustomerId?: string;
}

/** True when the edited order's own quotation belongs in the list for this customer and search. */
function offersSaved(
  known: KnownQuotation | null,
  customerId: string,
  q: string | undefined,
): boolean {
  if (known?.savedForCustomerId === undefined) return false;
  if (customerId !== '' && customerId !== known.savedForCustomerId) return false;
  return q === undefined || known.number.toLowerCase().includes(q.toLowerCase());
}

/** The page as dropdown options (`QUO-1226-0001 — Pune Engineering, 09 Dec 2026`), saved one kept. */
export function toSentQuotationOptions(
  page: QuotationPage,
  include: string | undefined,
  known: KnownQuotation | null,
  offerKnown = false,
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
  if (known !== null && !seen.has(known.id) && (offerKnown || include === known.id)) {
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
    key: [...SENT_OPTIONS_KEY, customerId, known?.id ?? ''],
    fetch: async (query: OptionsQuery, signal: AbortSignal) => {
      const page = await api.get('/sales/quotations', quotationListResponseSchema, {
        query: {
          q: query.q,
          status: 'SENT',
          availableForOrder: 'true',
          customerId: customerId === '' ? undefined : customerId,
          sort: 'documentDate',
          dir: 'desc',
          pageSize: OPTIONS_LIMIT,
        },
        signal,
      });
      return toSentQuotationOptions(
        page,
        query.include,
        known,
        offersSaved(known, customerId, query.q),
      );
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
