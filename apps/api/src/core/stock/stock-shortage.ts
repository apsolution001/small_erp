/**
 * The `insufficient_stock` error (owner: negative stock is blocked, with a clear message naming the
 * item, the warehouse and the available quantity): "Only 4 KG of Steel Rod in Main Store."
 */
import { pgErrorOf, PG_CODES } from '../../db/pg-errors.js';
import { AppError } from '../http/app-error.js';
import { milliToDisplay, numericToMilli } from './quantity.js';
import type { StockShortage } from './stock.types.js';

/** The CHECK constraint that keeps `stock_balances.qty >= 0` (the database's safety net). */
export const BALANCE_NOT_NEGATIVE_CHECK = 'stock_balances_not_negative_ck';

/** How many shortages the message names before "and N more". `details` always lists all. */
const MAX_NAMED = 3;

export function shortageMessage(shortage: StockShortage): string {
  const available = milliToDisplay(numericToMilli(shortage.available));
  const place =
    shortage.binCode === null
      ? shortage.warehouseName
      : `${shortage.warehouseName}, bin ${shortage.binCode}`;
  return `Only ${available} ${shortage.uom} of ${shortage.itemName} in ${place}.`;
}

export function insufficientStockError(shortages: readonly StockShortage[]): AppError {
  const named = shortages.slice(0, MAX_NAMED).map(shortageMessage);
  const rest = shortages.length - named.length;
  const message = rest > 0 ? `${named.join(' ')} And ${String(rest)} more.` : named.join(' ');
  return new AppError('insufficient_stock', message, { shortages: [...shortages] });
}

/**
 * Translates the balance CHECK violation into `insufficient_stock` (it fires only if the service's
 * own check was bypassed, e.g. a future bug). Any other error is returned unchanged.
 */
export function translateBalanceError(error: unknown): unknown {
  const found = pgErrorOf(error);
  if (found?.code === PG_CODES.checkViolation && found.constraint === BALANCE_NOT_NEGATIVE_CHECK) {
    return new AppError('insufficient_stock', undefined, undefined, { cause: error });
  }
  return error;
}
