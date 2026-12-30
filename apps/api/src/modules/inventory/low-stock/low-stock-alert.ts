/**
 * The daily low-stock check of one company (rules: shared `settings/email-alerts.ts`): decides
 * whether the Admins get an email today and queues one per active Admin.
 *
 * An email is due when an item is low that the Admins were not told about, or were last told about
 * `LOW_STOCK_REPEAT_DAYS` days ago or more. It lists every low item, so the wait starts again for
 * all of them. An item that is no longer low is forgotten: low again later is news again.
 */
import { daysInclusive, LOW_STOCK_REPEAT_DAYS } from '@erp/shared';
import { and, asc, eq, notInArray } from 'drizzle-orm';
import type { TenantTx } from '../../../core/tenant/with-tenant.js';
import { lowStockAlertItems, lowStockEmails, roles, user } from '../../../db/schema/index.js';
import { findEmailAlerts } from '../../settings/company/email-alerts.repo.js';
import { allLowStock } from './low-stock.repo.js';

export interface AlertAdmin {
  id: string;
  email: string;
}

/** The company's active Admins, oldest first; with `userId`, only that one. */
export function findActiveAdmins(t: TenantTx, userId?: string): Promise<AlertAdmin[]> {
  return t.tx
    .select({ id: user.id, email: user.email })
    .from(user)
    .innerJoin(roles, and(eq(roles.id, user.roleId), eq(roles.companyId, t.companyId)))
    .where(
      and(
        eq(user.companyId, t.companyId),
        eq(user.isActive, true),
        eq(roles.isAdmin, true),
        userId === undefined ? undefined : eq(user.id, userId),
      ),
    )
    .orderBy(asc(user.createdAt));
}

/** Whether an item last alerted on `alertedOn` (undefined: never) needs an email `today`. Pure. */
export function isAlertDue(alertedOn: string | undefined, today: string): boolean {
  if (alertedOn === undefined) return true;
  return daysInclusive(alertedOn, today) - 1 >= LOW_STOCK_REPEAT_DAYS;
}

async function wasCheckedToday(t: TenantTx, today: string): Promise<boolean> {
  const rows = await t.tx
    .select({ id: lowStockEmails.id })
    .from(lowStockEmails)
    .where(and(eq(lowStockEmails.companyId, t.companyId), eq(lowStockEmails.alertDate, today)))
    .limit(1);
  return rows.length > 0;
}

async function forgetItemsExcept(t: TenantTx, itemIds: readonly string[]): Promise<void> {
  await t.tx
    .delete(lowStockAlertItems)
    .where(
      and(
        eq(lowStockAlertItems.companyId, t.companyId),
        itemIds.length === 0 ? undefined : notInArray(lowStockAlertItems.itemId, [...itemIds]),
      ),
    );
}

/** Queues today's emails; answers how many. The locked company row keeps two workers apart. */
export async function queueLowStockAlert(t: TenantTx, today: string): Promise<number> {
  const { lowStockEmail } = await findEmailAlerts(t, { forUpdate: true });
  if (!lowStockEmail || (await wasCheckedToday(t, today))) return 0;

  const itemIds = (await allLowStock(t, { dir: 'asc' })).map((row) => row.itemId);
  await forgetItemsExcept(t, itemIds);
  if (itemIds.length === 0) return 0;

  const alerted = await t.tx
    .select({ itemId: lowStockAlertItems.itemId, alertedOn: lowStockAlertItems.alertedOn })
    .from(lowStockAlertItems)
    .where(eq(lowStockAlertItems.companyId, t.companyId));
  const lastAlert = new Map(alerted.map((row) => [row.itemId, row.alertedOn]));
  if (!itemIds.some((id) => isAlertDue(lastAlert.get(id), today))) return 0;

  const admins = await findActiveAdmins(t);
  if (admins.length === 0) return 0;
  const { companyId } = t;
  await t.tx.insert(lowStockEmails).values(
    admins.map((admin) => ({
      companyId,
      userId: admin.id,
      toEmail: admin.email,
      alertDate: today,
    })),
  );
  await forgetItemsExcept(t, []);
  await t.tx
    .insert(lowStockAlertItems)
    .values(itemIds.map((itemId) => ({ companyId, itemId, alertedOn: today })));
  return admins.length;
}
