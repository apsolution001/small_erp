/**
 * Company settings queries: the company row itself and its document number prefixes.
 *
 * - `companies` is a GLOBAL table (no RLS, multi-tenant-rules skill). Every query here filters by
 *   `id = t.companyId` (the session's company), never by an id from the request.
 * - `document_prefixes` is a company table behind RLS; queries also filter by `t.companyId`.
 *
 * Every function takes a `TenantTx` (core/tenant/with-tenant.ts), so it only runs inside a
 * transaction bound to the session's company.
 */
import type { DocumentType } from '@erp/shared';
import { and, eq, inArray, sql } from 'drizzle-orm';
import { companies, documentPrefixes } from '../../../db/schema/index.js';
import type { TenantTx } from '../../../core/tenant/with-tenant.js';

/** The unique index behind "this prefix is already used by another document type". */
export const DOCUMENT_PREFIX_UNIQUE = 'document_prefixes_company_prefix_uq';

const companyColumns = {
  id: companies.id,
  name: companies.name,
  gstin: companies.gstin,
  pan: companies.pan,
  tan: companies.tan,
  address: companies.address,
  city: companies.city,
  stateCode: companies.stateCode,
  pincode: companies.pincode,
  phone: companies.phone,
  email: companies.email,
  logoUpdatedAt: companies.logoUpdatedAt,
  updatedAt: companies.updatedAt,
};

/** The company's own details (everything the settings screen edits except the prefixes). */
export interface CompanyDetails {
  name: string;
  gstin: string | null;
  pan: string | null;
  tan: string | null;
  address: string | null;
  city: string | null;
  stateCode: string | null;
  pincode: string | null;
  phone: string | null;
  email: string | null;
}

export interface CompanyRow extends CompanyDetails {
  id: string;
  logoUpdatedAt: Date | null;
  updatedAt: Date;
}

export interface PrefixRow {
  id: string;
  documentType: string;
  prefix: string;
  createdAt: Date;
}

/** The session's company, or null. `forUpdate` locks the row until the transaction ends. */
export async function findCompany(
  t: TenantTx,
  options: { forUpdate?: boolean } = {},
): Promise<CompanyRow | null> {
  const query = t.tx.select(companyColumns).from(companies).where(eq(companies.id, t.companyId));
  const [row] = options.forUpdate === true ? await query.for('update') : await query;
  return row ?? null;
}

/** Writes the details; `updated_at` moves (schema `$onUpdate`). */
export async function updateCompany(t: TenantTx, values: CompanyDetails): Promise<CompanyRow> {
  const [row] = await t.tx
    .update(companies)
    .set(values)
    .where(eq(companies.id, t.companyId))
    .returning(companyColumns);
  if (!row) throw new Error(`Company ${t.companyId} vanished inside its own transaction`);
  return row;
}

/** The stored logo file name (null = no logo). `forUpdate` locks the company row. */
export async function findCompanyLogo(
  t: TenantTx,
  options: { forUpdate?: boolean } = {},
): Promise<{ logoFileName: string | null } | null> {
  const query = t.tx
    .select({ logoFileName: companies.logoFileName })
    .from(companies)
    .where(eq(companies.id, t.companyId));
  const [row] = options.forUpdate === true ? await query.for('update') : await query;
  return row ?? null;
}

/**
 * Points the company at a new logo file (or none). `logo_updated_at` takes the database clock when
 * a logo is stored and is cleared with it; the web app uses it to bust the image cache.
 * `updated_at` moves too (schema `$onUpdate`).
 */
export async function setCompanyLogo(
  t: TenantTx,
  logoFileName: string | null,
): Promise<CompanyRow> {
  const [row] = await t.tx
    .update(companies)
    .set({ logoFileName, logoUpdatedAt: logoFileName === null ? null : sql`now()` })
    .where(eq(companies.id, t.companyId))
    .returning(companyColumns);
  if (!row) throw new Error(`Company ${t.companyId} vanished inside its own transaction`);
  return row;
}

/** Every prefix row of the company. */
export function findPrefixes(t: TenantTx): Promise<PrefixRow[]> {
  return t.tx
    .select({
      id: documentPrefixes.id,
      documentType: documentPrefixes.documentType,
      prefix: documentPrefixes.prefix,
      createdAt: documentPrefixes.createdAt,
    })
    .from(documentPrefixes)
    .where(eq(documentPrefixes.companyId, t.companyId));
}

/**
 * Removes the company's rows of `types` (the ones about to be rewritten). The unique index on
 * `(company_id, prefix)` is not deferrable, so two types swapping prefixes (QUO <-> SOR) cannot be
 * done row by row with UPDATE; deleting first and re-inserting in the same transaction can.
 */
export async function deletePrefixes(t: TenantTx, types: readonly DocumentType[]): Promise<void> {
  if (types.length === 0) return;
  await t.tx
    .delete(documentPrefixes)
    .where(
      and(
        eq(documentPrefixes.companyId, t.companyId),
        inArray(documentPrefixes.documentType, [...types]),
      ),
    );
}

export interface PrefixWrite {
  documentType: DocumentType;
  prefix: string;
  /** Kept from the deleted row, so a rewritten prefix keeps its identity; absent for a new row. */
  id?: string;
  createdAt?: Date;
}

/** Inserts one prefix row (one statement, so a unique clash names its document type). */
export async function insertPrefix(t: TenantTx, write: PrefixWrite, userId: string): Promise<void> {
  await t.tx.insert(documentPrefixes).values({
    ...(write.id === undefined ? {} : { id: write.id }),
    ...(write.createdAt === undefined ? {} : { createdAt: write.createdAt }),
    companyId: t.companyId,
    documentType: write.documentType,
    prefix: write.prefix,
    updatedBy: userId,
  });
}
