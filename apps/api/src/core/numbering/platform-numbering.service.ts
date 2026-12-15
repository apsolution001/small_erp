/**
 * Platform-level document numbers (not per company): today only `SUB-MMYY-NNNN`, the receipt number
 * of every subscription payment (owner decision 2026-12-15). Same format and rules as company
 * documents (document-numbering skill), reusing the pure parts of `document-number.ts`:
 *
 * - `MMYY` from the document date (a subscription payment: its received date);
 * - the first number of a month is 0000; the series resets every month;
 * - at 9999 the save is blocked (`document_series_full`), never renumbered or grown to 5 digits;
 * - one atomic upsert-and-increment on `platform_document_series`, INSIDE the transaction that
 *   inserts the payment: parallel saves never share a number and a rolled-back save uses none.
 *
 * Runs on a platform transaction (the API's own connection, never `withTenant`: the tenant role has
 * no rights on `platform_document_series`).
 *
 *   await app.db.transaction(async (tx) => {
 *     const number = await nextPlatformDocumentNumber(tx, SUBSCRIPTION_PAYMENT_PREFIX, receivedOn);
 *     await tx.insert(subscriptionPayments).values({ number, … });
 *   });
 */
import { SUBSCRIPTION_PAYMENT_PREFIX } from '@erp/shared';
import { sql } from 'drizzle-orm';
import type { Tx } from '../../db/client.js';
import { platformDocumentSeries } from '../../db/schema/index.js';
import { AppError } from '../http/app-error.js';
import { formatDocumentNumber, MAX_SERIES_NO, periodOf } from './document-number.js';

/** Every platform series and what it numbers (used in the "series full" message). */
export const PLATFORM_SERIES = {
  [SUBSCRIPTION_PAYMENT_PREFIX]: 'Subscription payment',
} as const;
export type PlatformSeries = keyof typeof PLATFORM_SERIES;

/**
 * The next `PPP-MMYY-NNNN` of platform `series` for the month of `documentDate` (`YYYY-MM-DD`).
 *
 * @throws AppError `document_series_full` (422) when the month already used 9999.
 */
export async function nextPlatformDocumentNumber(
  tx: Tx,
  series: PlatformSeries,
  documentDate: string,
): Promise<string> {
  if (!Object.hasOwn(PLATFORM_SERIES, series)) {
    throw new Error(`Unknown platform series "${series}"`);
  }
  const periodMmyy = periodOf(documentDate);
  const rows = await tx
    .insert(platformDocumentSeries)
    .values({ series, periodMmyy, lastNo: 0 })
    .onConflictDoUpdate({
      target: [platformDocumentSeries.series, platformDocumentSeries.periodMmyy],
      set: { lastNo: sql`${platformDocumentSeries.lastNo} + 1` },
      setWhere: sql`${platformDocumentSeries.lastNo} < ${MAX_SERIES_NO}`,
    })
    .returning({ lastNo: platformDocumentSeries.lastNo });
  const seriesNo = rows[0]?.lastNo;
  if (seriesNo === undefined) {
    throw new AppError(
      'document_series_full',
      `${PLATFORM_SERIES[series]} numbers for ${periodMmyy.slice(0, 2)}/${periodMmyy.slice(2)} have reached ${series}-${periodMmyy}-${String(MAX_SERIES_NO)}. No more can be saved this month.`,
      { series, period: periodMmyy },
    );
  }
  return formatDocumentNumber(series, periodMmyy, seriesNo);
}
