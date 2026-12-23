/**
 * The sales order rules of a delivery challan DRAFT save (contract `sales/delivery-challan.ts`).
 * They return field issues so the service reports every bad field in ONE `validation_failed`.
 *
 * A draft holds its quantity: the next challan can only take what is left (owner rule 2026-12-23).
 * The SO is locked until the save ends, so it can't be edited or cancelled between these checks and
 * the draft's own write, and two drafts saved at once can't take the same goods. Posting checks
 * ordered − delivered again (`sales-common/sales-order-delivery.ts` → `deliverOnSalesOrder`).
 *
 * - without an SO: no line may name an SO line;
 * - with an SO: a confirmed SO of this company (a draft SO has no number and is "not found"), of
 *   the same customer, CONFIRMED or PARTLY_DELIVERED; every line on a line of THAT SO with the
 *   same item; per SO line, the sum of the challan's lines ≤ qty − delivered − other drafts.
 */
import { SALES_ORDER_STATUSES, salesOrderStatusSchema } from '@erp/shared';
import type { FieldIssue } from '../../../core/http/app-error.js';
import { milliToDisplay, quantityToMilli } from '../../../core/stock/quantity.js';
import type { TenantTx } from '../../../core/tenant/with-tenant.js';
import { loadDocumentItems, type DocumentItem } from '../../documents/document-lines.js';
import {
  DELIVERABLE_STATUSES,
  draftQtyByOrderLine,
  findSalesOrderDeliveryLines,
  findSalesOrderForDelivery,
  freeToDeliver,
  type SalesOrderDeliveryLine,
} from '../sales-common/sales-order-delivery.js';
import type { DeliveryChallanLineValues } from './delivery-challan.repo.js';

function soStatusLabel(status: string): string {
  const parsed = salesOrderStatusSchema.safeParse(status);
  return (parsed.success ? SALES_ORDER_STATUSES[parsed.data] : status).toLowerCase();
}

/** Lines naming an SO line while the challan has no SO. */
function unlinkedIssues(lines: readonly DeliveryChallanLineValues[]): FieldIssue[] {
  const issues: FieldIssue[] = [];
  lines.forEach((line, index) => {
    if (line.salesOrderLineId !== null) {
      issues.push({
        path: `lines.${String(index)}.salesOrderLineId`,
        code: 'sales_order_required',
        message: 'Choose the sales order first, or clear the order line.',
      });
    }
  });
  return issues;
}

interface LineCheckContext {
  soNumber: string;
  soLines: ReadonlyMap<string, SalesOrderDeliveryLine>;
  soItems: ReadonlyMap<string, DocumentItem>;
  /** Quantity (milli) other draft challans hold, per SO line. */
  onDrafts: ReadonlyMap<string, bigint>;
}

/** Each line on a line of this SO with the same item; sums the requested qty per SO line. */
function lineLinkIssues(
  ctx: LineCheckContext,
  lines: readonly DeliveryChallanLineValues[],
  requested: Map<string, bigint>,
): FieldIssue[] {
  const issues: FieldIssue[] = [];
  lines.forEach((line, index) => {
    const path = `lines.${String(index)}`;
    const soLine =
      line.salesOrderLineId === null ? undefined : ctx.soLines.get(line.salesOrderLineId);
    if (line.salesOrderLineId === null) {
      issues.push({
        path: `${path}.salesOrderLineId`,
        code: 'required',
        message: `Choose the line of sales order ${ctx.soNumber} this item is delivered against.`,
      });
    } else if (!soLine) {
      issues.push({
        path: `${path}.salesOrderLineId`,
        code: 'reference_not_found',
        message: `This line is not on sales order ${ctx.soNumber}. Choose one of its lines.`,
      });
    } else if (soLine.itemId !== line.itemId) {
      const code = ctx.soItems.get(soLine.itemId)?.code ?? 'another item';
      issues.push({
        path: `${path}.itemId`,
        code: 'item_mismatch',
        message: `The sales order line is for ${code}. Use the same item.`,
      });
    } else {
      requested.set(soLine.id, (requested.get(soLine.id) ?? 0n) + quantityToMilli(line.qty));
    }
  });
  return issues;
}

/** Per SO line: the challan's total ≤ what is left. Named on every challan line of that SO line. */
function pendingIssues(
  ctx: LineCheckContext,
  lines: readonly DeliveryChallanLineValues[],
  requested: ReadonlyMap<string, bigint>,
): FieldIssue[] {
  const issues: FieldIssue[] = [];
  lines.forEach((line, index) => {
    const soLine =
      line.salesOrderLineId === null ? undefined : ctx.soLines.get(line.salesOrderLineId);
    if (soLine?.itemId !== line.itemId) return;
    const free = freeToDeliver(soLine, ctx.onDrafts);
    if ((requested.get(soLine.id) ?? 0n) > free) {
      const uom = ctx.soItems.get(soLine.itemId)?.uomCode;
      const amount = (milli: bigint) =>
        uom === undefined ? milliToDisplay(milli) : `${milliToDisplay(milli)} ${uom}`;
      const held = ctx.onDrafts.get(soLine.id) ?? 0n;
      issues.push({
        path: `lines.${String(index)}.qty`,
        code: 'over_delivery',
        message:
          held === 0n
            ? `Only ${amount(free)} is still pending on sales order ${ctx.soNumber}.`
            : `Only ${amount(free)} is left on sales order ${ctx.soNumber}: ${amount(held)} is already on other draft delivery challans.`,
      });
    }
  });
  return issues;
}

/** Every sales order issue of a draft save (see the module comment); `challanId` null = new. */
export async function salesOrderIssues(
  t: TenantTx,
  input: { customerId: string; salesOrderId: string | null },
  lines: readonly DeliveryChallanLineValues[],
  challanId: string | null,
): Promise<FieldIssue[]> {
  if (input.salesOrderId === null) return unlinkedIssues(lines);

  const so = await findSalesOrderForDelivery(t, input.salesOrderId);
  if (so?.number == null) {
    // A draft SO is not a document yet: it can't be delivered against ("not found" here).
    return [
      {
        path: 'salesOrderId',
        code: 'reference_not_found',
        message: 'Sales order not found. Choose one from the list.',
      },
    ];
  }
  const headerIssues: FieldIssue[] = [];
  if (so.customerId !== input.customerId) {
    headerIssues.push({
      path: 'salesOrderId',
      code: 'customer_mismatch',
      message: `Sales order ${so.number} is for another customer. Choose an order of this customer.`,
    });
  }
  if (!DELIVERABLE_STATUSES.has(so.status)) {
    headerIssues.push({
      path: 'salesOrderId',
      code: 'not_deliverable',
      message: `Sales order ${so.number} is ${soStatusLabel(so.status)}. Only confirmed or partly delivered orders can be delivered.`,
    });
  }
  if (headerIssues.length > 0) return headerIssues;

  const soLines = await findSalesOrderDeliveryLines(t, so.id);
  const ctx: LineCheckContext = {
    soNumber: so.number,
    soLines: new Map(soLines.map((line) => [line.id, line])),
    soItems: await loadDocumentItems(
      t,
      soLines.map((line) => line.itemId),
    ),
    onDrafts: await draftQtyByOrderLine(t, so.id, challanId),
  };
  const requested = new Map<string, bigint>();
  const issues = lineLinkIssues(ctx, lines, requested);
  issues.push(...pendingIssues(ctx, lines, requested));
  return issues;
}
