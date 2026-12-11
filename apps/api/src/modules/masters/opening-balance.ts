/**
 * Opening balance of a party master (customer and supplier; Accounts, 2026-12-11): the amount
 * outstanding when the company started using the app, and its date.
 *
 * Values are stored exactly as `numeric(15,2)` reads back (`"1500.00"`), so an unchanged balance
 * is never audited as a change; a 0 balance carries no date (the date would mean nothing).
 */
import { paiseToMoney, toPaise } from '@erp/shared';

export interface OpeningBalanceValues {
  openingBalance: string;
  openingBalanceDate: string | null;
}

/** `"1500"` → `"1500.00"`, the scale the column returns. */
export function toMoneyScale(value: string): string {
  return paiseToMoney(toPaise(value));
}

/** The stored opening balance columns of a validated body. */
export function openingBalanceValues(input: OpeningBalanceValues): OpeningBalanceValues {
  const openingBalance = toMoneyScale(input.openingBalance);
  return {
    openingBalance,
    openingBalanceDate: toPaise(openingBalance) === 0n ? null : input.openingBalanceDate,
  };
}
