/**
 * Sales invoice business rules (contract `sales/sales-invoice.ts`, owner decisions 2026-12-11):
 *
 * - customer, payment term and items follow the active-reference rule (a newly picked one must be
 *   active and of this company; the one already saved on the draft stays allowed);
 * - sales order (optional): of this company, same customer, confirmed (not a draft, not cancelled);
 *   locked `FOR SHARE`, so it can't be edited or cancelled while the invoice is being saved;
 * - challans (1 to 50, required: no invoice without a challan): of this company, same customer,
 *   POSTED; the same challan listed twice counts once. They are locked `FOR SHARE` before anything
 *   is written, so a challan cannot be cancelled while an invoice is being saved or posted
 *   (`sales-common/delivery-challan-reference.ts`);
 * - every line bills a challan line of one of the invoice's challans, for the same item; per
 *   challan line the invoice's total may not exceed delivered − returned (POSTED sales
 *   returns) − invoiced on other POSTED invoices. Checked on every save, and again at post time with
 *   the challan lines locked `FOR UPDATE`. A return posted after the invoice leaves it as it is;
 * - a line is entered in the item's main or second unit (`documents/line-units.ts`); the rate is per
 *   that unit, the billable-qty limit counts the main-unit quantity;
 * - due date: as entered, else invoice date + payment term days, else none;
 * - every amount is computed here (`priceLines`), by the company's state and the customer's
 *   BILLING state. The browser's amounts are never read.
 */
import { taxModeFor, type salesInvoiceInputSchema } from '@erp/shared';
import type { z } from 'zod';
import type { FieldIssue } from '../../../core/http/app-error.js';
import { milliToDisplay, numericToMilli } from '../../../core/stock/quantity.js';
import type { TenantTx } from '../../../core/tenant/with-tenant.js';
import { deliveryChallanLines } from '../../../db/schema/index.js';
import {
  documentLineIssues,
  MONEY_SCALE,
  normalisePricedLine,
  priceLines,
  referenceIssues,
  throwIssues,
  unitOf,
  type DocumentItem,
} from '../../documents/document-lines.js';
import type { SavedUnitLine } from '../../documents/line-units.js';
import { loadSourceUnits } from '../../documents/line-units.repo.js';
import {
  companyStateCode,
  customerCheck,
  findCustomerParty,
} from '../../documents/document-parties.js';
import { toScale } from '../../masters/item/item.service.js';
import {
  lockDeliveryChallansForReference,
  type DeliveryChallanReference,
} from '../sales-common/delivery-challan-reference.js';
import {
  findChallanLineRefs,
  findPaymentTermRef,
  invoicedQtyByChallanLine,
  lockSalesOrderRef,
  type SalesOrderRef,
} from './sales-invoice-references.repo.js';
import type { InvoiceHeaderValues, InvoiceLineValues } from './sales-invoice.repo.js';

/** A parsed (validated) invoice body. */
export type InvoiceData = z.output<typeof salesInvoiceInputSchema>;

export interface PreparedInvoice {
  header: InvoiceHeaderValues;
  lines: InvoiceLineValues[];
  /** Distinct, in the order entered. */
  deliveryChallanIds: string[];
}

/** What the draft being edited already holds (allowed even if inactive since). */
export interface SavedReferences {
  customerId: string;
  paymentTermId: string | null;
  lines: readonly SavedUnitLine[];
}

/** A line as the billable-qty check sees it (request input or a stored draft line). */
export interface BillableLine {
  /** Request path of the line (`lines.2`). */
  path: string;
  itemId: string;
  /** In the main unit (`numeric` text). */
  qty: string;
  deliveryChallanLineId: string;
}

/** Item code and unit, for the "only … left to invoice" message. */
type ItemLabel = Pick<DocumentItem, 'code' | 'uomCode'>;

/** Largest amount a `numeric(15,2)` column holds, in paise. */
const MAX_AMOUNT_PAISE = 999_999_999_999_999n;
/** SO statuses an invoice may refer to: confirmed, whatever its delivery progress. */
const INVOICEABLE_ORDER_STATUSES: ReadonlySet<string> = new Set([
  'CONFIRMED',
  'PARTLY_DELIVERED',
  'DELIVERED',
]);

