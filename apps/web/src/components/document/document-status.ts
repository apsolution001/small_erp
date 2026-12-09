/**
 * Every document status belongs to one of four kinds, which decide its badge colour and which
 * actions the View page offers (`DocumentActions`):
 *
 *   draft      editable, deletable, can be posted          (DRAFT)
 *   open       posted, work still to follow                (PO: SENT, PARTLY_RECEIVED)
 *   done       posted, complete                            (POSTED, PO: RECEIVED)
 *   cancelled  reversed; nothing more can be done          (CANCELLED)
 *
 * Each document maps its own statuses once (`Record<Status, DocumentStatusKind>`), next to the
 * labels from `@erp/shared`.
 */
export type DocumentStatusKind = 'draft' | 'open' | 'done' | 'cancelled';

/** The kinds of the common life cycle `DRAFT → POSTED → CANCELLED` (`documentStatusSchema`). */
export const POSTABLE_STATUS_KINDS = {
  DRAFT: 'draft',
  POSTED: 'done',
  CANCELLED: 'cancelled',
} as const satisfies Record<'DRAFT' | 'POSTED' | 'CANCELLED', DocumentStatusKind>;
