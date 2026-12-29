/**
 * Subscription price by number of user seats (owner, 2026-12-09 pricing; 2026-12-15 billing
 * decisions). Prices are per organization per month, whole rupees, WITHOUT GST (18% is
 * added on top, `subscription-gst.ts`, owner 2026-12-29):
 *
 *   1 seat  ₹200 (Solo)        4–5 seats ₹400 (Business; 4 costs the same as 5, owner's choice)
 *   2 seats ₹250               6+ seats  ₹400 + ₹50 for each seat above 5
 *   3 seats ₹350
 *
 * There is NO setup fee in the app (owner 2026-12-15: arranged by direct contact only, never shown).
 */

/** Monthly price in rupees for 1..5 seats (index = seats). */
const BASE_MONTHLY_PRICE: readonly number[] = [0, 200, 250, 350, 400, 400];
/** Seats covered by the Business price. */
export const BUSINESS_PLAN_SEATS = 5;
/** Rupees per month for every seat above `BUSINESS_PLAN_SEATS`. */
export const EXTRA_SEAT_MONTHLY_PRICE = 50;
/** Upper bound on seats one organization can buy (a typo guard, not a business limit). */
export const MAX_SEATS = 1000;

function assertSeats(seats: number): void {
  if (!Number.isInteger(seats) || seats < 1 || seats > MAX_SEATS) {
    throw new Error(
      `Seats must be a whole number from 1 to ${String(MAX_SEATS)}, got ${String(seats)}`,
    );
  }
}

/** Monthly price in whole rupees for `seats` active users. */
export function monthlyPrice(seats: number): number {
  assertSeats(seats);
  const base = BASE_MONTHLY_PRICE[Math.min(seats, BUSINESS_PLAN_SEATS)];
  if (base === undefined) throw new Error(`No base price for ${String(seats)} seats`);
  return base + Math.max(0, seats - BUSINESS_PLAN_SEATS) * EXTRA_SEAT_MONTHLY_PRICE;
}

/** Price in whole rupees for `months` months (yearly = 12 × monthly, no discount). */
export function periodPrice(seats: number, months: number): number {
  if (!Number.isInteger(months) || months < 1 || months > 12) {
    throw new Error(`Months must be a whole number from 1 to 12, got ${String(months)}`);
  }
  return monthlyPrice(seats) * months;
}

/** The plan name shown next to a seat count. */
export function planName(seats: number): string {
  assertSeats(seats);
  if (seats === 1) return 'Solo';
  if (seats <= 3) return 'Team';
  if (seats <= BUSINESS_PLAN_SEATS) return 'Business';
  return `Business + ${String(seats - BUSINESS_PLAN_SEATS)}`;
}
