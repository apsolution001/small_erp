/**
 * The priced bill lines of a goods receipt the user adds to a bill:
 *
 * - quantity: received − returned on the GRN line, in the GRN line's unit when exact in it (a line
 *   returned in full is left out; the API also takes off what other posted bills hold); the price
 *   below is converted to that unit;
 * - price: from the PO line the GRN line was received against (rate, discount %, GST %) when the
 *   user may read purchase orders; else the item master's purchase price and GST rate (no
 *   discount) when the user may read items; else left empty for the user.
 *
 * A price that can't be read is only a missing prefill (the user types it); the GRN itself must be
 * readable, so that failure is the caller's to show.
 */
import type { GoodsReceipt, PurchaseOrder } from '@erp/shared';
import type { QueryClient } from '@tanstack/react-query';
import { fetchDocumentItem } from '@/components/document/document-items';
import { goodsReceiptQuery, purchaseOrderQuery } from './bill.api';
import {
  linesFromReceipt,
  priceFromItem,
  priceFromOrderLine,
  type LinePrice,
  type PurchaseBillLineValues,
} from './bill-form';

export interface ReceiptLineAccess {
  readonly canReadOrders: boolean;
  readonly canReadItems: boolean;
}

export interface ReceiptLines {
  readonly receipt: GoodsReceipt;
  /** Empty when everything on the GRN was returned. */
  readonly lines: PurchaseBillLineValues[];
}

async function orderOf(
  queryClient: QueryClient,
  receipt: GoodsReceipt,
  canReadOrders: boolean,
): Promise<PurchaseOrder | null> {
  if (receipt.purchaseOrder === null || !canReadOrders) return null;
  try {
    return await queryClient.query(purchaseOrderQuery(receipt.purchaseOrder.id));
  } catch {
    return null;
  }
}

/** Reads the GRN (rejects with the API error), then the prices it can. */
export async function fetchReceiptLines(
  queryClient: QueryClient,
  goodsReceiptId: string,
  access: ReceiptLineAccess,
): Promise<ReceiptLines> {
  const receipt = await queryClient.query(goodsReceiptQuery(goodsReceiptId));
  const order = await orderOf(queryClient, receipt, access.canReadOrders);
  const orderLines = new Map(order?.lines.map((line) => [line.id, line]) ?? []);

  const prices = new Map<string, LinePrice>();
  const unpriced: GoodsReceipt['lines'] = [];
  for (const line of receipt.lines) {
    const orderLine =
      line.purchaseOrderLineId === null ? undefined : orderLines.get(line.purchaseOrderLineId);
    if (orderLine === undefined) unpriced.push(line);
    else prices.set(line.id, priceFromOrderLine(orderLine));
  }

  if (access.canReadItems && unpriced.length > 0) {
    const itemIds = [...new Set(unpriced.map((line) => line.item.id))];
    const items = await Promise.all(
      itemIds.map(async (id) => {
        try {
          return await fetchDocumentItem(queryClient, id);
        } catch {
          return null;
        }
      }),
    );
    const byId = new Map(items.flatMap((item) => (item === null ? [] : [[item.id, item]])));
    for (const line of unpriced) {
      const item = byId.get(line.item.id);
      if (item !== undefined) prices.set(line.id, priceFromItem(item));
    }
  }

  return { receipt, lines: linesFromReceipt(receipt, prices) };
}
