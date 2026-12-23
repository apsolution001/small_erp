/**
 * Purchase posting settings (contract `@erp/shared` settings/purchase-posting.ts):
 *
 *   PUT /settings/company/purchase-posting   → useUpdatePurchasePosting   (masters.company.edit, full input)
 *
 * They are read from the session (`modules/purchase/use-purchase-posting.ts`), so there is no GET.
 */
import { purchasePostingSchema, type PurchasePosting, type SessionResponse } from '@erp/shared';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { api } from '@/core/api/client';
import { sessionQueryKey } from '@/core/auth/session.api';

/** Whether a sent purchase order is `editable` depends on the settings. */
const AFFECTED_KEY = ['purchase', 'order'] as const;

/**
 * Saves all four switches. The saved values go straight into the cached session, so the switch does
 * not jump back, and the session is then read again.
 */
export function useUpdatePurchasePosting() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (input: PurchasePosting) =>
      api.put('/settings/company/purchase-posting', purchasePostingSchema, input),
    onSuccess: (purchasePosting) => {
      queryClient.setQueryData<SessionResponse | null>(sessionQueryKey, (session) =>
        session ? { ...session, company: { ...session.company, purchasePosting } } : session,
      );
      void queryClient.invalidateQueries({ queryKey: sessionQueryKey });
      void queryClient.invalidateQueries({ queryKey: AFFECTED_KEY });
    },
  });
}
