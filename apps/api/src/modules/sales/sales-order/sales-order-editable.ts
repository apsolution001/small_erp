/**
 * When a sales order may be edited (owner, 2026-12-23). The ONE rule behind both `PATCH /:id` and
 * the `editable` flag of the detail answer, so the two can't drift:
 * - DRAFT: always. CANCELLED: never;
 * - posted: only when the company does not require posting sales orders, and only while it is
 *   CONFIRMED (nothing delivered) and no delivery challan or sales invoice of ANY status refers to
 *   it (a cancelled challan's lines still hold foreign keys to its lines).
 *
 * PATCH calls it with the order locked `FOR UPDATE`; challans and invoices lock the order
 * `FOR SHARE` before they are saved, so a new one can't slip in between this check and the write.
 */
import type { TenantTx } from '../../../core/tenant/with-tenant.js';
import { CANCELLED, changeRefusal, DRAFT } from '../../documents/document-state.js';
import { findSalesOrderReferrer, type SalesOrderReferrer } from './sales-order.repo.js';

function referrerRefusal(referrer: SalesOrderReferrer): string {
  const what = referrer.kind === 'salesInvoice' ? 'sales invoice' : 'delivery challan';
  if (referrer.status === DRAFT) {
    return `A draft ${what} refers to this sales order, so it can't be changed. Delete that draft first.`;
  }
  const title = referrer.kind === 'salesInvoice' ? 'Sales invoice' : 'Delivery challan';
  const cancelled = referrer.status === CANCELLED ? ' (cancelled)' : '';
  return `${title} ${referrer.number ?? ''}${cancelled} refers to this sales order, so it can't be changed. Cancel this sales order and create a new one.`;
}

/** Why the order can't be edited, naming the way out; null when it can. */
export async function salesOrderEditRefusal(
  t: TenantTx,
  order: { id: string; number: string | null; status: string },
  postingRequired: boolean,
): Promise<string | null> {
  if (postingRequired || order.status === DRAFT || order.status === CANCELLED) {
    return changeRefusal(order.status, 'sales order', 'edit');
  }
  if (order.status !== 'CONFIRMED') {
    return `Goods were already delivered against ${order.number ?? 'this sales order'}, so it can't be changed. Cancel its delivery challans, then cancel the sales order and create a new one.`;
  }
  const referrer = await findSalesOrderReferrer(t, order.id);
  return referrer ? referrerRefusal(referrer) : null;
}
