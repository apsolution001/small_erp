/**
 * What a delivery challan does to its sales order (the sales twin of purchase
 * `order/order-receiving.ts`). Lives here, not in `sales-order/`, because two features use it: the
 * challan service calls it inside its save / post / cancel transaction, and the sales order
 * service reads `DELIVERABLE_STATUSES` / `deliveredStatusOf` for its pending lines and cancel rule.
 *
 * - POST adds the challan's quantities to the SO lines' `delivered_qty`, never beyond a line's
 *   pending qty (qty − delivered);
 * - CANCEL takes them off again;
 * - the SO status follows: nothing delivered → CONFIRMED, some → PARTLY_DELIVERED,
 *   all → DELIVERED.
 *
 * Over-delivery is checked under locks: the SO header row first (`FOR UPDATE OF sales_orders`),
 * then its lines (`FOR UPDATE`, id order). Two challans posting against one SO at the same moment
 * therefore queue on the SO row, and the second sees the first one's delivered quantities. The SO's
 * own edit and cancel take the same header lock, so they can never slip between a challan's check
 * and write. A challan DRAFT save takes that lock too: a draft holds its quantity
 * (`draftQtyByOrderLine`), so two drafts saved at once can't both take the same goods.
 * `sales_order_lines_delivered_ck` is the database's second safety net.
 *
 * Every query filters by `t.companyId` (RLS is the second net).
 */
import { and, asc, eq, ne, sql } from 'drizzle-orm';
import {
  deliveryChallanLines,
  deliveryChallans,
  salesOrderLines,
  salesOrders,
} from '../../../db/schema/index.js';
import { AppError } from '../../../core/http/app-error.js';
import {
  milliToDisplay,
  milliToNumeric,
  numericToMilli,
  quantityToMilli,
} from '../../../core/stock/quantity.js';
import type { TenantTx } from '../../../core/tenant/with-tenant.js';

/** SO statuses a delivery challan may deliver against. */
export const DELIVERABLE_STATUSES: ReadonlySet<string> = new Set(['CONFIRMED', 'PARTLY_DELIVERED']);

export type DeliveredStatus = 'CONFIRMED' | 'PARTLY_DELIVERED' | 'DELIVERED';

/** The SO status that matches its lines' delivered quantities. */
export function deliveredStatusOf(
  lines: readonly { qty: string; deliveredQty: string }[],
): DeliveredStatus {
  let anyDelivered = false;
  let allDelivered = true;
  for (const line of lines) {
    const delivered = numericToMilli(line.deliveredQty);
    if (delivered > 0n) anyDelivered = true;
    if (delivered < numericToMilli(line.qty)) allDelivered = false;
  }
  if (lines.length > 0 && allDelivered) return 'DELIVERED';
  return anyDelivered ? 'PARTLY_DELIVERED' : 'CONFIRMED';
}

// ---------- reads (a draft save locks the header; post / cancel lock it and the lines) ----------

/** The SO header fields a challan needs. */
export interface SalesOrderForDelivery {
  id: string;
  /** Null while DRAFT. */
  number: string | null;
  status: string;
  customerId: string;
}

/** One SO line as a challan sees it. */
export interface SalesOrderDeliveryLine {
  id: string;
  itemId: string;
  qty: string;
  deliveredQty: string;
}

/**
 * The SO of the company, or null, locked until the transaction ends: every challan save, post and
 * cancel on one SO waits for the one before it, and so does an edit of the SO.
 */
export async function findSalesOrderForDelivery(
  t: TenantTx,
  id: string,
): Promise<SalesOrderForDelivery | null> {
  const [row] = await t.tx
    .select({
      id: salesOrders.id,
      number: salesOrders.number,
      status: salesOrders.status,
      customerId: salesOrders.customerId,
    })
    .from(salesOrders)
    .where(and(eq(salesOrders.companyId, t.companyId), eq(salesOrders.id, id)))
    .for('update');
  return row ?? null;
}

/**
 * Every line of the SO with its quantities, in id order. `lock` takes `FOR UPDATE` on them; the
 * caller locked the SO header first, so the lock order is always header → lines.
 */
export function findSalesOrderDeliveryLines(
  t: TenantTx,
  salesOrderId: string,
  options: { lock?: boolean } = {},
): Promise<SalesOrderDeliveryLine[]> {
  const query = t.tx
    .select({
      id: salesOrderLines.id,
      itemId: salesOrderLines.itemId,
      qty: salesOrderLines.qty,
      deliveredQty: salesOrderLines.deliveredQty,
    })
    .from(salesOrderLines)
    .where(
      and(eq(salesOrderLines.companyId, t.companyId), eq(salesOrderLines.documentId, salesOrderId)),
    )
    .orderBy(asc(salesOrderLines.id));
  return options.lock === true ? query.for('update') : query;
}

/** Pending qty of an SO line (qty − delivered), as `numeric` text. */
export function pendingQtyOf(line: { qty: string; deliveredQty: string }): string {
  return milliToNumeric(numericToMilli(line.qty) - numericToMilli(line.deliveredQty));
}

