/**
 * The issuing company's block on every printed document: details from the `companies` row and the
 * logo bytes from disk. Used by every document print service (PO now; invoice, challan later):
 *
 *   const { doc, company } = await withTenant(db, companyId, async (t) => ({
 *     doc: await findMyDocument(t, id),
 *     company: await findPrintCompanyRow(t),          // inside the tenant transaction
 *   }));
 *   const printCompany = await toPrintCompany(company, files);   // disk read after the commit
 *
 * - `companies` is a global table: the query filters by `t.companyId` (the session's company).
 * - The logo is read with the session's company id and the stored, pattern-checked file name
 *   (company-logo.storage.ts), so one company's PDF can never carry another's logo.
 * - A logo file that is missing or unreadable prints the document WITHOUT a logo (logged): a
 *   purchase order must not become unprintable because of a picture.
 */
import { eq } from 'drizzle-orm';
import type { FastifyRequest } from 'fastify';
import type { PrintCompany } from '../../../core/pdf/printable-document.js';
import type { TenantTx } from '../../../core/tenant/with-tenant.js';
import { companies } from '../../../db/schema/index.js';
import type { LogoFiles } from './company-logo.service.js';
import { readLogoFile, requireStorageRoot } from './company-logo.storage.js';

export interface PrintCompanyRow extends Omit<PrintCompany, 'logo'> {
  id: string;
  logoFileName: string | null;
}

/** The session company's printable details. Throws when the row is gone (never for a session). */
export async function findPrintCompanyRow(t: TenantTx): Promise<PrintCompanyRow> {
  const [row] = await t.tx
    .select({
      id: companies.id,
      name: companies.name,
      gstin: companies.gstin,
      pan: companies.pan,
      address: companies.address,
      city: companies.city,
      stateCode: companies.stateCode,
      pincode: companies.pincode,
      phone: companies.phone,
      email: companies.email,
      logoFileName: companies.logoFileName,
    })
    .from(companies)
    .where(eq(companies.id, t.companyId));
  if (!row) throw new Error(`Company ${t.companyId} not found while printing`);
  return row;
}

/** Where a print route reads the logo from: `FILE_STORAGE_DIR` and the request's logger. */
export function printFilesOf(request: FastifyRequest): LogoFiles {
  return { root: requireStorageRoot(request.server.fileStorageDir), log: request.log };
}

/** Adds the logo bytes (read for `row.id`, the session company) to the printable details. */
export async function toPrintCompany(
  row: PrintCompanyRow,
  files: LogoFiles,
): Promise<PrintCompany> {
  const { id, logoFileName, ...details } = row;
  if (logoFileName === null) return { ...details, logo: null };
  try {
    const stored = await readLogoFile(files.root, id, logoFileName);
    if (stored === null) {
      files.log.warn({ companyId: id, fileName: logoFileName }, 'print: logo file missing on disk');
      return { ...details, logo: null };
    }
    return { ...details, logo: { bytes: stored.bytes, contentType: stored.type.contentType } };
  } catch (error) {
    files.log.error({ err: error, companyId: id }, 'print: logo file could not be read');
    return { ...details, logo: null };
  }
}
