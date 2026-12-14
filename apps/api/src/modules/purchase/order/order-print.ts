/**
 * Purchase order PDF (`GET /api/purchase/orders/:id/pdf`, permission `purchase.order.print`).
 *
 * - The PO, its lines, the supplier block, the HSN codes and the company block are read in ONE
 *   tenant transaction of the session's company; another company's PO is "not found" (404),
 *   exactly like `GET /:id`. The logo file is read after the commit (company-print.ts).
 * - Every status can be printed. A DRAFT prints with a "DRAFT" watermark (it has no number and is
 *   not an order yet) and a CANCELLED order with "CANCELLED", so neither can pass as a valid PO.
 * - Amounts are the ones stored when the PO was saved (`@erp/shared` core/gst.ts); nothing is
 *   recomputed here, so the PDF always matches the screen.
 *
 * `toPrintablePurchaseOrder` is pure (unit-tested); the layout is the shared
 * `core/pdf/templates/tax-document.template.ts`.
 */
import { taxModeSchema } from '@erp/shared';
import { AppError } from '../../../core/http/app-error.js';
import type { PdfRenderer } from '../../../core/pdf/pdf-renderer.js';
import { formatDate } from '../../../core/pdf/print-format.js';
import type { PrintableDocument, PrintCompany } from '../../../core/pdf/printable-document.js';
import { renderDocumentHtml } from '../../../core/pdf/templates/tax-document.template.js';
import type { ServiceContext } from '../../../core/tenant/request-scope.js';
import { withTenant } from '../../../core/tenant/with-tenant.js';
import type { LogoFiles } from '../../settings/company/company-logo.service.js';
import { findPrintCompanyRow, toPrintCompany } from '../../settings/company/company-print.js';
import {
  findItemHsnCodes,
  findSupplierPrintDetails,
  type SupplierPrintDetails,
} from './order-print.repo.js';
import {
  findPurchaseOrder,
  findPurchaseOrderLines,
  type PurchaseOrderHeaderRow,
  type PurchaseOrderLineRow,
} from './order.repo.js';

const NOT_FOUND = 'This purchase order was not found. It may have been deleted.';
const TITLE = 'Purchase Order';

const WATERMARKS: Readonly<Record<string, string>> = { DRAFT: 'DRAFT', CANCELLED: 'CANCELLED' };

export interface PurchaseOrderPrintData {
  header: PurchaseOrderHeaderRow;
  lines: readonly PurchaseOrderLineRow[];
  hsnCodes: ReadonlyMap<string, string | null>;
  supplier: SupplierPrintDetails;
  company: PrintCompany;
}

/** The printable form of a loaded purchase order (pure). */
export function toPrintablePurchaseOrder(data: PurchaseOrderPrintData): PrintableDocument {
  const { header, supplier } = data;
  return {
    title: TITLE,
    number: header.number,
    watermark: WATERMARKS[header.status] ?? null,
    company: data.company,
    parties: [
      { heading: 'Supplier', name: header.supplierName, code: header.supplierCode, ...supplier },
    ],
    details: [
      { label: 'PO number', value: header.number ?? 'Draft (no number yet)' },
      { label: 'PO date', value: formatDate(header.documentDate) },
      { label: 'Expected by', value: formatDate(header.expectedDate) },
      { label: 'Payment term', value: header.paymentTermName },
    ],
    body: {
      kind: 'priced',
      taxMode: taxModeSchema.parse(header.taxMode),
      lines: data.lines.map((line) => ({
        lineNo: line.lineNo,
        itemCode: line.itemCode,
        itemName: line.itemName,
        hsnCode: data.hsnCodes.get(line.itemId) ?? null,
        qty: line.qty,
        uomCode: line.uomCode,
        uomDecimals: line.uomDecimals,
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

/** Loads everything the print needs for the session's company (404 for anything else). */
export async function loadPurchaseOrderPrint(
  ctx: ServiceContext,
  files: LogoFiles,
  id: string,
): Promise<PurchaseOrderPrintData> {
  const loaded = await withTenant(ctx.db, ctx.scope.companyId, async (t) => {
    const header = await findPurchaseOrder(t, id);
    if (!header) throw new AppError('not_found', NOT_FOUND);
    const lines = await findPurchaseOrderLines(t, id);
    const supplier = await findSupplierPrintDetails(t, header.supplierId);
    // The supplier is checked to be the company's on every save; a gap is a data fault.
    if (!supplier) throw new Error(`Purchase order ${id} has no supplier of its company`);
    return {
      header,
      lines,
      supplier,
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

export interface PrintedPdf {
  fileName: string;
  bytes: Buffer;
}

/** The purchase order as a PDF. */
export async function printPurchaseOrder(
  ctx: ServiceContext,
  files: LogoFiles,
  renderer: PdfRenderer,
  id: string,
): Promise<PrintedPdf> {
  const doc = toPrintablePurchaseOrder(await loadPurchaseOrderPrint(ctx, files, id));
  const bytes = await renderer.render(renderDocumentHtml(doc), {
    footerText: `${TITLE} ${doc.number ?? '(draft)'}`,
  });
  return { fileName: `${doc.number ?? 'purchase-order-draft'}.pdf`, bytes };
}
