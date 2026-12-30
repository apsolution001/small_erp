import { DEFAULT_EMAIL_ALERTS, LOW_STOCK_REPEAT_DAYS, type EmailAlerts } from '@erp/shared';
import { useAuthenticatedSession } from '@/core/auth/session-context';
import { PostingSettingsCard, type PostingSetting } from '../PostingSettingsCard';
import { useUpdateEmailAlerts } from './email-alerts.api';

const SETTINGS: readonly PostingSetting<keyof EmailAlerts>[] = [
  {
    name: 'lowStockEmail',
    label: 'Low-stock email to Admins',
    description: `Stock is checked every day at 9:00 AM. Every Admin gets one email when an item goes below its reorder level, and again after ${String(LOW_STOCK_REPEAT_DAYS)} days if it is still low.`,
  },
];

/** Company settings → Email alerts: emails the app sends to the Admins by itself. */
export function EmailAlertsCard() {
  return (
    <PostingSettingsCard
      title="Email alerts"
      description="Emails Small ERP sends to your Admins by itself."
      settings={SETTINGS}
      saved={useAuthenticatedSession().company.emailAlerts ?? DEFAULT_EMAIL_ALERTS}
      save={useUpdateEmailAlerts()}
    />
  );
}