function paiseOf(amount: string): bigint {
  return BigInt(toScale(amount, MONEY_SCALE).replace('.', ''));
}

/** `YYYY-MM-DD` + `days` (calendar days, no time zone involved). */
export function addDays(isoDate: string, days: number): string {
  const date = new Date(`${isoDate}T00:00:00.000Z`);
  date.setUTCDate(date.getUTCDate() + days);
  return date.toISOString().slice(0, 10);
}

function challanLabel(challan: DeliveryChallanReference | undefined): string {
  return challan?.number ?? 'the delivery challan';
}

// ---------------------------------------------------------------------------------------------
// Challan links and the billable-qty limit (shared by save and post)

/**
 * Issues of the invoice's challan list; `refs` are the challans found (locked `FOR SHARE`). With
 * the invoice's sales order set, a challan must be of that order or of none.
 */
export function challanIssues(
  ids: readonly string[],
  refs: ReadonlyMap<string, DeliveryChallanReference>,
  customerId: string,
  salesOrderId: string | null,
): FieldIssue[] {
  const issues: FieldIssue[] = [];
  ids.forEach((id, index) => {
    const path = `deliveryChallanIds.${String(index)}`;
    const challan = refs.get(id);
    if (!challan) {
      issues.push({
        path,
        code: 'reference_not_found',
        message: 'Delivery challan not found. Choose one from the list.',
      });
    } else if (challan.customerId !== customerId) {
      issues.push({
        path,
        code: 'customer_mismatch',
        message: `Delivery challan ${challanLabel(challan)} is for another customer. Choose a challan of this customer.`,
      });
    } else if (challan.status === 'CANCELLED') {
      issues.push({
        path,
        code: 'reference_cancelled',
        message: `Delivery challan ${challanLabel(challan)} is cancelled. Remove it from the invoice.`,
      });
    } else if (challan.status !== 'POSTED') {
      issues.push({
        path,
        code: 'not_posted',
        message: 'This delivery challan is still a draft. Post it before invoicing it.',
      });
    } else if (
      salesOrderId !== null &&
      challan.salesOrderId !== null &&
      challan.salesOrderId !== salesOrderId
    ) {
      issues.push({
        path,
        code: 'order_mismatch',
        message: `Delivery challan ${challanLabel(challan)} is for another sales order. Remove it, or change the invoice's sales order.`,
      });
    }
  });
  return issues;
}

/**
 * Each line's challan line must belong to one of the invoice's challans and carry the same item;
 * per challan line the invoice's total may not exceed delivered − returned − invoiced on other
 * posted invoices. With `lock`, the challan lines are locked `FOR UPDATE` (id order) first (post
 * time).
 */
export async function billableQtyIssues(
  t: TenantTx,
  lines: readonly BillableLine[],
  challans: ReadonlyMap<string, DeliveryChallanReference>,
  items: ReadonlyMap<string, ItemLabel>,
  options: { exceptInvoiceId: string | null; lock: boolean },
): Promise<FieldIssue[]> {
  if (lines.length === 0) return [];
  const lineIds = [...new Set(lines.map((line) => line.deliveryChallanLineId))];
  const challanLines = await findChallanLineRefs(t, lineIds, [...challans.keys()], {
    lock: options.lock,
  });
  const invoiced = await invoicedQtyByChallanLine(t, lineIds, options.exceptInvoiceId);

  const issues: FieldIssue[] = [];
  const wanted = new Map<string, { milli: bigint; paths: string[] }>();
  for (const line of lines) {
    const challanLine = challanLines.get(line.deliveryChallanLineId);
    const path = `${line.path}.deliveryChallanLineId`;
    if (!challanLine) {
      issues.push({
        path,
        code: 'reference_not_found',
        message:
          'This challan line is not on the delivery challans of this invoice. Add its challan or remove the line.',
      });
      continue;
    }
    if (challanLine.itemId !== line.itemId) {
      issues.push({
        path,
        code: 'item_mismatch',
        message: 'This challan line is for a different item. Take the line from the challan again.',
      });
      continue;
    }
    const entry = wanted.get(challanLine.id) ?? { milli: 0n, paths: [] };
    entry.milli += numericToMilli(toScale(line.qty, 3));
    entry.paths.push(`${line.path}.qty`);
    wanted.set(challanLine.id, entry);
  }

  for (const [lineId, entry] of wanted) {
    const challanLine = challanLines.get(lineId);
    if (!challanLine) continue;
    const left =
      numericToMilli(challanLine.qty) -
      numericToMilli(challanLine.returnedQty) -
      numericToMilli(invoiced.get(lineId) ?? '0');
    if (entry.milli <= left) continue;
    const item = items.get(challanLine.itemId);
    const available = milliToDisplay(left > 0n ? left : 0n);
    const quantity = item ? `${available} ${item.uomCode} of ${item.code}` : available;
    const message = `Only ${quantity} on ${challanLabel(challans.get(challanLine.deliveryChallanId))} is left to invoice.`;
    for (const path of entry.paths) {
      issues.push({ path, code: 'exceeds_billable', message });
    }
  }
  return issues;
}

