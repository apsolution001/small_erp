/**
 * Which trial reminder belongs to a day (owner's flow: emails on trial days 7, 11 and 13; day 1 is
 * the sign-up day). Pure, on India dates `YYYY-MM-DD`.
 */
import { addDaysIso, daysInclusive, TRIAL_DAYS } from '@erp/shared';
import type { BillingEmailKind } from '../db/schema/index.js';

export type TrialReminderKind = Extract<BillingEmailKind, `TRIAL_${string}`>;

/** Latest first, so the first match is the only reminder still worth sending. */
const REMINDERS: readonly { day: number; kind: TrialReminderKind }[] = [
  { day: 13, kind: 'TRIAL_DAY_13' },
  { day: 11, kind: 'TRIAL_DAY_11' },
  { day: 7, kind: 'TRIAL_DAY_7' },
];
export const FIRST_REMINDER_DAY = 7;

/** The day of the trial `today` is, for a trial whose last day is `trialEndsOn`. */
export function trialDay(trialEndsOn: string, today: string): number {
  return daysInclusive(addDaysIso(trialEndsOn, -(TRIAL_DAYS - 1)), today);
}

/**
 * The reminder to have sent by `today`: the day's own, or the latest one missed while the worker
 * was down. Null before day 7 and after the trial ended.
 */
export function dueTrialReminder(trialEndsOn: string, today: string): TrialReminderKind | null {
  if (today > trialEndsOn) return null;
  const day = trialDay(trialEndsOn, today);
  return REMINDERS.find((reminder) => day >= reminder.day)?.kind ?? null;
}
