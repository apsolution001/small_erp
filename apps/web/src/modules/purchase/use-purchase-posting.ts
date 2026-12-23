import { DEFAULT_PURCHASE_POSTING, type PurchasePosting } from '@erp/shared';
import { useAuthenticatedSession } from '@/core/auth/session-context';

/**
 * Whether the company posts each purchase document separately from saving it (Company settings →
 * Purchase). Read from the session, so every user has it without the settings permission; an answer
 * without it means the default (posting required). Only for pages inside `RequireSession`.
 */
export function usePurchasePosting(): PurchasePosting {
  return useAuthenticatedSession().company.purchasePosting ?? DEFAULT_PURCHASE_POSTING;
}
