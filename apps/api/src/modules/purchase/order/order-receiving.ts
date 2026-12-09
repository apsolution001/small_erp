/**
 * What a goods receipt does to its purchase order (called by the GRN service, inside the GRN's
 * post / cancel transaction):
 * - POST adds the GRN's quantities to the PO lines' `received_qty`, never beyond a line's pending
 *   qty (qty − received);
 * - CANCEL takes them off again;
 * - the PO status follows: nothing received → SENT, some → PARTLY_RECEIVED, all → RECEIVED.
 *
 * Over-receipt is checked under locks: the PO header row first, then its lines (`FOR UPDATE`, id
 * order). Two GRNs posting against one PO at the same moment therefore queue on the PO row, and
 * the second sees the first one's received quantities. `purchase_order_lines_received_ck` is the
 * database's second safety net.
 */
import { AppError } from '../../../core/http/app-error.js';
import {
  milliToDisplay,
  milliToNumeric,
  numericToMilli,
  quantityToMilli,
} from '../../../core/stock/quantity.js';
import type { TenantTx } from '../../../core/tenant/with-tenant.js';
import {
  findPurchaseOrder,
  lockPurchaseOrderLines,
  setPurchaseOrderStatus,
  setReceivedQty,
  type PurchaseOrderHeaderRow,
  type ReceivingLine,
} from './order.repo.js';

/** PO statuses a goods receipt may be received against. */
export const RECEIVABLE_STATUSES: ReadonlySet<string> = new Set(['SENT', 'PARTLY_RECEIVED']);

/** The PO status that matches its lines' received quantities. */
export function receivedStatusOf(
  lines: readonly { qty: string; receivedQty: string }[],
): 'SENT' | 'PARTLY_RECEIVED' | 'RECEIVED' {
  let anyReceived = false;
  let allReceived = true;
  for (const line of lines) {
    const received = numericToMilli(line.receivedQty);
    if (received > 0n) anyReceived = true;
    if (received < numericToMilli(line.qty)) allReceived = false;
  }
  if (lines.length > 0 && allReceived) return 'RECEIVED';
  return anyReceived ? 'PARTLY_RECEIVED' : 'SENT';
}

/** One GRN line as the PO sees it. */
export interface ReceiptLine {
  /** Request path of the GRN line (`lines.2`), named in error details. */
  path: string;
  purchaseOrderLineId: string;
  itemId: string;
  itemCode: string;
  itemName: string;
  uomCode: string;
  qty: string;
}

export interface PurchaseOrderStatusChange {
  id: string;
  number: string | null;
  from: string;
  to: string;
}

function poName(po: PurchaseOrderHeaderRow): string {
  return po.number ?? 'the purchase order';
}

async function lockedOrder(t: TenantTx, purchaseOrderId: string): Promise<PurchaseOrderHeaderRow> {
  const po = await findPurchaseOrder(t, purchaseOrderId, { forUpdate: true });
  // The GRN's foreign key + same-company save checks make this a data-integrity fault.
  if (!po) throw new Error(`Purchase order ${purchaseOrderId} of a goods receipt is missing`);
  return po;
}

/** Sums the receipt's quantities per PO line (several GRN lines may receive one PO line). */
function milliByOrderLine(lines: readonly ReceiptLine[]): Map<string, bigint> {
  const sums = new Map<string, bigint>();
  for (const line of lines) {
    sums.set(
      line.purchaseOrderLineId,
      (sums.get(line.purchaseOrderLineId) ?? 0n) + quantityToMilli(line.qty),
    );
  }
  return sums;
}

function lineIntegrity(
  po: PurchaseOrderHeaderRow,
  locked: Map<string, ReceivingLine>,
  lines: readonly ReceiptLine[],
): void {
  for (const line of lines) {
    const poLine = locked.get(line.purchaseOrderLineId);
    if (poLine?.itemId !== line.itemId) {
      throw new AppError(
        'not_allowed',
        `A line of this goods receipt no longer matches ${poName(po)}. Edit the draft and choose the order lines again.`,
        { paths: [line.path] },
      );
    }
  }
}

async function applyStatus(
  t: TenantTx,
  po: PurchaseOrderHeaderRow,
  lines: readonly ReceivingLine[],
  userId: string,
): Promise<PurchaseOrderStatusChange> {
  const to = receivedStatusOf(lines);
  if (to !== po.status) await setPurchaseOrderStatus(t, po.id, to, userId);
  return { id: po.id, number: po.number, from: po.status, to };
}

