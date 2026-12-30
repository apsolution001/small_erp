/** How many emails were sent for one organization (contract `platform/platform-email-usage.ts`). */
import {
  EMAIL_USAGE_MONTHS,
  organizationEmailKindSchema,
  type EmailUsage,
  type EmailUsageUser,
} from '@erp/shared';
import { assertOrganizationExists } from '../platform-common/billing-snapshot.js';
import type { PlatformServiceContext } from '../platform-common/platform-context.js';
import { addMonths, countByMonth, countBySender, type SenderCountRow } from './email-usage.repo.js';

/** One row per sender, most emails first; the app's own row (alerts) last. */
export function toUsageUsers(rows: readonly SenderCountRow[]): EmailUsageUser[] {
  const users = new Map<string | null, EmailUsageUser>();
  for (const row of rows) {
    const kind = organizationEmailKindSchema.parse(row.kind);
    const found = users.get(row.userId) ?? {
      userId: row.userId,
      name: row.name,
      counts: { INVOICE: 0, PAYMENT_REMINDER: 0, LOW_STOCK_ALERT: 0 },
      total: 0,
    };
    found.counts[kind] += row.count;
    found.total += row.count;
    users.set(row.userId, found);
  }
  return [...users.values()].sort(
    (a, b) =>
      Number(a.userId === null) - Number(b.userId === null) ||
      b.total - a.total ||
      (a.name ?? '').localeCompare(b.name ?? ''),
  );
}

export async function getEmailUsage(
  ctx: PlatformServiceContext,
  organizationId: string,
  chosenMonth: string | undefined,
): Promise<EmailUsage> {
  await assertOrganizationExists(ctx.db, organizationId);
  const current = ctx.today.slice(0, 7);
  const month = chosenMonth ?? current;
  const oldest = addMonths(current, 1 - EMAIL_USAGE_MONTHS);
  const senders = await countBySender(ctx.db, organizationId, month);
  const counted = await countByMonth(ctx.db, organizationId, oldest);
  const byMonth = new Map(counted.map((row) => [row.month, row]));
  return {
    month,
    users: toUsageUsers(senders),
    months: Array.from({ length: EMAIL_USAGE_MONTHS }, (_, back) => {
      const name = addMonths(current, -back);
      return byMonth.get(name) ?? { month: name, organization: 0, cipherverse: 0 };
    }),
  };
}
