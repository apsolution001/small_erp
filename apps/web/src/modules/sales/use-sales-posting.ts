import { DEFAULT_SALES_POSTING, type SalesPosting } from '@erp/shared';
import { useAuthenticatedSession } from '@/core/auth/session-context';

/**
 * Whether the company posts quotations / sales orders separately from saving them (Company settings
 * → Sales). Read from the session, so every user has it without the settings permission; an answer
 * without it means the default (posting required). Only for pages inside `RequireSession`.
 */
export function useSalesPosting(): SalesPosting {
  return useAuthenticatedSession().company.salesPosting ?? DEFAULT_SALES_POSTING;
}
