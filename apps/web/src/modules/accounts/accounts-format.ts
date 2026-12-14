/**
 * How the accounts screens show money and entries. Pure, unit-tested.
 */
import { LEDGER_ENTRY_TYPES, type LedgerEntryType } from '@erp/shared';
import { formatAmount } from '@/components/document/document-format';

const ZERO = /^-?0*(?:\.0*)?$/;

/** A debit / credit cell: empty for zero (the row moved money the other way). */
export function formatMoneyCell(value: string): string {
  return ZERO.test(value.trim()) ? '' : formatAmount(value);
}

/** "Purchase bill PBL-1226-0003", "Opening balance". */
export function ledgerEntryLabel(entryType: LedgerEntryType, number: string | null): string {
  const label = LEDGER_ENTRY_TYPES[entryType];
  return number === null ? label : `${label} ${number}`;
}

/** A payable balance: "1,250.00 Cr" (we owe), "300.00 Dr" (advance with the supplier), "0.00". */
export function formatPayable(value: string): string {
  const text = value.trim();
  if (ZERO.test(text)) return formatAmount('0');
  return text.startsWith('-') ? `${formatAmount(text.slice(1))} Dr` : `${formatAmount(text)} Cr`;
}

/** A receivable balance: "1,250.00 Dr" (owed to us), "300.00 Cr" (customer's advance), "0.00". */
export function formatReceivable(value: string): string {
  const text = value.trim();
  if (ZERO.test(text)) return formatAmount('0');
  return text.startsWith('-') ? `${formatAmount(text.slice(1))} Cr` : `${formatAmount(text)} Dr`;
}

/** A balance on the party's natural side (`PartyLedger['nature']`). */
export function formatBalance(value: string, nature: 'PAYABLE' | 'RECEIVABLE'): string {
  return nature === 'PAYABLE' ? formatPayable(value) : formatReceivable(value);
}
