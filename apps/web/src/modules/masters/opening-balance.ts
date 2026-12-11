/**
 * How a party master (customer, supplier) shows its opening balance. Pure, unit-tested.
 */
import { formatAmount, formatDate } from '@/components/document/document-format';

/** `"12,500.00 on 01 Apr 2026"`; nothing (empty) when there is no opening balance. */
export function openingBalanceText(amount: string, date: string | null): string {
  if (/^0*(?:\.0*)?$/.test(amount.trim())) return '';
  return date === null ? formatAmount(amount) : `${formatAmount(amount)} on ${formatDate(date)}`;
}
