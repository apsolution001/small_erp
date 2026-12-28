/**
 * What the invoice form reads to pick challans and prefill lines (read-only, one tenant
 * transaction each, no audit row: nothing changes):
 *
 * - challan options: the customer's POSTED challans with something left to invoice;
 * - billable lines of one POSTED challan: delivered, invoiced on posted invoices, left to invoice
 *   (delivered − returned on posted returns − invoiced, never below 0), and the price to suggest:
 *   the sales order line's rate, discount and GST when the challan line was delivered against one,
 *   else the item's sale price and GST rate with no discount. Quantities are in the main unit;
 *   `rate` is per the unit of the challan line, `sourceRate` the untouched price per its own unit.
 *
 * A challan of another company is "not found" (404); a draft or cancelled challan is refused
 * (409), as it cannot be invoiced.
 */
import {
  convertRate,
  OPTIONS_LIMIT,
  type OptionsResponse,
  type SalesInvoiceBillable,
  type SalesInvoiceBillableLine,
} from '@erp/shared';
import { AppError } from '../../../core/http/app-error.js';
import { milliToNumeric, numericToMilli } from '../../../core/stock/quantity.js';
import type { ServiceContext } from '../../../core/tenant/request-scope.js';
import { withTenant } from '../../../core/tenant/with-tenant.js';
import { lineUnitRef, MAIN_UNIT_FACTOR } from '../../documents/line-units.js';
import {
  billableChallanOptions,
  findBillableChallan,
  findBillableChallanLines,
  type BillableChallanLine,
} from './sales-invoice-billable.repo.js';

const NOT_FOUND = 'This delivery challan was not found. It may have been deleted.';

export async function listBillableChallanOptions(
  ctx: ServiceContext,
  query: { customerId: string; q?: string | undefined },
): Promise<OptionsResponse> {
  const rows = await withTenant(ctx.db, ctx.scope.companyId, (t) =>
    billableChallanOptions(t, query.customerId, query.q, OPTIONS_LIMIT + 1),
  );
  return {
    items: rows.slice(0, OPTIONS_LIMIT).map((row) => ({
      id: row.id,
      code: row.number,
      name: `${row.warehouseName}, ${row.documentDate}`,
      isActive: true,
    })),
    truncated: rows.length > OPTIONS_LIMIT,
  };
}

function toBillableLine(line: BillableChallanLine): SalesInvoiceBillableLine {
  const left =
    numericToMilli(line.qty) - numericToMilli(line.returnedQty) - numericToMilli(line.invoicedQty);
  const fromOrder = line.orderRate !== null;
  const sourceRate = line.orderRate ?? line.itemSalePrice;
  const sourceUomFactor = line.orderUomFactor ?? MAIN_UNIT_FACTOR;
  return {
    deliveryChallanLineId: line.id,
    item: {
      id: line.itemId,
      code: line.itemCode,
      name: line.itemName,
      uomCode: line.uomCode,
      uomDecimals: line.uomDecimals,
    },
    ...lineUnitRef(line),
    deliveredQty: line.qty,
    invoicedQty: milliToNumeric(numericToMilli(line.invoicedQty)),
    billableQty: milliToNumeric(left > 0n ? left : 0n),
    rate: convertRate(sourceRate, sourceUomFactor, line.uomFactor),
    sourceRate,
    sourceUomFactor,
    discountPct: fromOrder ? (line.orderDiscountPct ?? '0.00') : '0.00',
    gstRate: Number(fromOrder ? line.orderGstRate : line.itemGstRate),
  };
}

export function getBillableChallan(
  ctx: ServiceContext,
  deliveryChallanId: string,
): Promise<SalesInvoiceBillable> {
  return withTenant(ctx.db, ctx.scope.companyId, async (t) => {
    const challan = await findBillableChallan(t, deliveryChallanId);
    if (!challan) throw new AppError('not_found', NOT_FOUND);
    if (challan.status !== 'POSTED' || challan.number === null) {
      throw new AppError(
        'not_allowed',
        challan.status === 'CANCELLED'
          ? `Delivery challan ${challan.number ?? ''} is cancelled, so it can't be invoiced.`
          : 'This delivery challan is still a draft. Post it before invoicing it.',
      );
    }
    const lines = await findBillableChallanLines(t, deliveryChallanId);
    return {
      deliveryChallan: {
        id: challan.id,
        number: challan.number,
        documentDate: challan.documentDate,
        customer: {
          id: challan.customerId,
          code: challan.customerCode,
          name: challan.customerName,
          stateCode: challan.customerStateCode,
        },
        salesOrder:
          challan.salesOrderId === null
            ? null
            : { id: challan.salesOrderId, number: challan.salesOrderNumber ?? '' },
      },
      lines: lines.map(toBillableLine),
    };
  });
}
