/**
 * Daily at 09:00 India time: queues the low-stock alert of every organization that needs one
 * (modules/inventory/low-stock/low-stock-alert.ts). Also run when the worker starts, in case it was
 * down at 09:00; before 09:00 it does nothing. Safe to run twice or on two workers.
 *
 * Left out: organizations that switched the alert off, and those whose app is read-only or
 * suspended (they cannot act on it, and emails may be charged).
 */
import { indiaToday } from '@erp/shared';
import { eq } from 'drizzle-orm';
import { subscriptionStateOf } from '../core/billing/company-subscription.js';
import { withTenant } from '../core/tenant/with-tenant.js';
import type { Db } from '../db/client.js';
import { companies, companySubscriptions } from '../db/schema/index.js';
import { queueLowStockAlert } from '../modules/inventory/low-stock/low-stock-alert.js';
import type { JobContext } from './billing-email-message.js';

const FIRST_HOUR = 9;

/** Whether it is 09:00 or later in India. */
function isAlertTime(now: Date, today: string): boolean {
  const start = new Date(`${today}T${String(FIRST_HOUR).padStart(2, '0')}:00:00+05:30`);
  return now >= start;
}

async function companiesToCheck(db: Db, now: Date): Promise<string[]> {
  const rows = await db
    .select({ facts: companySubscriptions })
    .from(companies)
    .innerJoin(companySubscriptions, eq(companySubscriptions.companyId, companies.id))
    .where(eq(companies.lowStockEmailEnabled, true));
  return rows
    .filter((row) => subscriptionStateOf(row.facts, now).access === 'full')
    .map((row) => row.facts.companyId);
}

export async function queueLowStockAlerts(
  { app }: Pick<JobContext, 'app'>,
  now: Date,
): Promise<void> {
  const today = indiaToday(now);
  if (!isAlertTime(now, today)) return;
  for (const companyId of await companiesToCheck(app.db, now)) {
    try {
      await withTenant(app.db, companyId, (t) => queueLowStockAlert(t, today));
    } catch (error) {
      // One organization's fault must not cost the others their alert.
      app.log.error({ err: error, companyId }, 'low-stock check failed');
    }
  }
}