/**
 * Quantity (milli) held by DRAFT challans per SO line. `exceptChallanId`: the draft being edited,
 * whose own saved quantities are about to be replaced.
 */
export async function draftQtyByOrderLine(
  t: TenantTx,
  salesOrderId: string,
  exceptChallanId: string | null,
): Promise<Map<string, bigint>> {
  const rows = await t.tx
    .select({
      lineId: salesOrderLines.id,
      qty: sql<string>`sum(${deliveryChallanLines.qty})::text`,
    })
    .from(deliveryChallanLines)
    .innerJoin(deliveryChallans, eq(deliveryChallans.id, deliveryChallanLines.documentId))
    .innerJoin(salesOrderLines, eq(salesOrderLines.id, deliveryChallanLines.salesOrderLineId))
    .where(
      and(
        eq(deliveryChallanLines.companyId, t.companyId),
        eq(deliveryChallans.companyId, t.companyId),
        eq(deliveryChallans.salesOrderId, salesOrderId),
        eq(deliveryChallans.status, 'DRAFT'),
        exceptChallanId === null ? undefined : ne(deliveryChallans.id, exceptChallanId),
      ),
    )
    .groupBy(salesOrderLines.id);
  return new Map(rows.map((row) => [row.lineId, numericToMilli(row.qty)]));
}

/** What a challan may still take of an SO line (milli): ordered − delivered − on drafts, never < 0. */
export function freeToDeliver(
  line: { id: string; qty: string; deliveredQty: string },
  onDrafts: ReadonlyMap<string, bigint>,
): bigint {
  const free =
    numericToMilli(line.qty) - numericToMilli(line.deliveredQty) - (onDrafts.get(line.id) ?? 0n);
  return free > 0n ? free : 0n;
}

// ---------- writes (locked rows only) ----------

async function setDeliveredQty(
  t: TenantTx,
  updates: readonly { lineId: string; deliveredQty: string }[],
): Promise<void> {
  if (updates.length === 0) return;
  const values = sql.join(
    updates.map((u) => sql`(${u.lineId}::uuid, ${u.deliveredQty}::numeric)`),
    sql`, `,
  );
  await t.tx.execute(sql`
    update ${salesOrderLines} as l
       set delivered_qty = v.delivered_qty
      from (values ${values}) as v(id, delivered_qty)
     where l.company_id = ${t.companyId}
       and l.id = v.id`);
}

async function setSalesOrderStatus(
  t: TenantTx,
  id: string,
  status: string,
  userId: string,
): Promise<void> {
  await t.tx
    .update(salesOrders)
    .set({ status, updatedBy: userId })
    .where(and(eq(salesOrders.companyId, t.companyId), eq(salesOrders.id, id)));
}

// ---------- deliver / undeliver ----------

/** One challan line as the SO sees it. */
export interface ChallanDeliveryLine {
  /** Request path of the challan line (`lines.2`), named in error details. */
  path: string;
  salesOrderLineId: string;
  itemId: string;
  itemCode: string;
  itemName: string;
  uomCode: string;
  qty: string;
}

export interface SalesOrderStatusChange {
  id: string;
  number: string | null;
  from: string;
  to: DeliveredStatus;
}

function soName(so: SalesOrderForDelivery): string {
  return so.number ?? 'the sales order';
}

async function lockedOrder(t: TenantTx, salesOrderId: string): Promise<SalesOrderForDelivery> {
  const so = await findSalesOrderForDelivery(t, salesOrderId);
  // The challan's foreign key + same-company save checks make this a data-integrity fault.
  if (!so) throw new Error(`Sales order ${salesOrderId} of a delivery challan is missing`);
  return so;
}

/** Sums the challan's quantities per SO line (several challan lines may deliver one SO line). */
function milliByOrderLine(lines: readonly ChallanDeliveryLine[]): Map<string, bigint> {
  const sums = new Map<string, bigint>();
  for (const line of lines) {
    sums.set(
      line.salesOrderLineId,
      (sums.get(line.salesOrderLineId) ?? 0n) + quantityToMilli(line.qty),
    );
  }
  return sums;
}

function lineIntegrity(
  so: SalesOrderForDelivery,
  locked: Map<string, SalesOrderDeliveryLine>,
  lines: readonly ChallanDeliveryLine[],
): void {
  for (const line of lines) {
    const soLine = locked.get(line.salesOrderLineId);
    if (soLine?.itemId !== line.itemId) {
      throw new AppError(
        'not_allowed',
        `A line of this delivery challan no longer matches ${soName(so)}. Edit the draft and choose the order lines again.`,
        { paths: [line.path] },
      );
    }
  }
}

async function applyStatus(
  t: TenantTx,
  so: SalesOrderForDelivery,
  lines: readonly SalesOrderDeliveryLine[],
  userId: string,
): Promise<SalesOrderStatusChange> {
  const to = deliveredStatusOf(lines);
  if (to !== so.status) await setSalesOrderStatus(t, so.id, to, userId);
  return { id: so.id, number: so.number, from: so.status, to };
}

