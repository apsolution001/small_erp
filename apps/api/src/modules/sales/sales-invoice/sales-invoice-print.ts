/**
 * Sales invoice PDF (`GET /api/sales/invoices/:id/pdf`, permission `sales.invoice.print`): a GST
 * tax invoice.
 *
 * - The invoice, its lines, its challans, the customer blocks, the HSN codes and the company block
 *   are read in ONE tenant transaction of the session's company; another company's invoice is
 *   "not found" (404), exactly like `GET /:id`. The logo file is read after the commit.
 * - Every status can be printed. A DRAFT prints with a "DRAFT" watermark (no number, not issued)
 *   and a CANCELLED invoice with "CANCELLED", so neither can pass as a valid tax invoice.
 * - Amounts are the ones stored when the invoice was saved; nothing is recomputed here, so the
 *   PDF always matches the screen. Place of supply is the customer's billing state (the state
 *   that decided the GST split).
 *
 * `toPrintableSalesInvoice` is pure; the layout is `core/pdf/templates/tax-document.template.ts`.
 */
import { taxModeSchema } from '@erp/shared';
import { AppError } from '../../../core/http/app-error.js';
import type { PdfRenderer } from '../../../core/pdf/pdf-renderer.js';
import { formatDate, formatState } from '../../../core/pdf/print-format.js';
import type {
  PrintableDocument,
  PrintCompany,
  PrintedPdf,
  PrintParty,
} from '../../../core/pdf/printable-document.js';
import { renderDocumentHtml } from '../../../core/pdf/templates/tax-document.template.js';
import type { RequestScope } from '../../../core/tenant/request-scope.js';
import { withTenant } from '../../../core/tenant/with-tenant.js';
import type { Db } from '../../../db/client.js';
import { findItemHsnCodes } from '../../documents/document-print.repo.js';
import { printQuantity } from '../../documents/line-units.js';
import type { FileStorage } from '../../../core/files/file-storage.js';
import { findPrintCompanyRow, toPrintCompany } from '../../settings/company/company-print.js';
import { findCustomerPrintParties } from '../sales-common/customer-print.repo.js';
import {
  findInvoice,
  findInvoiceLines,
  invoiceChallans,
  type ChallanLink,
  type InvoiceHeaderRow,
  type InvoiceLineRow,
} from './sales-invoice.repo.js';

const NOT_FOUND = 'This sales invoice was not found. It may have been deleted.';
const TITLE = 'Tax Invoice';

const WATERMARKS: Readonly<Record<string, string>> = { DRAFT: 'DRAFT', CANCELLED: 'CANCELLED' };

export interface SalesInvoicePrintData {
  header: InvoiceHeaderRow;
  lines: readonly InvoiceLineRow[];
  challans: readonly ChallanLink[];
  hsnCodes: ReadonlyMap<string, string | null>;
  customer: readonly PrintParty[];
  company: PrintCompany;
}

/** Printing needs only the company: a signed-in request's context, or the worker's email row. */
export interface SalesInvoicePrintContext {
  db: Db;
  scope: Pick<RequestScope, 'companyId'>;
}

/** The printable form of a loaded sales invoice (pure). */
export function toPrintableSalesInvoice(data: SalesInvoicePrintData): PrintableDocument {
  const { header } = data;
  return {
    title: TITLE,
    number: header.number,
    watermark: WATERMARKS[header.status] ?? null,
    company: data.company,
    parties: [...data.customer],
    details: [
      { label: 'Invoice number', value: header.number ?? 'Draft (no number yet)' },
      { label: 'Invoice date', value: formatDate(header.documentDate) },
      { label: 'Due date', value: formatDate(header.dueDate) },
      { label: 'Payment term', value: header.paymentTermName },
      { label: 'Place of supply', value: formatState(header.customerStateCode) },
      { label: 'Sales order', value: header.salesOrderNumber },
      {
        label: 'Delivery challans',
        value: data.challans.map((challan) => challan.number).join(', '),
      },
    ],
    body: {
      kind: 'priced',
      taxMode: taxModeSchema.parse(header.taxMode),
      lines: data.lines.map((line) => ({
        lineNo: line.lineNo,
        itemCode: line.itemCode,
        itemName: line.itemName,
        hsnCode: data.hsnCodes.get(line.itemId) ?? null,
        ...printQuantity(line),
        rate: line.rate,
        discountPct: line.discountPct,
        gstRate: line.gstRate,
        taxableAmount: line.taxableAmount,
        cgstAmount: line.cgstAmount,
        sgstAmount: line.sgstAmount,
        igstAmount: line.igstAmount,
        lineTotal: line.lineTotal,
      })),
      totals: {
        taxableTotal: header.taxableTotal,
        cgstTotal: header.cgstTotal,
        sgstTotal: header.sgstTotal,
        igstTotal: header.igstTotal,
        grandTotal: header.grandTotal,
      },
    },
    notes: header.notes,
    signatureLabel: 'Authorised signatory',
  };
}

/** Loads everything the print needs for the given company (404 for anything else). */
export async function loadSalesInvoicePrint(
  ctx: SalesInvoicePrintContext,
  files: FileStorage,
  id: string,
): Promise<SalesInvoicePrintData> {
  const loaded = await withTenant(ctx.db, ctx.scope.companyId, async (t) => {
    const header = await findInvoice(t, id);
    if (!header) throw new AppError('not_found', NOT_FOUND);
    const lines = await findInvoiceLines(t, id);
    const customer = await findCustomerPrintParties(t, header.customerId);
    // The customer is checked to be the company's on every save; a gap is a data fault.
    if (!customer) throw new Error(`Sales invoice ${id} has no customer of its company`);
    return {
      header,
      lines,
      customer,
      challans: (await invoiceChallans(t, [id])).get(id) ?? [],
      hsnCodes: await findItemHsnCodes(
        t,
        lines.map((line) => line.itemId),
      ),
      companyRow: await findPrintCompanyRow(t),
    };
  });
  const { companyRow, ...rest } = loaded;
  return { ...rest, company: await toPrintCompany(companyRow, files) };
}

/** A loaded sales invoice as a PDF. */
export async function renderSalesInvoicePrint(
  data: SalesInvoicePrintData,
  renderer: PdfRenderer,
): Promise<PrintedPdf> {
  const doc = toPrintableSalesInvoice(data);
  const bytes = await renderer.render(renderDocumentHtml(doc), {
    footerText: `${TITLE} ${doc.number ?? '(draft)'}`,
  });
  return { fileName: `${doc.number ?? 'sales-invoice-draft'}.pdf`, bytes };
}

/** The sales invoice as a PDF. */
export async function printSalesInvoice(
  ctx: SalesInvoicePrintContext,
  files: FileStorage,
  renderer: PdfRenderer,
  id: string,
): Promise<PrintedPdf> {
  return renderSalesInvoicePrint(await loadSalesInvoicePrint(ctx, files, id), renderer);
}
