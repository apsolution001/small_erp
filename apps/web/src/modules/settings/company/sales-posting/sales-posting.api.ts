/**
 * Sales posting settings (contract `@erp/shared` settings/sales-posting.ts):
 *
 *   PUT /settings/company/sales-posting   → useUpdateSalesPosting   (masters.company.edit, full input)
 *
 * They are read from the session (`modules/sales/use-sales-posting.ts`), so there is no GET here.
 */
import { salesPostingSchema, type SalesPosting, type SessionResponse } from '@erp/shared';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { api } from '@/core/api/client';
import { sessionQueryKey } from '@/core/auth/session.api';

/** Whether a saved quotation / sales order is `editable` depends on the settings. */
const AFFECTED_KEYS = [
  ['sales', 'quotation'],
  ['sales', 'order'],
] as const;

/**
 * Saves both switches. The saved values go straight into the cached session, so the switch does
 * not jump back, and the session is then read again.
 */
export function useUpdateSalesPosting() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (input: SalesPosting) =>
      api.put('/settings/company/sales-posting', salesPostingSchema, input),
    onSuccess: (salesPosting) => {
      queryClient.setQueryData<SessionResponse | null>(sessionQueryKey, (session) =>
        session ? { ...session, company: { ...session.company, salesPosting } } : session,
      );
      void queryClient.invalidateQueries({ queryKey: sessionQueryKey });
      for (const queryKey of AFFECTED_KEYS) void queryClient.invalidateQueries({ queryKey });
    },
  });
}