/** The optional sales order: of the customer and confirmed. */
function salesOrderIssue(order: SalesOrderRef | null, customerId: string): FieldIssue | null {
  const path = 'salesOrderId';
  if (!order) {
    return {
      path,
      code: 'reference_not_found',
      message: 'Sales order not found. Choose one from the list.',
    };
  }
  if (order.customerId !== customerId) {
    return {
      path,
      code: 'customer_mismatch',
      message: `Sales order ${order.number ?? ''} is for another customer. Choose an order of this customer.`,
    };
  }
  if (order.status === 'CANCELLED') {
    return {
      path,
      code: 'reference_cancelled',
      message: `Sales order ${order.number ?? ''} is cancelled. Choose another order.`,
    };
  }
  if (!INVOICEABLE_ORDER_STATUSES.has(order.status)) {
    return {
      path,
      code: 'not_posted',
      message: 'This sales order is still a draft. Choose a confirmed order.',
    };
  }
  return null;
}

async function salesOrderIssues(
  t: TenantTx,
  salesOrderId: string | null,
  customerId: string,
): Promise<FieldIssue[]> {
  if (salesOrderId === null) return [];
  const issue = salesOrderIssue(await lockSalesOrderRef(t, salesOrderId), customerId);
  return issue ? [issue] : [];
}

function amountIssues(lines: readonly InvoiceLineValues[], grandTotal: string): FieldIssue[] {
  const issues: FieldIssue[] = [];
  lines.forEach((line, index) => {
    if (paiseOf(line.lineTotal) > MAX_AMOUNT_PAISE) {
      issues.push({
        path: `lines.${String(index)}.rate`,
        code: 'amount_too_large',
        message: 'This line total is too large. Check the quantity and rate.',
      });
    }
  });
  if (issues.length === 0 && paiseOf(grandTotal) > MAX_AMOUNT_PAISE) {
    issues.push({
      path: 'lines',
      code: 'amount_too_large',
      message: 'The invoice total is too large. Split it into more invoices.',
    });
  }
  return issues;
}

// ---------------------------------------------------------------------------------------------
// Save (create / edit a draft)

/** Each line's quantities (a box on the challan line stays the same box here) and issues. */
async function checkLines(t: TenantTx, input: InvoiceData, saved: SavedReferences | null) {
  const sources = await loadSourceUnits(
    t,
    deliveryChallanLines,
    input.lines.map((line) => line.deliveryChallanLineId),
  );
  const lines = input.lines.map((line) => ({ ...line, sourceLineId: line.deliveryChallanLineId }));
  return documentLineIssues(t, lines, { saved: saved?.lines, sources });
}

/**
 * Validates a draft save against the database (challans locked `FOR SHARE`) and computes what to
 * store. Throws ONE `validation_failed` with every field issue found; references are checked
 * first, as they gate the quantity check.
 */
