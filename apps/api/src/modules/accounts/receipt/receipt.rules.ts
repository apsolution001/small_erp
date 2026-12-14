/**
 * Receipt business rules (contract `accounts/receipt.ts`), mirroring `payment.rules.ts`:
 *
 * - the customer follows the active-reference rule (a newly picked one must be active and of this
 *   company; the one already saved on the draft stays allowed);
 * - each INVOICE line: a sales invoice of this company, of the same customer, POSTED, dated on or
 *   before the receipt, at most once per receipt, and not more than is left to receive on it;
 * - the OPENING line (at most one): the customer has an opening balance dated on or before the
 *   receipt, and the line is not more than is left of it (posted receipts settled the rest);
 * - the lines together may not exceed amount + TDS; what is left stays on account (≥ 0);
 * - every total is computed here.
 *
 * The same checks run on every draft save (no locks: early feedback) and again at post time under
 * locks — invoices `FOR UPDATE` in id order, the customer row `FOR UPDATE` when the opening
 * balance is settled — so two receipts posted at the same moment can never over-settle an invoice.
 */
import { paiseToMoney, toPaise, type receiptInputSchema } from '@erp/shared';
import type { z } from 'zod';
import { fieldErrors, type FieldIssue } from '../../../core/http/app-error.js';
import { assertActiveReferences } from '../../../core/masters/active-reference.js';
import type { TenantTx } from '../../../core/tenant/with-tenant.js';
import { formatDisplayDate } from '../accounts-dates.js';
import { customerOpeningSettlement } from './receipt-guards.js';
import type { ReceiptAllocationValues, ReceiptHeaderValues } from './receipt.repo.js';
import {
  findInvoiceRefs,
  findReceiptCustomer,
  type InvoiceRef,
  type ReceiptCustomerRef,
} from './receipt-targets.repo.js';

/** A parsed (validated) receipt body. */
export type ReceiptData = z.output<typeof receiptInputSchema>;

export interface PreparedReceipt {
  header: ReceiptHeaderValues;
  allocations: ReceiptAllocationValues[];
}

/** Largest amount a `numeric(15,2)` column holds, in paise. */
const MAX_AMOUNT_PAISE = 999_999_999_999_999n;

const money = (paise: bigint) => paiseToMoney(paise);

function invoiceLabel(invoice: InvoiceRef): string {
  return invoice.number ?? 'this invoice';
}

/** Issues of one INVOICE line (`left` = what is still unpaid on it, before this receipt). */
function invoiceLineIssues(
  path: string,
  invoice: InvoiceRef | undefined,
  amount: bigint,
  receipt: { customerId: string; documentDate: string },
): FieldIssue[] {
  const field = `${path}.salesInvoiceId`;
  if (!invoice) {
    return [
      {
        path: field,
        code: 'reference_not_found',
        message: 'Invoice not found. Choose one from the list.',
      },
    ];
  }
  if (invoice.customerId !== receipt.customerId) {
    return [
      {
        path: field,
        code: 'customer_mismatch',
        message: `Invoice ${invoiceLabel(invoice)} is for another customer. Choose an invoice of this customer.`,
      },
    ];
  }
  if (invoice.status === 'CANCELLED') {
    return [
      {
        path: field,
        code: 'reference_cancelled',
        message: `Invoice ${invoiceLabel(invoice)} is cancelled. Remove it from the receipt.`,
      },
    ];
  }
  if (invoice.status !== 'POSTED') {
    return [
      {
        path: field,
        code: 'not_posted',
        message: 'This invoice is still a draft. Post it before receiving money against it.',
      },
    ];
  }
  if (invoice.documentDate > receipt.documentDate) {
    return [
      {
        path: field,
        code: 'after_receipt_date',
        message: `Invoice ${invoiceLabel(invoice)} is dated ${formatDisplayDate(invoice.documentDate)}, after this receipt. Settle it with a receipt dated on or after the invoice.`,
      },
    ];
  }
  const left = toPaise(invoice.grandTotal) - toPaise(invoice.paidAmount);
  if (amount > left) {
    return [
      {
        path: `${path}.amount`,
        code: 'exceeds_balance',
        message: `Only ${money(left > 0n ? left : 0n)} is left to receive on invoice ${invoiceLabel(invoice)}.`,
      },
    ];
  }
  return [];
}

