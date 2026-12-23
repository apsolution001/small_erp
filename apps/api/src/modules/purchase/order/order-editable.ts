/**
 * When a purchase order may be edited (owner, 2026-12-23). The ONE rule behind both `PATCH /:id`
 * and the `editable` flag of the detail answer, so the two can't drift:
 * - DRAFT: always. CANCELLED: never;
 * - posted: only when the company does not require posting purchase orders, and only while it is
 *   SENT (nothing received) and no goods receipt or purchase bill of ANY status refers to it (a
 *   cancelled receipt's lines still hold foreign keys to its lines).
 *
 * PATCH calls it with the order locked `FOR UPDATE`; receipts (`FOR UPDATE`) and bills
 * (`FOR SHARE`) lock the order before they are saved, so a new one can't slip in between this check
 * and the write.
 */
import type { TenantTx } from '../../../core/tenant/with-tenant.js';
import { CANCELLED, changeRefusal, DRAFT } from '../../documents/document-state.js';
import { findPurchaseOrderReferrer, type PurchaseOrderReferrer } from './order.repo.js';

function referrerRefusal(referrer: PurchaseOrderReferrer): string {
  const what = referrer.kind === 'purchaseBill' ? 'purchase bill' : 'goods receipt';
  if (referrer.status === DRAFT) {
    return `A draft ${what} refers to this purchase order, so it can't be changed. Delete that draft first.`;
  }
  const title = referrer.kind === 'purchaseBill' ? 'Purchase bill' : 'Goods receipt';
  const cancelled = referrer.status === CANCELLED ? ' (cancelled)' : '';
  return `${title} ${referrer.number ?? ''}${cancelled} refers to this purchase order, so it can't be changed. Cancel this purchase order and create a new one.`;
}

/** Why the order can't be edited, naming the way out; null when it can. */
export async function purchaseOrderEditRefusal(
  t: TenantTx,
  order: { id: string; status: string },
  postingRequired: boolean,
): Promise<string | null> {
  if (postingRequired || order.status === DRAFT || order.status === CANCELLED) {
    return changeRefusal(order.status, 'purchase order', 'edit');
  }
  if (order.status !== 'SENT') {
    return "Goods were already received against this purchase order, so it can't be changed.";
  }
  const referrer = await findPurchaseOrderReferrer(t, order.id);
  return referrer ? referrerRefusal(referrer) : null;
}
