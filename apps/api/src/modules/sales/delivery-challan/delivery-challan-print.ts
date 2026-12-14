/**
 * Delivery challan PDF (`GET /api/sales/delivery-challans/:id/pdf`, permission
 * `sales.deliveryChallan.print`).
 *
 * - The challan, its lines, the customer blocks, the HSN codes and the company block are read in
 *   ONE tenant transaction of the session's company; another company's challan is "not found"
 *   (404), exactly like `GET /:id`. The logo file is read after the commit.
 * - Every status can be printed. A DRAFT prints with a "DRAFT" watermark (no number, the goods
 *   have not left) and a CANCELLED challan with "CANCELLED".
 * - A challan holds quantities only (no rates), so the body is the quantity table: items, HSN,
 *   quantity dispatched and unit. Returned quantities are not printed: the challan records what
 *   left the warehouse.
 *
 * `toPrintableDeliveryChallan` is pure; the layout is `core/pdf/templates/tax-document.template.ts`.
 */
import { AppError } from '../../../core/http/app-error.js';
import type { PdfRenderer } from '../../../core/pdf/pdf-renderer.js';
import { formatDate } from '../../../core/pdf/print-format.js';
import type {
  PrintableDocument,
  PrintCompany,
  PrintedPdf,
  PrintParty,
} from '../../../core/pdf/printable-document.js';
import { renderDocumentHtml } from '../../../core/pdf/templates/tax-document.template.js';
import type { ServiceContext } from '../../../core/tenant/request-scope.js';
import { withTenant } from '../../../core/tenant/with-tenant.js';
import { findItemHsnCodes } from '../../documents/document-print.repo.js';
import type { LogoFiles } from '../../settings/company/company-logo.service.js';
import { findPrintCompanyRow, toPrintCompany } from '../../settings/company/company-print.js';
import { findCustomerPrintParties } from '../sales-common/customer-print.repo.js';
import {
  findDeliveryChallan,
  findDeliveryChallanLines,
  type DeliveryChallanHeaderRow,
  type DeliveryChallanLineRow,
} from './delivery-challan.repo.js';

const NOT_FOUND = 'This delivery challan was not found. It may have been deleted.';
const TITLE = 'Delivery Challan';

const WATERMARKS: Readonly<Record<string, string>> = { DRAFT: 'DRAFT', CANCELLED: 'CANCELLED' };

export interface DeliveryChallanPrintData {
  header: DeliveryChallanHeaderRow;
  lines: readonly DeliveryChallanLineRow[];
  hsnCodes: ReadonlyMap<string, string | null>;
  customer: readonly PrintParty[];
  company: PrintCompany;
}

/** The printable form of a loaded delivery challan (pure). */
export function toPrintableDeliveryChallan(data: DeliveryChallanPrintData): PrintableDocument {
  const { header } = data;
  return {
    title: TITLE,
    number: header.number,
    watermark: WATERMARKS[header.status] ?? null,
    company: data.company,
    parties: [...data.customer],
    details: [
      { label: 'Challan number', value: header.number ?? 'Draft (no number yet)' },
      { label: 'Challan date', value: formatDate(header.documentDate) },
      { label: 'Sales order', value: header.salesOrderNumber },
      { label: 'Dispatched from', value: header.warehouseName },
      { label: 'Vehicle no.', value: header.vehicleNo },
      { label: 'Transporter', value: header.transporter },
    ],
    body: {
      kind: 'quantity',
      lines: data.lines.map((line) => ({
        lineNo: line.lineNo,
        itemCode: line.itemCode,
        itemName: line.itemName,
        hsnCode: data.hsnCodes.get(line.itemId) ?? null,
        qty: line.qty,
        uomCode: line.uomCode,
        uomDecimals: line.uomDecimals,
      })),
    },
    notes: header.notes,
    signatureLabel: 'Authorised signatory',
  };
}

/** Loads everything the print needs for the session's company (404 for anything else). */
export async function loadDeliveryChallanPrint(
  ctx: ServiceContext,
  files: LogoFiles,
  id: string,
): Promise<DeliveryChallanPrintData> {
  const loaded = await withTenant(ctx.db, ctx.scope.companyId, async (t) => {
    const header = await findDeliveryChallan(t, id);
    if (!header) throw new AppError('not_found', NOT_FOUND);
    const lines = await findDeliveryChallanLines(t, id);
    const customer = await findCustomerPrintParties(t, header.customerId);
    // The customer is checked to be the company's on every save; a gap is a data fault.
    if (!customer) throw new Error(`Delivery challan ${id} has no customer of its company`);
    return {
      header,
      lines,
      customer,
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

/** The delivery challan as a PDF. */
export async function printDeliveryChallan(
  ctx: ServiceContext,
  files: LogoFiles,
  renderer: PdfRenderer,
  id: string,
): Promise<PrintedPdf> {
  const doc = toPrintableDeliveryChallan(await loadDeliveryChallanPrint(ctx, files, id));
  const bytes = await renderer.render(renderDocumentHtml(doc), {
    footerText: `${TITLE} ${doc.number ?? '(draft)'}`,
  });
  return { fileName: `${doc.number ?? 'delivery-challan-draft'}.pdf`, bytes };
}
