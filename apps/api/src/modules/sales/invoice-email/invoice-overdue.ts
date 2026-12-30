/** The one overdue rule behind Send reminder: used when it is queued and again when it leaves. */
import { isInvoiceOverdue, paiseToMoney, toPaise } from '@erp/shared';
import type { InvoiceHeaderRow } from '../sales-invoice/sales-invoice.repo.js';

type Facts = Pick<
  InvoiceHeaderRow,
  'status' | 'documentDate' | 'dueDate' | 'grandTotal' | 'paidAmount'
>;

/** What the customer still owes on an overdue invoice; null when it is not overdue. */
export function overdueBalance(invoice: Facts, today: string): string | null {
  const balance = paiseToMoney(toPaise(invoice.grandTotal) - toPaise(invoice.paidAmount));
  return isInvoiceOverdue({ ...invoice, balance }, today) ? balance : null;
}