function overDelivery(
  so: SalesOrderForDelivery,
  byId: Map<string, SalesOrderDeliveryLine>,
  requested: Map<string, bigint>,
  lines: readonly ChallanDeliveryLine[],
): void {
  const over: Record<string, string>[] = [];
  const messages: string[] = [];
  for (const [lineId, milli] of requested) {
    const soLine = byId.get(lineId);
    const first = lines.find((line) => line.salesOrderLineId === lineId);
    if (!soLine || !first) continue; // lineIntegrity already refused unknown lines
    const pending = numericToMilli(soLine.qty) - numericToMilli(soLine.deliveredQty);
    if (milli <= pending) continue;
    messages.push(
      `Only ${milliToDisplay(pending)} ${first.uomCode} of ${first.itemName} is still pending on ${soName(so)}.`,
    );
    for (const line of lines.filter((l) => l.salesOrderLineId === lineId)) {
      over.push({
        path: `${line.path}.qty`,
        itemCode: line.itemCode,
        pendingQty: milliToNumeric(pending),
        requestedQty: milliToNumeric(milli),
      });
    }
  }
  if (over.length > 0) {
    throw new AppError(
      'not_allowed',
      `${messages.join(' ')} Lower the quantity on this delivery challan.`,
      { lines: over },
    );
  }
}

/**
 * Challan post: checks the SO (same customer, CONFIRMED or PARTLY_DELIVERED) and every line's
 * pending qty under lock, then adds the quantities and moves the SO status.
 *
 * @throws AppError `not_allowed` (409) when the SO can't be delivered against or a line would be
 *   over-delivered (`details.lines`: path, item, pending and requested qty).
 */
export async function deliverOnSalesOrder(
  t: TenantTx,
  input: {
    salesOrderId: string;
    customerId: string;
    lines: readonly ChallanDeliveryLine[];
    userId: string;
  },
): Promise<SalesOrderStatusChange> {
  const so = await lockedOrder(t, input.salesOrderId);
  if (so.customerId !== input.customerId) {
    throw new AppError(
      'not_allowed',
      `${soName(so)} is for another customer. Edit the draft and choose this customer's order.`,
    );
  }
  if (!DELIVERABLE_STATUSES.has(so.status)) {
    throw new AppError(
      'not_allowed',
      `${soName(so)} is ${so.status === 'DELIVERED' ? 'fully delivered' : 'not open for delivery'}, so nothing more can be delivered against it.`,
    );
  }
  const lockedLines = await findSalesOrderDeliveryLines(t, so.id, { lock: true });
  const byId = new Map(lockedLines.map((line) => [line.id, line]));
  lineIntegrity(so, byId, input.lines);

  const requested = milliByOrderLine(input.lines);
  overDelivery(so, byId, requested, input.lines);

  const updated = lockedLines.map((line) => {
    const add = requested.get(line.id) ?? 0n;
    return { ...line, deliveredQty: milliToNumeric(numericToMilli(line.deliveredQty) + add) };
  });
  await setDeliveredQty(
    t,
    updated
      .filter((line) => requested.has(line.id))
      .map((line) => ({ lineId: line.id, deliveredQty: line.deliveredQty })),
  );
  return applyStatus(t, so, updated, input.userId);
}

/**
 * Challan cancel: takes the challan's quantities off the SO lines and moves the SO status back.
 * Never refused for business reasons (a posted challan always delivered on a delivered SO).
 */
export async function undeliverOnSalesOrder(
  t: TenantTx,
  input: { salesOrderId: string; lines: readonly ChallanDeliveryLine[]; userId: string },
): Promise<SalesOrderStatusChange> {
  const so = await lockedOrder(t, input.salesOrderId);
  if (so.status !== 'PARTLY_DELIVERED' && so.status !== 'DELIVERED') {
    throw new Error(`Sales order ${so.id} is ${so.status} but a posted challan delivered on it`);
  }
  const lockedLines = await findSalesOrderDeliveryLines(t, so.id, { lock: true });
  const byId = new Map(lockedLines.map((line) => [line.id, line]));
  lineIntegrity(so, byId, input.lines);

  const removed = milliByOrderLine(input.lines);
  const updated = lockedLines.map((line) => {
    const take = removed.get(line.id) ?? 0n;
    const next = numericToMilli(line.deliveredQty) - take;
    if (next < 0n) {
      throw new Error(`Delivered qty of sales order line ${line.id} would go below zero`);
    }
    return { ...line, deliveredQty: milliToNumeric(next) };
  });
  await setDeliveredQty(
    t,
    updated
      .filter((line) => removed.has(line.id))
      .map((line) => ({ lineId: line.id, deliveredQty: line.deliveredQty })),
  );
  return applyStatus(t, so, updated, input.userId);
}
