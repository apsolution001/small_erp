/**
 * No future date on a stock posting (2026-12-28): stock moves on the day it happens, so new stock
 * work dated after today in India is refused. A draft may carry a future date; posting it is what
 * fails. Reversals keep the original posting date and are never checked.
 *
 * Used by the stock service on every new posting (the last word) and by the opening stock import (so
 * its preview names the row).
 */
import { todayInIndia } from '../dates/india-date.js';
import { AppError } from '../http/app-error.js';

export const FUTURE_POSTING_DATE_MESSAGE =
  "The date can't be in the future. Stock moves on the day it happens.";

/** `date` is `YYYY-MM-DD`. */
export function isFuturePostingDate(date: string): boolean {
  return date > todayInIndia();
}

/**
 * Field error on `documentDate`, the date field of every stock document. The error's own message is
 * the same text, because posting from a View page has no form field to show it under.
 */
export function assertPostingDateNotFuture(date: string): void {
  if (!isFuturePostingDate(date)) return;
  throw new AppError('validation_failed', FUTURE_POSTING_DATE_MESSAGE, {
    fields: [{ path: 'documentDate', code: 'future_date', message: FUTURE_POSTING_DATE_MESSAGE }],
  });
}
