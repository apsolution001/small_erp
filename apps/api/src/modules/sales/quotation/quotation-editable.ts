/**
 * When a quotation may be edited (owner, 2026-12-23). The ONE rule behind both `PATCH /:id` and the
 * `editable` flag of the detail answer, so the two can't drift:
 * - DRAFT: always. CANCELLED: never;
 * - SENT: only when the company does not require posting quotations, and only while no sales order
 *   of ANY status refers to it (a cancelled order's lines still hold foreign keys to its lines).
 */
import { CANCELLED, changeRefusal, DRAFT } from '../../documents/document-state.js';

/** A sales order made from the quotation. */
export interface QuotationOrder {
  id: string;
  /** Null while DRAFT. */
  number: string | null;
  status: string;
}

/** The quotation's sales order that is not cancelled (`orders` newest first), or null. */
export function activeOrderOf(
  orders: readonly QuotationOrder[],
): { id: string; number: string | null } | null {
  const active = orders.find((order) => order.status !== CANCELLED);
  return active ? { id: active.id, number: active.number } : null;
}

/** Why the quotation can't be edited, naming the way out; null when it can. */
export function quotationEditRefusal(
  status: string,
  orders: readonly QuotationOrder[],
  postingRequired: boolean,
): string | null {
  if (postingRequired || status !== 'SENT') return changeRefusal(status, 'quotation', 'edit');
  if (orders.length === 0) return null;
  // A posted or cancelled order stays for good, so it decides the way out before a draft does.
  const lasting = orders.find((order) => order.status !== DRAFT);
  if (!lasting) {
    return "A draft sales order was made from this quotation, so it can't be changed. Delete that draft first.";
  }
  const isCancelled = lasting.status === CANCELLED;
  // A quotation can only be cancelled once its sales order is.
  const wayOut = isCancelled ? 'Cancel this quotation' : 'Cancel that order, then this quotation,';
  return `Sales order ${lasting.number ?? ''}${isCancelled ? ' (cancelled)' : ''} was made from this quotation, so it can't be changed. ${wayOut} and create a new one.`;
}
