/**
 * Payment business rules (contract `accounts/payment.ts`, owner decisions 2026-12-11):
 *
 * - the supplier follows the active-reference rule (a newly picked one must be active and of this
 *   company; the one already saved on the draft stays allowed);
 * - each BILL line: a bill of this company, of the same supplier, POSTED, dated on or before the
 *   payment, at most once per payment, and not more than is left to pay on it;
 * - the OPENING line (at most one): the supplier has an opening balance dated on or before the
 *   payment, and the line is not more than is left of it (posted payments settled the rest);
 * - the lines together may not exceed amount + TDS; what is left stays on account (≥ 0);
 * - every total is computed here.
 *
 * The same checks run on every draft save (no locks: early feedback) and again at post time under
 * locks — bills `FOR UPDATE` in id order, the supplier row `FOR UPDATE` when the opening balance is
 * settled — so two payments posted at the same moment can never over-settle a bill.
 */
import { paiseToMoney, toPaise, type paymentInputSchema } from '@erp/shared';
import type { z } from 'zod';
import { fieldErrors, type FieldIssue } from '../../../core/http/app-error.js';
import { assertActiveReferences } from '../../../core/masters/active-reference.js';
import type { TenantTx } from '../../../core/tenant/with-tenant.js';
import { formatDisplayDate } from '../accounts-dates.js';
import { openingSettlement } from './payment-guards.js';
import type { AllocationValues, PaymentHeaderValues } from './payment.repo.js';
import {
  findBillRefs,
  findPaymentSupplier,
  type BillRef,
  type PaymentSupplierRef,
} from './payment-targets.repo.js';

/** A parsed (validated) payment body. */
export type PaymentData = z.output<typeof paymentInputSchema>;

export interface PreparedPayment {
  header: PaymentHeaderValues;
  allocations: AllocationValues[];
}

/** Largest amount a `numeric(15,2)` column holds, in paise. */
const MAX_AMOUNT_PAISE = 999_999_999_999_999n;

const money = (paise: bigint) => paiseToMoney(paise);

function billLabel(bill: BillRef): string {
  return bill.number ?? 'this bill';
}

/** Issues of one BILL line (`left` = what is still unpaid on it, before this payment). */
function billLineIssues(
  path: string,
  bill: BillRef | undefined,
  amount: bigint,
  payment: { supplierId: string; documentDate: string },
): FieldIssue[] {
  if (!bill) {
    return [
      {
        path: `${path}.purchaseBillId`,
        code: 'reference_not_found',
        message: 'Bill not found. Choose one from the list.',
      },
    ];
  }
  if (bill.supplierId !== payment.supplierId) {
    return [
      {
        path: `${path}.purchaseBillId`,
        code: 'supplier_mismatch',
        message: `Bill ${billLabel(bill)} is from another supplier. Choose a bill of this supplier.`,
      },
    ];
  }
  if (bill.status === 'CANCELLED') {
    return [
      {
        path: `${path}.purchaseBillId`,
        code: 'reference_cancelled',
        message: `Bill ${billLabel(bill)} is cancelled. Remove it from the payment.`,
      },
    ];
  }
  if (bill.status !== 'POSTED') {
    return [
      {
        path: `${path}.purchaseBillId`,
        code: 'not_posted',
        message: 'This bill is still a draft. Post it before paying it.',
      },
    ];
  }
  if (bill.documentDate > payment.documentDate) {
    return [
      {
        path: `${path}.purchaseBillId`,
        code: 'after_payment_date',
        message: `Bill ${billLabel(bill)} is dated ${formatDisplayDate(bill.documentDate)}, after this payment. Pay it with a payment dated on or after the bill.`,
      },
    ];
  }
  const left = toPaise(bill.grandTotal) - toPaise(bill.paidAmount);
  if (amount > left) {
    return [
      {
        path: `${path}.amount`,
        code: 'exceeds_balance',
        message: `Only ${money(left > 0n ? left : 0n)} is left to pay on bill ${billLabel(bill)}.`,
      },
    ];
  }
  return [];
}

