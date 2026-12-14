/**
 * Life-cycle guards every business document shares (purchase, sales; `core/documents.ts`): DRAFT
 * is editable and deletable and has no number; POST assigns the number; CANCEL reverses; a posted
 * document is never edited. Each guard throws `not_allowed` (409) with a message that names the way out.
 *
 * `label` is the document's name in a sentence, lower case: `purchase order`, `quotation`.
 */
import { AppError } from '../../core/http/app-error.js';

/** The statuses that mean "cancelled" / "draft" in every document table. */
export const DRAFT = 'DRAFT';
export const CANCELLED = 'CANCELLED';

/** PATCH / DELETE: only a DRAFT may be changed or removed. */
export function requireDraftToChange(status: string, label: string, action: 'edit' | 'delete') {
  if (status === DRAFT) return;
  const verb = action === 'edit' ? 'changed' : 'deleted';
  throw new AppError(
    'not_allowed',
    status === CANCELLED
      ? `This ${label} is cancelled, so it can't be ${verb}.`
      : `This ${label} is posted, so it can't be ${verb}. Cancel it instead.`,
  );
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
