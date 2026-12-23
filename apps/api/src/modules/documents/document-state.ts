/**
 * Life-cycle guards every business document shares (purchase, sales; `core/documents.ts`): DRAFT
 * is editable and deletable and has no number; POST assigns the number; CANCEL reverses. A posted
 * document is never edited, except a quotation or sales order of a company that does not require
 * posting them (`quotation-editable.ts`, `sales-order-editable.ts`). Each guard throws
 * `not_allowed` (409) with a message that names the way out.
 *
 * `label` is the document's name in a sentence, lower case: `purchase order`, `quotation`.
 */
import { AppError, type FieldIssue } from '../../core/http/app-error.js';

/** The statuses that mean "cancelled" / "draft" in every document table. */
export const DRAFT = 'DRAFT';
export const CANCELLED = 'CANCELLED';

/** Why a document that is not a DRAFT can't be changed or removed; null for a DRAFT. */
export function changeRefusal(
  status: string,
  label: string,
  action: 'edit' | 'delete',
): string | null {
  if (status === DRAFT) return null;
  const verb = action === 'edit' ? 'changed' : 'deleted';
  return status === CANCELLED
    ? `This ${label} is cancelled, so it can't be ${verb}.`
    : `This ${label} is posted, so it can't be ${verb}. Cancel it instead.`;
}

/** PATCH / DELETE: only a DRAFT may be changed or removed. */
export function requireDraftToChange(status: string, label: string, action: 'edit' | 'delete') {
  const refusal = changeRefusal(status, label, action);
  if (refusal !== null) throw new AppError('not_allowed', refusal);
}

/**
 * Editing a posted document: its number holds the month of its date (`PPP-MMYY-NNNN`) and never
 * changes, so the date must stay in that month. A draft (no number) may take any date.
 */
export function postedDateIssues(
  saved: { number: string | null; documentDate: string } | null,
  documentDate: string,
): FieldIssue[] {
  if (saved?.number == null) return [];
  const [year, month] = saved.documentDate.split('-');
  if (documentDate.startsWith(`${year ?? ''}-${month ?? ''}-`)) return [];
  return [
    {
      path: 'documentDate',
      code: 'number_month_mismatch',
      message: `${saved.number} is numbered for ${month ?? ''}/${year ?? ''}. Choose a date in that month, or cancel this document and create a new one.`,
    },
  ];
}

/** POST …/post: only a DRAFT may be posted. */
export function requireDraftToPost(status: string, label: string): void {
  if (status === DRAFT) return;
  throw new AppError(
    'not_allowed',
    status === CANCELLED
      ? `This ${label} is cancelled, so it can't be posted.`
      : `This ${label} is already posted.`,
  );
}

/**
 * POST …/cancel: a DRAFT is deleted rather than cancelled, and a cancelled document stays
 * cancelled. Every other status passes (the caller adds its own rules).
 */
export function requirePostedToCancel(status: string, label: string): void {
  if (status === DRAFT) {
    throw new AppError('not_allowed', `This ${label} is a draft. Delete it instead of cancelling.`);
  }
  if (status === CANCELLED) {
    throw new AppError('not_allowed', `This ${label} is already cancelled.`);
  }
}

/** ISO text of a database timestamp (contract `z.iso.datetime({ offset: true })`). */
export function isoOrNull(value: Date | null): string | null {
  return value === null ? null : value.toISOString();
}
