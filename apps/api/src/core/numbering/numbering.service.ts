/**
 * Core document numbering service (document-numbering skill). Every numbered document takes its
 * number here, INSIDE the transaction that inserts the document:
 *
 *   await withTenant(app.db, scope.companyId, async (t) => {
 *     const number = await nextDocumentNumber(t, 'salesInvoice', input.invoiceDate);
 *     await t.tx.insert(salesInvoices).values({ companyId: t.companyId, number, … });
 *   });
 *
 * How it stays safe:
 * - The counter is one atomic upsert-and-increment on `document_series` (keyed by company +
 *   document type + MMYY of the document date). Concurrent saves queue on the counter row, so two
 *   users never get the same number.
 * - The counter row is written in the caller's transaction: a save that rolls back also rolls its
 *   counter back, so a failed save uses up no number. (The row stays locked until the caller
 *   commits; keep document saves short.)
 * - At 9999 the upsert's `WHERE` refuses the increment and the save is blocked with
 *   `document_series_full`; the series never grows to 5 digits and nothing is renumbered.
 * - The series belongs to the document TYPE, not the prefix: a prefix changed mid-month applies to
 *   new numbers only and the series continues (`INV-1226-0004` → `SAL-1226-0005`).
 */
import { DOCUMENT_TYPES, type DocumentType } from '@erp/shared';
import { and, eq, sql } from 'drizzle-orm';
import { documentPrefixes, documentSeries } from '../../db/schema/index.js';
import { AppError } from '../http/app-error.js';
import type { TenantTx } from '../tenant/with-tenant.js';
import { formatDocumentNumber, MAX_SERIES_NO, periodOf } from './document-number.js';

/**
 * The company's numbering setup is broken (no prefix row for a document type). Every company gets
 * all prefixes at sign-up, so this is a data-integrity fault: it surfaces as a logged 500, never as
 * a user-facing message.
 */
export class DocumentNumberingIntegrityError extends Error {
  override readonly name = 'DocumentNumberingIntegrityError';
}

function assertDocumentType(documentType: string): asserts documentType is DocumentType {
  if (!Object.hasOwn(DOCUMENT_TYPES, documentType)) {
    throw new Error(`Unknown document type "${documentType}"`);
  }
}

/** The company's prefix for `documentType`; throws `DocumentNumberingIntegrityError` if missing. */
async function prefixOf(t: TenantTx, documentType: DocumentType): Promise<string> {
  const [row] = await t.tx
    .select({ prefix: documentPrefixes.prefix })
    .from(documentPrefixes)
    .where(
      and(
        eq(documentPrefixes.companyId, t.companyId),
        eq(documentPrefixes.documentType, documentType),
      ),
    );
  if (!row) {
    throw new DocumentNumberingIntegrityError(
      `Company ${t.companyId} has no document prefix for "${documentType}"`,
    );
  }
  return row.prefix;
}

/**
 * Takes the next number of the month's series: the first call of a month creates the row with
 * 0 and returns it; later calls add 1. Returns null when the series is already at 9999.
 */
async function takeSeriesNo(
  t: TenantTx,
  documentType: DocumentType,
  periodMmyy: string,
): Promise<number | null> {
  const rows = await t.tx
    .insert(documentSeries)
    .values({ companyId: t.companyId, documentType, periodMmyy, lastNo: 0 })
    .onConflictDoUpdate({
      target: [documentSeries.companyId, documentSeries.documentType, documentSeries.periodMmyy],
      set: { lastNo: sql`${documentSeries.lastNo} + 1` },
      setWhere: sql`${documentSeries.lastNo} < ${MAX_SERIES_NO}`,
    })
    .returning({ lastNo: documentSeries.lastNo });
  return rows[0]?.lastNo ?? null;
}

/**
 * The next `PPP-MMYY-NNNN` for `documentType`, from the month of `documentDate` (`YYYY-MM-DD`).
 * Must run in the transaction that saves the document.
 *
 * @throws AppError `document_series_full` (422) when the month already used 9999.
 * @throws DocumentNumberingIntegrityError (500) when the company has no prefix for the type.
 */
export async function nextDocumentNumber(
  t: TenantTx,
  documentType: DocumentType,
  documentDate: string,
): Promise<string> {
  assertDocumentType(documentType);
  const periodMmyy = periodOf(documentDate);
  const prefix = await prefixOf(t, documentType);
  const seriesNo = await takeSeriesNo(t, documentType, periodMmyy);
  if (seriesNo === null) {
    const label = DOCUMENT_TYPES[documentType].label;
    throw new AppError(
      'document_series_full',
      `${label} numbers for ${periodMmyy.slice(0, 2)}/${periodMmyy.slice(2)} have reached ${prefix}-${periodMmyy}-${String(MAX_SERIES_NO)}. No more can be saved this month. Contact your company admin.`,
      { documentType, period: periodMmyy, prefix },
    );
  }
  return formatDocumentNumber(prefix, periodMmyy, seriesNo);
}
