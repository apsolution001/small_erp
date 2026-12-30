/**
 * Email alert settings (contract `@erp/shared` settings/email-alerts.ts):
 *
 *   PUT /settings/company/email-alerts   → useUpdateEmailAlerts   (masters.company.edit, full input)
 *
 * They are read from the session (`company.emailAlerts`), so there is no GET here.
 */
import { emailAlertsSchema, type EmailAlerts, type SessionResponse } from '@erp/shared';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { api } from '@/core/api/client';
import { sessionQueryKey } from '@/core/auth/session.api';

/** The saved values go straight into the cached session, so the switch does not jump back. */
export function useUpdateEmailAlerts() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (input: EmailAlerts) =>
      api.put('/settings/company/email-alerts', emailAlertsSchema, input),
    onSuccess: (emailAlerts) => {
      queryClient.setQueryData<SessionResponse | null>(sessionQueryKey, (session) =>
        session ? { ...session, company: { ...session.company, emailAlerts } } : session,
      );
      void queryClient.invalidateQueries({ queryKey: sessionQueryKey });
    },
  });
}
