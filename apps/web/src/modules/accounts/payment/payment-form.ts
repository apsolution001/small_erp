/**
 * Payment form values ⇄ API input, the allocation rows shown, and server errors → rows. Pure,
 * unit-tested.
 *
 * The form keeps one amount per allocation row, keyed by the row (`OPENING` or the bill id), so a
 * typed amount survives the open items reloading (another date, a refetch). Only rows with an
 * amount are sent, in the order shown; `toPaymentInput` returns that order so a server error on
 * `allocations.2.amount` is shown on the row it is about.
 */
import type { PayableOpenItem, Payment, PaymentInput, PaymentMode } from '@erp/shared';
import { tryPaise } from '@erp/shared';
import type { AllocationRowInfo } from './payment-allocation';

export const OPENING_KEY = 'OPENING';

export interface PaymentFormValues {
  supplierId: string;
  documentDate: string;
  /** `''` until chosen. */
  mode: PaymentMode | '';
  referenceNo: string;
  referenceDate: string;
  amount: string;
  tdsAmount: string;
  notes: string;
  /** Amount typed per row key (`OPENING` or a bill id); `''` = not settled. */
  allocations: Record<string, string>;
}

/** A row of the allocation table: what it settles and what is left on it. */
export interface AllocationRow extends AllocationRowInfo {
  readonly targetType: 'BILL' | 'OPENING';
  readonly purchaseBillId: string | null;
  /** Bill number; `null` for the opening balance. */
  readonly number: string | null;
  readonly supplierBillNo: string | null;
  readonly documentDate: string;
  readonly dueDate: string;
  readonly paid: string;
}

export const PAYMENT_HEADER_FIELDS = [
  'supplierId',
  'documentDate',
  'mode',
  'referenceNo',
  'referenceDate',
  'amount',
  'tdsAmount',
  'notes',
] as const;

export function emptyPaymentValues(today: string): PaymentFormValues {
  return {
    supplierId: '',
    documentDate: today,
    mode: '',
    referenceNo: '',
    referenceDate: '',
    amount: '',
    tdsAmount: '',
    notes: '',
    allocations: {},
  };
}

function rowKey(line: { targetType: 'BILL' | 'OPENING'; purchaseBillId: string | null }): string {
  return line.targetType === 'OPENING' ? OPENING_KEY : (line.purchaseBillId ?? '');
}

/** A saved draft as form values (edit). */
export function toPaymentFormValues(payment: Payment): PaymentFormValues {
  const allocations: Record<string, string> = {};
  for (const line of payment.allocations) {
    allocations[rowKey({ targetType: line.targetType, purchaseBillId: line.bill?.id ?? null })] =
      line.amount;
  }
  return {
    supplierId: payment.supplier.id,
    documentDate: payment.documentDate,
    mode: payment.mode,
    referenceNo: payment.referenceNo ?? '',
    referenceDate: payment.referenceDate ?? '',
    amount: payment.amount,
    tdsAmount: payment.tdsAmount,
    notes: payment.notes ?? '',
    allocations,
  };
}

/** An open item as a table row. */
export function openItemRow(item: PayableOpenItem): AllocationRow {
  return {
    key: rowKey(item),
    targetType: item.targetType,
    purchaseBillId: item.purchaseBillId,
    number: item.number,
    supplierBillNo: item.supplierBillNo,
    documentDate: item.documentDate,
    dueDate: item.dueDate,
    total: item.total,
    taxable: item.taxable,
    paid: item.paid,
    balance: item.balance,
  };
}

/**
 * The rows to show: the open items (oldest due first), then lines of the saved draft whose bill is
 * no longer open (paid by another payment since): they stay visible, so the user can clear them.
 */
export function allocationRows(
  openItems: readonly PayableOpenItem[],
  draft: Payment | null,
): AllocationRow[] {
  const rows = openItems.map(openItemRow);
  const shown = new Set(rows.map((row) => row.key));
  for (const line of draft?.allocations ?? []) {
    const key = rowKey({ targetType: line.targetType, purchaseBillId: line.bill?.id ?? null });
    if (shown.has(key)) continue;
    shown.add(key);
    rows.push({
      key,
      targetType: line.targetType,
      purchaseBillId: line.bill?.id ?? null,
      number: line.bill?.number ?? null,
      supplierBillNo: line.bill?.supplierBillNo ?? null,
      documentDate: line.bill?.documentDate ?? draft?.documentDate ?? '',
      dueDate: line.bill?.dueDate ?? line.bill?.documentDate ?? '',
      total: line.bill?.grandTotal ?? '0.00',
      taxable: '0.00',
      paid: '',
      balance: '0.00',
    });
  }
  return rows;
}

export interface PaymentInputWithOrder {
  readonly input: PaymentInput;
  /** Row key of each sent allocation, in order (`allocations.<i>` ↔ `keys[i]`). */
  readonly keys: readonly string[];
}

/** The body of `POST` / `PATCH /accounts/payments`: rows with an amount, in table order. */
export function toPaymentInput(
  values: PaymentFormValues,
  rows: readonly AllocationRow[],
): PaymentInputWithOrder {
  const keys: string[] = [];
  const allocations: NonNullable<PaymentInput['allocations']> = [];
  for (const row of rows) {
    const amount = (values.allocations[row.key] ?? '').trim();
    if (amount === '') continue;
    keys.push(row.key);
    allocations.push({ targetType: row.targetType, purchaseBillId: row.purchaseBillId, amount });
  }
  return {
    keys,
    input: {
      supplierId: values.supplierId,
      documentDate: values.documentDate,
      // An unchosen mode is sent as '' and refused by the API with its own message.
      mode: values.mode as PaymentMode,
      referenceNo: values.referenceNo,
      referenceDate: values.referenceDate,
      amount: values.amount,
      tdsAmount: values.tdsAmount,
      notes: values.notes,
      allocations,
    },
  };
}

/** "PBL-1226-0003 (ST/4471)" or "Opening balance". */
export function allocationRowLabel(
  row: Pick<AllocationRow, 'number' | 'supplierBillNo' | 'targetType'>,
): string {
  if (row.targetType === 'OPENING') return 'Opening balance';
  const number = row.number ?? 'Bill';
  return row.supplierBillNo === null ? number : `${number} (${row.supplierBillNo})`;
}

/** The form field of a row's amount (`allocations.<key>`). */
export function allocationField(key: string): `allocations.${string}` {
  return `allocations.${key}`;
}

/**
 * Server field paths → form field names: `allocations.<i>.<anything>` goes to the amount of the
 * i-th sent row; header paths stay; anything else (`allocations` as a whole) is left for the Alert.
 */
export function mapPaymentErrorPath(path: string, keys: readonly string[]): string | null {
  if ((PAYMENT_HEADER_FIELDS as readonly string[]).includes(path)) return path;
  const match = /^allocations\.(\d+)(?:\.|$)/.exec(path);
  if (!match) return null;
  const key = keys[Number(match[1])];
  return key === undefined ? null : allocationField(key);
}

/** Paise of a money text, 0 when blank or not valid yet (totals while typing). */
export function paiseOrZero(value: string): bigint {
  return tryPaise(value) ?? 0n;
}