export async function prepareInvoice(
  t: TenantTx,
  input: InvoiceData,
  saved: SavedReferences | null,
  exceptInvoiceId: string | null,
): Promise<PreparedInvoice> {
  const deliveryChallanIds = [...new Set(input.deliveryChallanIds)];
  const challans = new Map(
    (await lockDeliveryChallansForReference(t, deliveryChallanIds)).map((row) => [row.id, row]),
  );
  const customer = await findCustomerParty(t, input.customerId);
  const term =
    input.paymentTermId === null ? null : await findPaymentTermRef(t, input.paymentTermId);
  const checked = await checkLines(t, input, saved);
  const lines = input.lines.map((line, i) => normalisePricedLine(line, unitOf(checked.units, i)));
  const issues = [
    ...(await referenceIssues([
      customerCheck(customer, input.customerId, saved?.customerId),
      {
        path: 'paymentTermId',
        label: 'Payment term',
        id: input.paymentTermId,
        savedId: saved?.paymentTermId,
        load: () => Promise.resolve(term && { isActive: term.isActive, display: term.name }),
      },
    ])),
    ...checked.issues,
  ];
  throwIssues(issues);
  if (!customer) throw new Error('Customer passed its reference check but was not loaded');

  const linkIssues = [
    ...(await salesOrderIssues(t, input.salesOrderId, customer.id)),
    ...challanIssues(input.deliveryChallanIds, challans, customer.id, input.salesOrderId),
  ];
  throwIssues(linkIssues);
  throwIssues(
    await billableQtyIssues(
      t,
      input.lines.map((line, index) => ({
        path: `lines.${String(index)}`,
        itemId: line.itemId,
        qty: unitOf(checked.units, index).qty,
        deliveryChallanLineId: line.deliveryChallanLineId,
      })),
      challans,
      checked.items,
      { exceptInvoiceId, lock: false },
    ),
  );

  const taxMode = taxModeFor(await companyStateCode(t), customer.stateCode);
  const priced = priceLines(lines, taxMode);
  const pricedLines = priced.lines.map((line, index): InvoiceLineValues => {
    const source = input.lines[index];
    if (!source) throw new Error('Priced lines out of step with the input lines');
    return { ...line, deliveryChallanLineId: source.deliveryChallanLineId };
  });
  throwIssues(amountIssues(pricedLines, priced.totals.grandTotal));

  return {
    header: {
      customerId: customer.id,
      salesOrderId: input.salesOrderId,
      documentDate: input.documentDate,
      dueDate: input.dueDate ?? (term ? addDays(input.documentDate, term.days) : null),
      paymentTermId: input.paymentTermId,
      notes: input.notes,
      taxMode,
      ...priced.totals,
    },
    lines: pricedLines,
    deliveryChallanIds,
  };
}

// ---------------------------------------------------------------------------------------------
// Post

/**
 * Re-checks a draft at post time, under locks: the challans (`FOR SHARE`, id order: still posted,
 * still this customer's), the sales order, and the billable-qty limit with the challan lines
 * locked `FOR UPDATE` in id order, so two invoices posting against one challan line queue and the
 * second one sees the first one's quantity.
 */
export async function assertInvoicePostable(
  t: TenantTx,
  invoice: { id: string; customerId: string; salesOrderId: string | null },
  lines: readonly (BillableLine & ItemLabel)[],
  deliveryChallanIds: readonly string[],
): Promise<void> {
  const challans = new Map(
    (await lockDeliveryChallansForReference(t, deliveryChallanIds)).map((row) => [row.id, row]),
  );
  const issues =
    deliveryChallanIds.length === 0
      ? [
          {
            path: 'deliveryChallanIds',
            code: 'required',
            message: 'Choose at least one delivery challan.',
          },
        ]
      : [
          ...(await salesOrderIssues(t, invoice.salesOrderId, invoice.customerId)),
          ...challanIssues(deliveryChallanIds, challans, invoice.customerId, invoice.salesOrderId),
        ];
  throwIssues(issues);
  const items = new Map(
    lines.map((line) => [line.itemId, { code: line.code, uomCode: line.uomCode }]),
  );
  throwIssues(
    await billableQtyIssues(t, lines, challans, items, {
      exceptInvoiceId: invoice.id,
      lock: true,
    }),
  );
}
