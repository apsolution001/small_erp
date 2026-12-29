/**
 * Daily: queues the trial reminder of today for every organization still on its sign-up trial.
 * Left out: organizations created by the team (FREE), paid or suspended ones, and those that
 * already approved auto-renewal (their app will not become read-only). Safe to run twice or on two
 * workers: the outbox keeps one email per company, reminder and trial end date.
 */
import { addDaysIso, indiaToday, LIVE_GATEWAY_STATUSES, TRIAL_DAYS } from '@erp/shared';
import { and, asc, eq, gte, inArray, isNull, lte, notExists, sql } from 'drizzle-orm';
import { enqueueBillingEmail } from '../core/billing/billing-emails.js';
import type { Db } from '../db/client.js';
import { companySubscriptions, gatewaySubscriptions, roles, user } from '../db/schema/index.js';
import { dueTrialReminder, FIRST_REMINDER_DAY } from './trial-reminder-days.js';

/** Unpaid sign-up trials; with `companyId`, only that organization (checked again before sending). */
export function findTrialsToRemind(
  db: Db,
  range: { from: string; to: string },
  companyId?: string,
) {
  const autoRenewal = db
    .select({ one: sql`1` })
    .from(gatewaySubscriptions)
    .where(
      and(
        eq(gatewaySubscriptions.companyId, companySubscriptions.companyId),
        inArray(gatewaySubscriptions.status, [...LIVE_GATEWAY_STATUSES]),
      ),
    );
  return db
    .select({
      companyId: companySubscriptions.companyId,
      trialEndsOn: companySubscriptions.trialEndsOn,
    })
    .from(companySubscriptions)
    .where(
      and(
        eq(companySubscriptions.trialKind, 'TRIAL'),
        isNull(companySubscriptions.paidUntil),
        isNull(companySubscriptions.suspendedAt),
        gte(companySubscriptions.trialEndsOn, range.from),
        lte(companySubscriptions.trialEndsOn, range.to),
        notExists(autoRenewal),
        companyId === undefined ? undefined : eq(companySubscriptions.companyId, companyId),
      ),
    );
}

/** The oldest active Admin of the company: who billing emails go to. */
async function findAdminEmail(db: Db, companyId: string): Promise<string | undefined> {
  const [admin] = await db
    .select({ email: user.email })
    .from(user)
    .innerJoin(roles, and(eq(roles.id, user.roleId), eq(roles.companyId, user.companyId)))
    .where(and(eq(user.companyId, companyId), eq(user.isActive, true), eq(roles.isAdmin, true)))
    .orderBy(asc(user.createdAt))
    .limit(1);
  return admin?.email;
}

export async function queueTrialReminders(db: Db, now: Date): Promise<void> {
  const today = indiaToday(now);
  // Trials that are on day 7 or later and have not ended.
  const range = { from: today, to: addDaysIso(today, TRIAL_DAYS - FIRST_REMINDER_DAY) };
  for (const trial of await findTrialsToRemind(db, range)) {
    const kind = dueTrialReminder(trial.trialEndsOn, today);
    const toEmail = kind === null ? undefined : await findAdminEmail(db, trial.companyId);
    if (kind === null || toEmail === undefined) continue;
    await enqueueBillingEmail(db, {
      companyId: trial.companyId,
      kind,
      reference: trial.trialEndsOn,
      toEmail,
    });
  }
}