/**
 * GRN post: checks the PO (same supplier, SENT or PARTLY_RECEIVED) and every line's pending qty
 * under lock, then adds the quantities and moves the PO status.
 *
 * @throws AppError `not_allowed` (409) when the PO can't be received or a line would be
 *   over-received (`details.lines`: path, item, pending and requested qty).
 */
export async function receiveOnPurchaseOrder(
  t: TenantTx,
  input: {
    purchaseOrderId: string;
    supplierId: string;
    lines: readonly ReceiptLine[];
    userId: string;
  },
): Promise<PurchaseOrderStatusChange> {
  const po = await lockedOrder(t, input.purchaseOrderId);
  if (po.supplierId !== input.supplierId) {
    throw new AppError(
      'not_allowed',
      `${poName(po)} is for another supplier. Edit the draft and choose this supplier's order.`,
    );
  }
  if (!RECEIVABLE_STATUSES.has(po.status)) {
    throw new AppError(
      'not_allowed',
      `${poName(po)} is ${po.status === 'RECEIVED' ? 'fully received' : 'cancelled'}, so nothing more can be received against it.`,
    );
  }
  const lockedLines = await lockPurchaseOrderLines(t, po.id);
  const byId = new Map(lockedLines.map((line) => [line.id, line]));
  lineIntegrity(po, byId, input.lines);

  const requested = milliByOrderLine(input.lines);
  const over: Record<string, string>[] = [];
  const messages: string[] = [];
  for (const [lineId, milli] of requested) {
    const poLine = byId.get(lineId);
    if (!poLine) continue; // lineIntegrity already refused unknown lines
    const pending = numericToMilli(poLine.qty) - numericToMilli(poLine.receivedQty);
    if (milli > pending) {
      const first = input.lines.find((line) => line.purchaseOrderLineId === lineId);
      if (!first) continue;
      messages.push(
        `Only ${milliToDisplay(pending)} ${first.uomCode} of ${first.itemName} is still pending on ${poName(po)}.`,
      );
      for (const line of input.lines.filter((l) => l.purchaseOrderLineId === lineId)) {
        over.push({
          path: `${line.path}.qty`,
          itemCode: line.itemCode,
          pendingQty: milliToNumeric(pending),
          requestedQty: milliToNumeric(milli),
        });
      }
    }
  }
  if (over.length > 0) {
    throw new AppError(
      'not_allowed',
      `${messages.join(' ')} Lower the quantity on this goods receipt.`,
      { lines: over },
    );
  }

  const updated = lockedLines.map((line) => {
    const add = requested.get(line.id) ?? 0n;
    return { ...line, receivedQty: milliToNumeric(numericToMilli(line.receivedQty) + add) };
  });
  await setReceivedQty(
    t,
    updated
      .filter((line) => requested.has(line.id))
      .map((line) => ({ lineId: line.id, receivedQty: line.receivedQty })),
  );
  return applyStatus(t, po, updated, input.userId);
}

/**
 * GRN cancel: takes the GRN's quantities off the PO lines and moves the PO status back. Never
 * refused for business reasons (a GRN that was received is always on a received PO).
 */
export async function unreceiveOnPurchaseOrder(
  t: TenantTx,
  input: { purchaseOrderId: string; lines: readonly ReceiptLine[]; userId: string },
): Promise<PurchaseOrderStatusChange> {
  const po = await lockedOrder(t, input.purchaseOrderId);
  if (po.status !== 'PARTLY_RECEIVED' && po.status !== 'RECEIVED') {
    throw new Error(`Purchase order ${po.id} is ${po.status} but a posted GRN received on it`);
  }
  const lockedLines = await lockPurchaseOrderLines(t, po.id);
  const byId = new Map(lockedLines.map((line) => [line.id, line]));
  lineIntegrity(po, byId, input.lines);

  const removed = milliByOrderLine(input.lines);
  const updated = lockedLines.map((line) => {
    const take = removed.get(line.id) ?? 0n;
    const next = numericToMilli(line.receivedQty) - take;
    if (next < 0n) {
      throw new Error(`Received qty of purchase order line ${line.id} would go below zero`);
    }
    return { ...line, receivedQty: milliToNumeric(next) };
  });
  await setReceivedQty(
    t,
    updated
      .filter((line) => removed.has(line.id))
      .map((line) => ({ lineId: line.id, receivedQty: line.receivedQty })),
  );
  return applyStatus(t, po, updated, input.userId);
}