/** Issues of the OPENING line (`settled` = what posted payments already settled of it). */
function openingLineIssues(
  path: string,
  supplier: PaymentSupplierRef,
  settled: bigint,
  amount: bigint,
  paymentDate: string,
): FieldIssue[] {
  const balance = toPaise(supplier.openingBalance);
  if (balance === 0n || supplier.openingBalanceDate === null) {
    return [
      {
        path: `${path}.targetType`,
        code: 'no_opening_balance',
        message: 'This supplier has no opening balance. Remove the opening balance line.',
      },
    ];
  }
  if (supplier.openingBalanceDate > paymentDate) {
    return [
      {
        path: `${path}.targetType`,
        code: 'after_payment_date',
        message: `The opening balance is dated ${formatDisplayDate(supplier.openingBalanceDate)}, after this payment. Date the payment on or after it.`,
      },
    ];
  }
  const left = balance - settled;
  if (amount > left) {
    return [
      {
        path: `${path}.amount`,
        code: 'exceeds_balance',
        message: `Only ${money(left > 0n ? left : 0n)} of the opening balance is left to pay.`,
      },
    ];
  }
  return [];
}

/** The same bill (or the opening balance) twice: an issue on every repeat. */
function duplicateIssues(input: PaymentData): FieldIssue[] {
  const issues: FieldIssue[] = [];
  const seen = new Map<string, number>();
  input.allocations.forEach((line, index) => {
    const key = line.targetType === 'OPENING' ? 'OPENING' : `BILL:${line.purchaseBillId ?? ''}`;
    const first = seen.get(key);
    if (first === undefined) {
      seen.set(key, index);
      return;
    }
    issues.push({
      path: `allocations.${String(index)}.${line.targetType === 'OPENING' ? 'targetType' : 'purchaseBillId'}`,
      code: 'duplicate',
      message: `${line.targetType === 'OPENING' ? 'The opening balance' : 'This bill'} is already on line ${String(first + 1)}.`,
    });
  });
  return issues;
}

async function loadSupplier(
  t: TenantTx,
  input: PaymentData,
  savedSupplierId: string | null,
  lock: boolean,
): Promise<PaymentSupplierRef> {
  const supplier = await findPaymentSupplier(t, input.supplierId, { lock });
  await assertActiveReferences([
    {
      path: 'supplierId',
      label: 'Supplier',
      id: input.supplierId,
      savedId: savedSupplierId,
      load: () =>
        Promise.resolve(supplier && { isActive: supplier.isActive, display: supplier.code }),
    },
  ]);
  if (!supplier) throw new Error('Supplier check passed without a supplier');
  return supplier;
}

/**
 * Validates a payment against the database and computes what to store. Throws ONE
 * `validation_failed` with every issue found. `lock` (post time) locks the bills and, when the
 * opening balance is settled, the supplier, before reading the amounts left.
 */
export async function preparePayment(
  t: TenantTx,
  input: PaymentData,
  options: { savedSupplierId: string | null; lock: boolean },
): Promise<PreparedPayment> {
  const settlesOpening = input.allocations.some((line) => line.targetType === 'OPENING');
  const supplier = await loadSupplier(
    t,
    input,
    options.savedSupplierId,
    options.lock && settlesOpening,
  );
  const billIds = [...new Set(input.allocations.flatMap((line) => line.purchaseBillId ?? []))];
  const bills = await findBillRefs(t, billIds, { lock: options.lock });
  const settled = settlesOpening ? (await openingSettlement(t, supplier.id)).settled : 0n;

  const issues = duplicateIssues(input);
  let allocated = 0n;
  input.allocations.forEach((line, index) => {
    const path = `allocations.${String(index)}`;
    const amount = toPaise(line.amount);
    allocated += amount;
    if (issues.some((issue) => issue.path.startsWith(`${path}.`))) return;
    issues.push(
      ...(line.targetType === 'OPENING'
        ? openingLineIssues(path, supplier, settled, amount, input.documentDate)
        : billLineIssues(path, bills.get(line.purchaseBillId ?? ''), amount, {
            supplierId: supplier.id,
            documentDate: input.documentDate,
          })),
    );
  });

  const gross = toPaise(input.amount) + toPaise(input.tdsAmount);
  if (gross > MAX_AMOUNT_PAISE) {
    issues.push({
      path: 'amount',
      code: 'amount_too_large',
      message: 'The amount plus TDS is too large. Split it into more payments.',
    });
  } else if (allocated > gross) {
    issues.push({
      path: 'allocations',
      code: 'exceeds_payment',
      message: `The lines settle ${money(allocated)}, more than the amount plus TDS (${money(gross)}). Lower the lines or raise the amount.`,
    });
  }
  if (issues.length > 0) throw fieldErrors(issues);

  return {
    header: {
      supplierId: supplier.id,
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
      purchaseBillId: line.targetType === 'BILL' ? line.purchaseBillId : null,
      amount: money(toPaise(line.amount)),
    })),
  };
}
