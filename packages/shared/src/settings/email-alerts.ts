/**
 * Emails the app sends to an organization's own Admins by itself (owner, 2026-12-30), one switch
 * per alert.
 *
 * Low stock: checked once a day at 09:00 India time. Every active Admin gets one email with all the
 * low items when an item has newly gone low, or `LOW_STOCK_REPEAT_DAYS` days after the last email
 * when one is still low. On by default.
 *
 * `PUT /api/settings/company/email-alerts` (`masters.company.edit`), full input, answers the saved
 * settings. Every signed-in user reads them from the session (`company.emailAlerts`).
 */
import { z } from 'zod';

/** Days between two emails about an item that stays low. */
export const LOW_STOCK_REPEAT_DAYS = 5;

export const emailAlertsSchema = z.object({ lowStockEmail: z.boolean() });
export type EmailAlerts = z.infer<typeof emailAlertsSchema>;

export const DEFAULT_EMAIL_ALERTS: EmailAlerts = { lowStockEmail: true };
