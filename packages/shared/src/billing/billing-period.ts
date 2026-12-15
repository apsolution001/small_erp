/**
 * Billing periods and mid-period seat increases (owner decisions 2026-12-15).
 *
 * - Each organization renews on ITS OWN date: the day of month it first paid (`anchorDay`). A
 *   period runs from one anchor date to the day before the next. When a month is shorter than the
 *   anchor day, the anchor falls on that month's last day, and the next period goes back to the
 *   real anchor day (anchor 31: 31 Jan – 27 Feb, 28 Feb – 30 Mar, 31 Mar – 29 Apr …), so periods
 *   never drift.
 * - Paying early or during grace continues right after `paidUntil` (nothing is lost, and grace
 *   days that were used are part of the next period). Paying after expiry starts a new period, and
 *   a new anchor, on the day the money was received.
 * - Adding seats mid-period: pro-rata by days for the rest of the period; the full new price from
 *   the next period. Removing seats takes effect from the next period only (no refunds), so it
 *   never produces an amount.
 */
import { paiseToMoney } from '../core/money.js';
import {
  addDaysIso,
  daysInMonth,
  daysInclusive,
  isoDateOf,
  isoDateParts,
} from './billing-dates.js';
import { monthlyPrice } from './pricing.js';
import { graceEndsOn } from './subscription-status.js';

/** Both ends inclusive, `YYYY-MM-DD`. */
export interface BillingPeriod {
  from: string;
  to: string;
}

/** Longest period one payment can cover (yearly = 12 × monthly). */
export const MAX_PERIOD_MONTHS = 12;

function assertAnchorDay(anchorDay: number): void {
  if (!Number.isInteger(anchorDay) || anchorDay < 1 || anchorDay > 31) {
    throw new Error(`Billing anchor day must be 1–31, got ${String(anchorDay)}`);
  }
}

function assertMonths(months: number): void {
  if (!Number.isInteger(months) || months < 1 || months > MAX_PERIOD_MONTHS) {
    throw new Error(`Months must be 1–${String(MAX_PERIOD_MONTHS)}, got ${String(months)}`);
  }
}

/** The anchor date of `year`-`month`, moved to the month's last day when the month is shorter. */
function anchorDateIn(anchorDay: number, year: number, month: number): string {
  return isoDateOf(year, month, Math.min(anchorDay, daysInMonth(year, month)));
}

/** The first anchor date strictly after `date`. */
function nextAnchorAfter(anchorDay: number, date: string): string {
  const { year, month } = isoDateParts(date);
  const sameMonth = anchorDateIn(anchorDay, year, month);
  if (sameMonth > date) return sameMonth;
  return month === 12
    ? anchorDateIn(anchorDay, year + 1, 1)
    : anchorDateIn(anchorDay, year, month + 1);
}

/**
 * The period of `months` months that starts on `from` (normally an anchor date), ending the day
 * before the `months`-th next anchor date.
 */
export function nextPeriod(input: {
  anchorDay: number;
  from: string;
  months?: number;
}): BillingPeriod {
  const months = input.months ?? 1;
  assertAnchorDay(input.anchorDay);
  assertMonths(months);
  let boundary = input.from;
  for (let i = 0; i < months; i += 1) boundary = nextAnchorAfter(input.anchorDay, boundary);
  return { from: input.from, to: addDaysIso(boundary, -1) };
}

export interface RenewalInput {
  /** The day the money was received (`YYYY-MM-DD`). */
  receivedOn: string;
  /** Stored facts of the organization (null when it never paid). */
  paidUntil: string | null;
  billingAnchorDay: number | null;
  /** Months paid for (1 = monthly, 12 = yearly). Default 1. */
  months?: number;
}

export interface Renewal {
  /** The anchor day to store (unchanged when the subscription continues). */
  anchorDay: number;
  period: BillingPeriod;
  /** True when the period continues right after `paidUntil`; false for a fresh start. */
  continues: boolean;
}

/**
 * The period a SUBSCRIPTION payment received on `receivedOn` pays for:
 * - paid before and received on or before the last grace day → continues from `paidUntil + 1`
 *   with the same anchor;
 * - first payment (trial, or never paid) or received after grace → starts on `receivedOn`, which
 *   becomes the new anchor day.
 */
export function renewalPeriod(input: RenewalInput): Renewal {
  isoDateParts(input.receivedOn);
  const { paidUntil, billingAnchorDay } = input;
  if (
    paidUntil !== null &&
    billingAnchorDay !== null &&
    input.receivedOn <= graceEndsOn(paidUntil)
  ) {
    const period = nextPeriod({
      anchorDay: billingAnchorDay,
      from: addDaysIso(paidUntil, 1),
      ...(input.months === undefined ? {} : { months: input.months }),
    });
    return { anchorDay: billingAnchorDay, period, continues: true };
  }
  const anchorDay = isoDateParts(input.receivedOn).day;
  const period = nextPeriod({
    anchorDay,
    from: input.receivedOn,
    ...(input.months === undefined ? {} : { months: input.months }),
  });
  return { anchorDay, period, continues: false };
}

export interface ExtraSeatsInput {
  /** Seats paid for the current period now. */
  currentSeats: number;
  /** The new total seat count (more than `currentSeats`). */
  newSeats: number;
  /** The current paid period. */
  period: BillingPeriod;
  /** Months the current period covers (1 monthly, 12 yearly). Default 1. */
  periodMonths?: number;
  /** First day the extra seats are used (inside the period); that day is charged. */
  effectiveOn: string;
}

export interface ExtraSeatsCharge {
  /** Amount to charge, money string with 2 decimals (half-up to the paisa), e.g. `"25.00"`. */
  amount: string;
  /** Monthly price difference in whole rupees (new seats − current seats). */
  monthlyDifference: number;
  /** Days charged: `effectiveOn` to the period end, both included. */
  days: number;
  /** Days in the whole period. */
  periodDays: number;
}

/**
 * Pro-rata charge for adding seats mid-period: the period's price difference × days left / days
 * in the period. Example: 5 → 6 seats (+₹50 a month), 30-day period, effective on day 16 →
 * 15 days left → ₹25.00.
 */
export function proRataExtraSeats(input: ExtraSeatsInput): ExtraSeatsCharge {
  const { currentSeats, newSeats, period, effectiveOn } = input;
  const months = input.periodMonths ?? 1;
  assertMonths(months);
  if (newSeats <= currentSeats) {
    throw new Error(
      `Extra seats need more seats than now (${String(currentSeats)} → ${String(newSeats)}); fewer seats apply from the next period`,
    );
  }
  if (period.to < period.from) throw new Error(`Period ends before it starts`);
  if (effectiveOn < period.from || effectiveOn > period.to) {
    throw new Error(`${effectiveOn} is outside the period ${period.from} – ${period.to}`);
  }
  const monthlyDifference = monthlyPrice(newSeats) - monthlyPrice(currentSeats);
  const periodDays = daysInclusive(period.from, period.to);
  const days = daysInclusive(effectiveOn, period.to);
  // Integer paise, half-up: (2·n + d) / (2·d).
  const numerator = BigInt(monthlyDifference * months * 100) * BigInt(days);
  const denominator = BigInt(periodDays);
  const paise = (numerator * 2n + denominator) / (denominator * 2n);
  return { amount: paiseToMoney(paise), monthlyDifference, days, periodDays };
}
