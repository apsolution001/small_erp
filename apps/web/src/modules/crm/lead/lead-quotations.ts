import type { ListQueryParams } from '@/components/data-table/list-state';

/** Rows the lead's Quotations card shows at first ("Show more" asks for the rest). */
export const LEAD_QUOTATIONS_SHOWN = 10;

/** The list request of the lead's Quotations card: one lead, newest date first. */
export function leadQuotationsQuery(
  leadId: string,
  pageSize: number = LEAD_QUOTATIONS_SHOWN,
): ListQueryParams {
  return { leadId, sort: 'documentDate', dir: 'desc', page: 1, pageSize };
}
