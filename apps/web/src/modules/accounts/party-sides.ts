/**
 * The two sides of the accounts reports (Party Ledger, Outstanding): suppliers (payable) and
 * customers (receivable). Each side names its party, its dropdown source and the View page of each
 * document a report row comes from, so one report page serves both.
 *
 * The side is kept in the URL as `partyType` (`SUPPLIER` when absent, like the API default).
 */
import type { LedgerEntryType, PermissionKey, ReportPartyType } from '@erp/shared';
import type { UrlFilterCheck } from '@/components/document/document-list';
import type { OptionsSource } from '@/core/options/options';
import { customerApi } from '@/modules/masters/customer/customer.api';
import { supplierApi } from '@/modules/masters/supplier/supplier.api';
import { purchaseBillPaths } from '@/modules/purchase/bill/bill.api';
import { salesInvoicePaths } from '@/modules/sales/sales-invoice/sales-invoice.api';
import { paymentPaths } from './payment/payment.api';
import { receiptPaths } from './receipt/receipt.api';

export interface PartySide {
  /** "Supplier" / "Customer". */
  readonly label: string;
  /** "suppliers" / "customers". */
  readonly plural: string;
  /** Outstanding tab name. */
  readonly tab: string;
  /** "Bill" / "Invoice": the open item column. */
  readonly document: string;
  readonly options: OptionsSource;
}

export const PARTY_SIDES: Readonly<Record<ReportPartyType, PartySide>> = {
  SUPPLIER: {
    label: 'Supplier',
    plural: 'suppliers',
    tab: 'Payable',
    document: 'Bill',
    options: supplierApi.options,
  },
  CUSTOMER: {
    label: 'Customer',
    plural: 'customers',
    tab: 'Receivable',
    document: 'Invoice',
    options: customerApi.options,
  },
};

export const REPORT_SIDES = ['SUPPLIER', 'CUSTOMER'] as const satisfies readonly ReportPartyType[];

/** URL filter check of `partyType`. */
export const isReportPartyType: UrlFilterCheck = (value) =>
  (REPORT_SIDES as readonly string[]).includes(value);

/** The side of a URL value (`SUPPLIER` when absent). */
export function sideOf(value: string | undefined): ReportPartyType {
  return value === 'CUSTOMER' ? 'CUSTOMER' : 'SUPPLIER';
}

/** The View page of a report row's document, with the permission needed to open it. */
export function documentPage(
  entryType: LedgerEntryType,
  documentId: string,
): { to: string; permission: PermissionKey } | null {
  switch (entryType) {
    case 'PURCHASE_BILL':
      return { to: purchaseBillPaths.view(documentId), permission: 'purchase.bill.view' };
    case 'PAYMENT':
      return { to: paymentPaths.view(documentId), permission: 'accounts.payment.view' };
    case 'SALES_INVOICE':
      return { to: salesInvoicePaths.view(documentId), permission: 'sales.invoice.view' };
    case 'RECEIPT':
      return { to: receiptPaths.view(documentId), permission: 'accounts.receipt.view' };
    case 'OPENING':
      return null;
  }
}