/** Issues of the OPENING line (`settled` = what posted receipts already settled of it). */
function openingLineIssues(
  path: string,
  customer: ReceiptCustomerRef,
  settled: bigint,
  amount: bigint,
  receiptDate: string,
): FieldIssue[] {
  const balance = toPaise(customer.openingBalance);
  if (balance === 0n || customer.openingBalanceDate === null) {
    return [
      {
        path: `${path}.targetType`,
        code: 'no_opening_balance',
        message: 'This customer has no opening balance. Remove the opening balance line.',
      },
    ];
  }
  if (customer.openingBalanceDate > receiptDate) {
    return [
      {
        path: `${path}.targetType`,
        code: 'after_receipt_date',
        message: `The opening balance is dated ${formatDisplayDate(customer.openingBalanceDate)}, after this receipt. Date the receipt on or after it.`,
      },
    ];
  }
  const left = balance - settled;
  if (amount > left) {
    return [
      {
        path: `${path}.amount`,
        code: 'exceeds_balance',
        message: `Only ${money(left > 0n ? left : 0n)} of the opening balance is left to receive.`,
      },
    ];
  }
  return [];
}

/** The same invoice (or the opening balance) twice: an issue on every repeat. */
function duplicateIssues(input: ReceiptData): FieldIssue[] {
  const issues: FieldIssue[] = [];
  const seen = new Map<string, number>();
  input.allocations.forEach((line, index) => {
    const opening = line.targetType === 'OPENING';
    const key = opening ? 'OPENING' : `INVOICE:${line.salesInvoiceId ?? ''}`;
    const first = seen.get(key);
    if (first === undefined) {
      seen.set(key, index);
      return;
    }
    issues.push({
      path: `allocations.${String(index)}.${opening ? 'targetType' : 'salesInvoiceId'}`,
      code: 'duplicate',
      message: `${opening ? 'The opening balance' : 'This invoice'} is already on line ${String(first + 1)}.`,
    });
  });
  return issues;
}

async function loadCustomer(
  t: TenantTx,
  input: ReceiptData,
  savedCustomerId: string | null,
  lock: boolean,
): Promise<ReceiptCustomerRef> {
  const customer = await findReceiptCustomer(t, input.customerId, { lock });
  await assertActiveReferences([
    {
      path: 'customerId',
      label: 'Customer',
      id: input.customerId,
      savedId: savedCustomerId,
      load: () =>
        Promise.resolve(customer && { isActive: customer.isActive, display: customer.code }),
    },
  ]);
  if (!customer) throw new Error('Customer check passed without a customer');
  return customer;
}

/**
 * Validates a receipt against the database and computes what to store. Throws ONE
 * `validation_failed` with every issue found. `lock` (post time) locks the invoices and, when the
 * opening balance is settled, the customer, before reading the amounts left.
 */
export async function prepareReceipt(
  t: TenantTx,
  input: ReceiptData,
  options: { savedCustomerId: string | null; lock: boolean },
): Promise<PreparedReceipt> {
  const settlesOpening = input.allocations.some((line) => line.targetType === 'OPENING');
  const customer = await loadCustomer(
    t,
    input,
    options.savedCustomerId,
    options.lock && settlesOpening,
  );
  const invoiceIds = [...new Set(input.allocations.flatMap((line) => line.salesInvoiceId ?? []))];
  const invoices = await findInvoiceRefs(t, invoiceIds, { lock: options.lock });
  const settled = settlesOpening ? (await customerOpeningSettlement(t, customer.id)).settled : 0n;

  const issues = duplicateIssues(input);
  let allocated = 0n;
  input.allocations.forEach((line, index) => {
    const path = `allocations.${String(index)}`;
    const amount = toPaise(line.amount);
    allocated += amount;
    if (issues.some((issue) => issue.path.startsWith(`${path}.`))) return;
    issues.push(
      ...(line.targetType === 'OPENING'
        ? openingLineIssues(path, customer, settled, amount, input.documentDate)
        : invoiceLineIssues(path, invoices.get(line.salesInvoiceId ?? ''), amount, {
            customerId: customer.id,
            documentDate: input.documentDate,
          })),
    );
  });

  const gross = toPaise(input.amount) + toPaise(input.tdsAmount);
  if (gross > MAX_AMOUNT_PAISE) {
    issues.push({
      path: 'amount',
      code: 'amount_too_large',
      message: 'The amount plus TDS is too large. Split it into more receipts.',
    });
  } else if (allocated > gross) {
    issues.push({
      path: 'allocations',
      code: 'exceeds_receipt',
      message: `The lines settle ${money(allocated)}, more than the amount plus TDS (${money(gross)}). Lower the lines or raise the amount.`,
    });
  }
  if (issues.length > 0) throw fieldErrors(issues);

  return {
    header: {
      customerId: customer.id,
      documentDate: input.documentDate,
      mode: input.mode,
      referenceNo: input.referenceNo,
      referenceDate: input.referenceDate,
      amount: money(toPaise(input.amount)),
      tdsAmount: money(toPaise(input.tdsAmount)),
      allocatedTotal: money(allocated),
      onAccountAmount: money(gross - allocated),
      notes: input.notes,
    },
    allocations: input.allocations.map((line) => ({
      targetType: line.targetType,
      salesInvoiceId: line.targetType === 'INVOICE' ? line.salesInvoiceId : null,
      amount: money(toPaise(line.amount)),
    })),
  };
}
