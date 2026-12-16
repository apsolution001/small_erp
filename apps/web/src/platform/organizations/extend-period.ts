/**
 * Day arithmetic of the "Extend" dialog (owner 2026-12-16). A running trial / free period is
 * extended from its current last day; one that already ended (an expired organization that never
 * paid) from today, because the API wants a new last day after BOTH the current last day and today
 * (India). The "+ N days" choices count from that day, so they always give a date the API accepts.
 */
import { addDaysIso } from '@erp/shared';

export interface ExtendBase {
  /** True when the period's last day is before today: the organization is read-only now. */
  ended: boolean;
  /** The day the "+ N days" choices count from. */
  from: string;
}

export function extendBase(endsOn: string, today: string): ExtendBase {
  const ended = endsOn < today;
  return { ended, from: ended ? today : endsOn };
}

/** The new last day `days` after the base day. */
export function extendedUntil(base: ExtendBase, days: number): string {
  return addDaysIso(base.from, days);
}
