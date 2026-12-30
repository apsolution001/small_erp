/**
 * Prices as the pages show them, worked out while the site is built from the same rules the app
 * charges by (`@erp/shared` billing), so the two can never differ.
 */
import { addSubscriptionGst, monthlyPrice } from '@erp/shared';

/** The calculator goes up to this many users; the price of more follows the same rule. */
export const CALCULATOR_MAX_USERS = 25;
export const MONTHS = { monthly: 1, yearly: 12 } as const;

export interface Price {
  /** Whole rupees, without GST. */
  readonly price: number;
  /** What is paid, GST included, as text with paise: `236.00`. */
  readonly total: string;
}

export interface UserPrice {
  readonly users: number;
  readonly monthly: Price;
  readonly yearly: Price;
}

function priceFor(users: number, months: number): Price {
  const price = monthlyPrice(users) * months;
  return { price, total: totalWithGst(price) };
}

/** The total is the same for a customer of any state; only the split of the GST differs. */
function totalWithGst(price: number): string {
  return addSubscriptionGst(String(price), '24', null).totalAmount;
}

export const PRICES: readonly UserPrice[] = Array.from(
  { length: CALCULATOR_MAX_USERS },
  (_, index) => ({
    users: index + 1,
    monthly: priceFor(index + 1, MONTHS.monthly),
    yearly: priceFor(index + 1, MONTHS.yearly),
  }),
);

/** `₹1,23,456`, with paise only when there are any. */
export function rupees(amount: number | string): string {
  const value = Number(amount);
  return `₹${value.toLocaleString('en-IN', {
    minimumFractionDigits: Number.isInteger(value) ? 0 : 2,
    maximumFractionDigits: 2,
  })}`;
}
