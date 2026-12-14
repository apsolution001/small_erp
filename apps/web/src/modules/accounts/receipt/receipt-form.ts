/**
 * Receipt form values ↔ API input, the allocation rows shown, "fill oldest first" and server
 * errors → rows. Pure, unit-tested. Mirrors `payment-form.ts`.
 *
 * The form keeps one amount per allocation row, keyed by the row (`OPENING` or the invoice id), so
 * a typed amount survives the open items reloading. Only rows with an amount are sent, in the
 * order shown; `toReceiptInput` returns that order so a server error on `allocations.2.amount` is
 * shown on the row it is about.
 *
 * TDS: typed by the user (what the customer deducted, from its TDS certificate). "Fill oldest
 * first" spreads amount received + TDS over the rows in the order shown; the rest stays on account.
 */
import type { PaymentMode, Receipt, ReceiptInput, ReceivableOpenItem } from '@erp/shared';
import { toPaise, tryPaise } from '@erp/shared';

export const OPENING_KEY = 'OPENING';

export interface ReceiptFormValues {
  customerId: string;
  documentDate: string;
  /** `''` until chosen. */
  mode: PaymentMode | '';
  referenceNo: string;
  referenceDate: string;
  amount: string;
  tdsAmount: string;
  notes: string;
  /** Amount typed per row key (`OPENING` or an invoice id); `''` = not settled. */
  allocations: Record<string, string>;
}

/** A row of the allocation table: what it settles and what is left on it. */
export interface ReceiptAllocationRow {
  readonly key: string;
  readonly targetType: 'INVOICE' | 'OPENING';
  readonly salesInvoiceId: string | null;
  /** Invoice number; `null` for the opening balance. */
  readonly number: string | null;
  readonly documentDate: string;
  readonly dueDate: string;
  readonly total: string;
  /** `''` when unknown (a saved line whose invoice is no longer open). */
  readonly paid: string;
  readonly balance: string;
}

export const RECEIPT_HEADER_FIELDS = [
  'customerId',
  'documentDate',
  'mode',
  'referenceNo',
  'referenceDate',
  'amount',
  'tdsAmount',
  'notes',
] as const;

export function emptyReceiptValues(today: string): ReceiptFormValues {
  return {
    customerId: '',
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

function rowKey(line: { targetType: 'INVOICE' | 'OPENING'; salesInvoiceId: string | null }) {
  return line.targetType === 'OPENING' ? OPENING_KEY : (line.salesInvoiceId ?? '');
}

/** A saved draft as form values (edit). */
export function toReceiptFormValues(receipt: Receipt): ReceiptFormValues {
  const allocations: Record<string, string> = {};
  for (const line of receipt.allocations) {
    allocations[rowKey({ targetType: line.targetType, salesInvoiceId: line.invoice?.id ?? null })] =
      line.amount;
  }
  return {
    customerId: receipt.customer.id,
    documentDate: receipt.documentDate,
    mode: receipt.mode,
    referenceNo: receipt.referenceNo ?? '',
    referenceDate: receipt.referenceDate ?? '',
    amount: receipt.amount,
    tdsAmount: receipt.tdsAmount,
    notes: receipt.notes ?? '',
    allocations,
  };
}

/**
 * The rows to show: the open items (oldest due first), then lines of the saved draft whose invoice
 * is no longer open (settled by another receipt since): they stay visible, so the user can clear
 * them.
 */
export function receiptAllocationRows(
  openItems: readonly ReceivableOpenItem[],
  draft: Receipt | null,
): ReceiptAllocationRow[] {
  const rows: ReceiptAllocationRow[] = openItems.map((item) => ({
    key: rowKey(item),
    targetType: item.targetType,
    salesInvoiceId: item.salesInvoiceId,
    number: item.number,
    documentDate: item.documentDate,
    dueDate: item.dueDate,
    total: item.total,
    paid: item.paid,
    balance: item.balance,
  }));
  const shown = new Set(rows.map((row) => row.key));
  for (const line of draft?.allocations ?? []) {
    const key = rowKey({ targetType: line.targetType, salesInvoiceId: line.invoice?.id ?? null });
    if (shown.has(key)) continue;
    shown.add(key);
    rows.push({
      key,
      targetType: line.targetType,
      salesInvoiceId: line.invoice?.id ?? null,
      number: line.invoice?.number ?? null,
      documentDate: line.invoice?.documentDate ?? draft?.documentDate ?? '',
      dueDate: line.invoice?.dueDate ?? line.invoice?.documentDate ?? '',
      total: line.invoice?.grandTotal ?? '0.00',
      paid: '',
      balance: '0.00',
    });
  }
  return rows;
}

export interface ReceiptInputWithOrder {
  readonly input: ReceiptInput;
  /** Row key of each sent allocation, in order (`allocations.<i>` ↔ `keys[i]`). */
  readonly keys: readonly string[];
}

/** The body of `POST` / `PATCH /accounts/receipts`: rows with an amount, in table order. */
export function toReceiptInput(
  values: ReceiptFormValues,
  rows: readonly ReceiptAllocationRow[],
): ReceiptInputWithOrder {
  const keys: string[] = [];
  const allocations: NonNullable<ReceiptInput['allocations']> = [];
  for (const row of rows) {
    const amount = (values.allocations[row.key] ?? '').trim();
    if (amount === '') continue;
    keys.push(row.key);
    allocations.push({ targetType: row.targetType, salesInvoiceId: row.salesInvoiceId, amount });
  }
  return {
    keys,
    input: {
      customerId: values.customerId,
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

/** "INV-1226-0003" or "Opening balance". */
export function receiptRowLabel(row: Pick<ReceiptAllocationRow, 'number' | 'targetType'>): string {
  if (row.targetType === 'OPENING') return 'Opening balance';
  return row.number ?? 'Invoice';
}

/** The form field of a row's amount (`allocations.<key>`). */
export function receiptAllocationField(key: string): `allocations.${string}` {
  return `allocations.${key}`;
}

/**
 * Server field paths → form field names: `allocations.<i>.<anything>` goes to the amount of the
 * i-th sent row; header paths stay; anything else (`allocations` as a whole) is left for the Alert.
 */
export function mapReceiptErrorPath(path: string, keys: readonly string[]): string | null {
  if ((RECEIPT_HEADER_FIELDS as readonly string[]).includes(path)) return path;
  const match = /^allocations\.(\d+)(?:\.|$)/.exec(path);
  if (!match) return null;
  const key = keys[Number(match[1])];
  return key === undefined ? null : receiptAllocationField(key);
}

/** Paise of a money text, 0 when blank or not valid yet (totals while typing). */
export function paiseOrZero(value: string): bigint {
  return tryPaise(value) ?? 0n;
}

/**
 * Spreads `grossPaise` (amount received + TDS) over the rows in order: each row takes its whole
 * balance while enough is left, the last one reached takes what remains. Amount per row key.
 */
export function fillReceiptOldestFirst(
  rows: readonly ReceiptAllocationRow[],
  grossPaise: bigint,
): Map<string, bigint> {
  const amounts = new Map<string, bigint>();
  let left = grossPaise;
  for (const row of rows) {
    if (left <= 0n) break;
    const balance = toPaise(row.balance);
    if (balance <= 0n) continue;
    const part = balance <= left ? balance : left;
    amounts.set(row.key, part);
    left -= part;
  }
  return amounts;
}
